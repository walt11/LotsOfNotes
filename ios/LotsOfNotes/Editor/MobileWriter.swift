import Combine
import SwiftUI
import WebKit
import AVFoundation

enum WriterSheet: String, Identifiable {
    case video, markdown, portableMarkdown, insert, attach, camera, photos, scan, drawing, pickNote, details, share, saveAttachment, editPhoto
    var id: String { rawValue }
}

extension LibraryNote {
    var editorReadOnlyInfo: (label: String, reason: String)? {
        if deletedAt > 0 { return ("Trash", "Restore this note from Trash before editing.") }
        if isConflict { return ("Conflict copy", "Review this copy in Settings → Sync and recovery.") }
        guard readOnly else { return nil }
        if !shareID.isEmpty {
            return ("View only", "Ask the notebook owner about edit access. Shared notebooks are also view-only here while your account uses encryption.")
        }
        return ("Read only", "This note or its notebook is read only. Check its access in Joplin and sync again.")
    }
}

enum WriterKeyboardAction: String {
    case find, focus, escape
}

/// The web content is usually the first responder while writing. Declare
/// editor commands on its responder chain as well as on the native toolbar.
private final class WriterKeyboardWebView: WKWebView {
    var performShortcut: ((WriterKeyboardAction) -> Void)?
    var handlesEscape = false
    override var keyCommands: [UIKeyCommand]? {
        let find = UIKeyCommand(input: "f", modifierFlags: .command, action: #selector(showFind(_:)))
        let focus = UIKeyCommand(input: "f", modifierFlags: [.command, .shift], action: #selector(showFocus(_:)))
        var editorCommands = [find, focus]
        if handlesEscape {
            editorCommands.append(UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(escape(_:))))
        }
        for command in editorCommands { command.wantsPriorityOverSystemBehavior = true }
        return editorCommands + (super.keyCommands ?? [])
    }
    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        let remaining = presses.filter { press in
            guard let key = press.key else { return true }
            let modifiers = key.modifierFlags.intersection([.command, .shift, .alternate, .control])
            if key.keyCode == .keyboardF && (modifiers == .command || modifiers == [.command, .shift]) {
                performShortcut?(modifiers.contains(.shift) ? .focus : .find)
                return false
            }
            if key.keyCode == .keyboardEscape && handlesEscape && modifiers.isEmpty {
                performShortcut?(.escape)
                return false
            }
            return true
        }
        if !remaining.isEmpty { super.pressesBegan(remaining, with:event) }
    }
    @objc private func showFind(_ sender: UIKeyCommand) { performShortcut?(.find) }
    @objc private func showFocus(_ sender: UIKeyCommand) { performShortcut?(.focus) }
    @objc private func escape(_ sender: UIKeyCommand) { performShortcut?(.escape) }
}

@MainActor
final class MobileWriter: NSObject, ObservableObject, WKNavigationDelegate, WKScriptMessageHandlerWithReply, UIGestureRecognizerDelegate {
    @Published private(set) var needsReload = false
    private var retries = 0
    var videoURL: URL?
    @Published var sheet: WriterSheet?
    @Published var issue: String?
    @Published var linkedNote: String?
    var anchor = ""
    var linkedAnchor = ""
    @Published var quickLook: URL?
    @Published var headings: [String] = []
    @Published private(set) var wordCount: Int?
    @Published private(set) var findResult = ""
    private var findRequest = 0
    let appLinks = PassthroughSubject<URL, Never>()
    let keyboardActions = PassthroughSubject<WriterKeyboardAction, Never>()
    var handlesEscape = false {
        didSet { (web as? WriterKeyboardWebView)?.handlesEscape = handlesEscape }
    }
    var exported: URL?
    weak var store: LibraryStore?
    weak var sync: JoplinSync?
    weak var privacy: MobilePrivacy?
    private weak var web: WKWebView?
    private let attachmentViewer = UUID()
    private var current: LibraryNote?
    private var loaded: LibraryNote?
    private struct Cursor {
        let owner: ObjectIdentifier
        let noteID: String
        let revision: Int64
        let path: [Int]
        let offset: Int
        let top: Int
        let savedAt = ProcessInfo.processInfo.systemUptime
    }
    private static var lastCursor: Cursor?
    private var tracksPosition: Bool { UIDevice.current.userInterfaceIdiom == .pad }
    private var sound: AVAudioPlayer?
    private var soundToken = ""
    private var soundID = ""
    private var recorder: AVAudioRecorder?

    private var loopTask: Task<Void,Never>?

    private func configureRepeat(_ sound:AVAudioPlayer, _ payload:[String:Any], restart:Bool) {
        loopTask?.cancel()
        loopTask=nil
        let enabled=payload["repeat"] as? Bool == true
        sound.numberOfLoops=enabled ? -1 : 0
        guard enabled, let start=payload["loopStart"] as? Double, let end=payload["loopEnd"] as? Double,
              start>=0, end<=sound.duration, end-start>=0.5 else { return }
        if restart || sound.currentTime<start || sound.currentTime>=end { sound.currentTime=start }
        loopTask=Task { @MainActor [weak sound] in
            while !Task.isCancelled {
                do { try await Task.sleep(for:.milliseconds(80)) } catch { return }
                guard let sound, sound.isPlaying else { return }
                if sound.currentTime>=end || sound.currentTime<start-0.04 { sound.currentTime=start }
            }
        }
    }

    private func closeSound() {
        loopTask?.cancel()
        loopTask=nil
        guard let sound else { return }
        UserDefaults.standard.set(sound.isPlaying || sound.currentTime < sound.duration ? sound.currentTime : 0,
                                  forKey:"media.resume."+soundID)
        sound.stop()
        self.sound=nil
        try? AVAudioSession.sharedInstance().setActive(false,options:.notifyOthersOnDeactivation)
    }

    func discardRecording(notify:Bool = false) {
        guard let recorder else { return }
        recorder.stop()
        if notify {web?.evaluateJavaScript("window.LotsMedia?.cancel()")}
        try? FileManager.default.removeItem(at:recorder.url)
        self.recorder=nil
        try? AVAudioSession.sharedInstance().setActive(false,options:.notifyOthersOnDeactivation)
    }

    private func voice(_ action:String, note:LibraryNote) async throws -> Any? {
        if action == "cancel" { discardRecording(); return true }
        guard note.editorReadOnlyInfo == nil, let store else { throw LibraryError.unavailable }
        if action == "pause", let recorder {
            recorder.pause()
            return true
        }
        if action == "resume", let recorder {
            let remaining = 1800 - recorder.currentTime
            guard remaining > 0, recorder.record(forDuration:remaining) else { throw LibraryError.unavailable }
            return true
        }
        if action == "finish", let recorder {
            recorder.stop()
            defer { discardRecording() }
            let item=try store.attachFile(recorder.url,to:note.id)
            return ["id":item.id,"title":item.title,"isImage":false] as [String:Any]
        }
        let generation=session
        guard action == "start", recorder == nil else { throw LibraryError.unavailable }
        guard await AVAudioApplication.requestRecordPermission() else {
            throw NSError(domain:"Voice",code:1,userInfo:[NSLocalizedDescriptionKey:"Allow microphone access in Settings to record a memo."])
        }
        guard generation == session, permitted, self.recorder == nil,
              privacy?.allows(noteID:note.id,notebookID:note.notebookID) == true else { throw LibraryError.unavailable }
        closeSound()
        let audio=AVAudioSession.sharedInstance()
        let url=FileManager.default.temporaryDirectory.appendingPathComponent("Voice memo "+UUID().uuidString+".m4a")
        do {
            try audio.setCategory(.record)
            try audio.setActive(true)
            let capture=try AVAudioRecorder(url:url,settings:[AVFormatIDKey:kAudioFormatMPEG4AAC,
                AVSampleRateKey:44100,AVNumberOfChannelsKey:1,AVEncoderBitRateKey:96000])
            guard capture.record(forDuration:1800) else { throw LibraryError.unavailable }
            recorder=capture
            return true
        } catch {
            try? FileManager.default.removeItem(at:url)
            try? audio.setActive(false,options:.notifyOthersOnDeactivation)
            throw error
        }
    }

    private func audioControl(_ payload:[String:Any],id:String,url:URL) throws -> Any? {
        guard let token=payload["token"] as? String, let action=payload["action"] as? String,
              recorder == nil else { throw LibraryError.unavailable }
        if action == "play" && (sound == nil || token != soundToken) {
            closeSound()
            let player=try AVAudioPlayer(contentsOf:url)
            player.enableRate=true
            sound=player; soundToken=token; soundID=id
            if let resume=payload["resume"] as? Double, resume>0 && resume<player.duration {player.currentTime=resume}
        }
        guard let sound, token == soundToken, soundID == id else { return nil }
        if let rate=payload["speed"] as? Double { sound.rate=Float(max(0.5,min(rate,2))) }
        if let vol=payload["volume"] as? Double { sound.volume=Float(max(0,min(vol,1))) }
        switch action {
        case "play":
            try AVAudioSession.sharedInstance().setCategory(.playback)
            try AVAudioSession.sharedInstance().setActive(true)
            configureRepeat(sound,payload,restart:false)
            guard sound.play() else { throw LibraryError.unavailable }
        case "repeat": configureRepeat(sound,payload,restart:true)
        case "pause": sound.pause()
        case "seek": sound.currentTime=max(0,min(sound.duration,payload["time"] as? Double ?? 0))
        case "stop": closeSound();return true
        default:break
        }
        return ["duration":sound.duration,"time":sound.currentTime,"playing":sound.isPlaying] as [String:Any]
    }

    /// True while sync replaces the text of the note being recorded into.
    private var keepsRecording = false
    private(set) var session = "" {
        didSet {
            if oldValue != session { recoveryID = nil; closeSound(); if !keepsRecording { discardRecording() } }
            if let request = photoRequest, session != request.generation { finishPhoto(request,framing:nil) }
        }
    }
    /// The version that was on screen before the editor last reopened. Typing
    /// already on its way from the web view still names that generation.
    private struct Retired {
        let generation: String
        var note: LibraryNote
        var newest: Int
        var copyID: String?
    }
    // Keep one recovery copy for consecutive failures in this editor session.
    private var recoveryID: String?
    private var retired: Retired?
    private var newestWrite = 0
    private var insertSession: String?
    private var selectedPicker: WriterSheet?
    private(set) var pickerID = UUID()
    @Published private(set) var ready = false
    private var permitted = false
    private var preferenceValues: NSDictionary = [:]
    private var pickerReply: ((Any?, String?) -> Void)?

    struct PhotoRequest: Identifiable {
        let initial: PhotoFraming
        let id = UUID()
        let url: URL
        let resourceID: String
        let note: LibraryNote
        let generation: String
    }
    private(set) var photoRequest: PhotoRequest?
    private var photoReply: ((Any?,String?) -> Void)?

    func finishPhoto(_ request: PhotoRequest, framing: PhotoFraming?) {
        guard photoRequest?.id == request.id else { return }
        let reply = photoReply
        photoReply = nil
        photoRequest = nil
        if sheet == .editPhoto { sheet = nil }
        guard let framing else { reply?(NSNull(),nil); return }
        do {
            let note = request.note
            guard session == request.generation, permitted, let store,
                  note.sameEditorContent(as:store.note(id:note.id)), note.sameEditorContent(as:loaded), note.editorReadOnlyInfo == nil,
                  privacy?.allows(noteID:note.id,notebookID:note.notebookID) == true,
                  store.localResourceURL(id:request.resourceID,noteID:note.id) == request.url
            else { throw LibraryError.stale }
            reply?(framing.wire,nil)
        } catch {
            issue = error.localizedDescription
            reply?(nil,error.localizedDescription)
        }
    }

    private let writerKeys = ["lots.editor.behavior.v1","lots.editor.toolbar.v1"]

    func makeWebView() -> WKWebView {
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .nonPersistent()
        var preferences: [String:String] = [:]
        for key in writerKeys { preferences[key] = UserDefaults.standard.string(forKey:key) }
        if let data = try? JSONEncoder().encode(preferences), let json = String(data:data,encoding:.utf8) {
            let script = WKUserScript(source:"window.lotsWriterPreferences = \(json);",
                                      injectionTime:.atDocumentStart,forMainFrameOnly:true)
            config.userContentController.addUserScript(script)
        }
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "lotsWriter")
        let view = WriterKeyboardWebView(frame: .zero, configuration: config)
        view.handlesEscape = handlesEscape
        view.performShortcut = { [weak self] action in
            guard let self, self.permitted else { return }
            self.keyboardActions.send(action)
        }
        view.scrollView.isScrollEnabled = false
        // Scale only the document. The viewport and formatting controls stay at 1×.
        let pinch = UIPinchGestureRecognizer(target:self, action:#selector(pinchNote(_:)))
        pinch.delegate = self
        view.isMultipleTouchEnabled = true
        view.addGestureRecognizer(pinch)
        view.scrollView.keyboardDismissMode = .interactive
        view.navigationDelegate = self
        view.isOpaque = false
        view.backgroundColor = .systemBackground
        if let dark = preferenceValues["isDark"] as? Bool { view.overrideUserInterfaceStyle = dark ? .dark : .light }
        self.web = view
        retries = 0
        if ready { ready = false }
        loaded = nil
        session = ""
        loadPage(view)
        return view
    }

    private func loadPage(_ view: WKWebView) {
        if let file = Bundle.main.url(forResource: "NoteEditor", withExtension: "html") ??
            Bundle.main.url(forResource: "NoteEditor", withExtension: "html", subdirectory: "Editor") {
            view.loadFileURL(file, allowingReadAccessTo: file.deletingLastPathComponent())
        } else { issue = "The editor resources could not be opened." }
    }

    func retryLoading() {
        guard let web else { return }
        needsReload = false
        retries = 0
        loadPage(web)
    }

    private func reloadAfterFailure(_ view: WKWebView) {
        guard web === view else { return }
        // Revoke callbacks from this document before recreating it. The new
        // ready message goes through update(), which checks access and fetches
        // the latest committed revision again, even if its ID is unchanged.
        ready = false
        session = ""
        loaded = nil
        permitted = false
        insertSession = nil
        selectedPicker = nil
        pickerID = UUID()
        finishPick(nil)
        if sheet != .markdown { sheet = nil }
        headings.removeAll()
        wordCount = nil
        findResult = ""
        quickLook = nil
        if let exported { NoteFileExporter.discard(exported); self.exported = nil }
        guard retries == 0 else { needsReload = true; return }
        retries += 1
        loadPage(view)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { reloadAfterFailure(webView) }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if (error as? URLError)?.code != .cancelled { reloadAfterFailure(webView) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as? URLError)?.code != .cancelled { reloadAfterFailure(webView) }
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.isFileURL == true && action.request.url?.lastPathComponent == "NoteEditor.html" &&
                        action.targetFrame?.isMainFrame == true ? .allow : .cancel)
    }

    func update(note: LibraryNote?, settings: [String: Any]) {
        if !preferenceValues.isEqual(to: settings) {
            preferenceValues = settings as NSDictionary
            if let dark = settings["isDark"] as? Bool {
                web?.overrideUserInterfaceStyle = dark ? .dark : .light
            }
            if ready { invoke("phoneWriter.preferences(arg)", argument: settings) }
        }
        // A SwiftUI render can arrive after additional keystrokes have already
        // committed to SQLite. Reopening its captured value would rewind the
        // DOM and reject the newer input messages under a fresh generation.
        let latest = note.flatMap { store?.note(id:$0.id) }
        permitted = latest.map { privacy?.allows(noteID:$0.id,notebookID:$0.notebookID) == true } ?? false
        current = permitted ? latest : nil
        store?.showAttachments(in: current?.id, viewer: attachmentViewer)
        guard ready else { return }
        guard let note = current else {
            if loaded != nil { clear() }
            return
        }
        guard note != loaded else { return }
        if note.id == loaded?.id && note.body == loaded?.body && note.title == loaded?.title &&
            note.markupLanguage == loaded?.markupLanguage && note.readOnly == loaded?.readOnly && note.deletedAt == loaded?.deletedAt &&
            note.isConflict == loaded?.isConflict && note.shareID == loaded?.shareID && note.notebookID == loaded?.notebookID {
            loaded = note
            return
        }
        keepsRecording = recorder != nil && note.id == loaded?.id && note.editorReadOnlyInfo == nil
        defer { keepsRecording = false }
        retired = loaded.map { Retired(generation: session, note: $0, newest: newestWrite, copyID: recoveryID) }
        loaded = note
        session = UUID().uuidString
        newestWrite = 0
        let destination = store?.visibleNotebooks.first(where: { $0.id == note.notebookID })
        var data: [String: Any] = ["id":note.id,"notebookId":note.notebookID,"title":note.title,"body":note.body,
                                   "markupLanguage":note.markupLanguage,"readOnly":note.readOnly || note.deletedAt > 0,
                                   "generation":session,"anchor":anchor,"shareID":note.shareID.isEmpty ? (destination?.shareID ?? "") : note.shareID,
                                   "linkDestination":destination?.title ?? "",
                                   "typewriter":UserDefaults.standard.bool(forKey:"writer.typewriter"),
                                   "readFirst":UserDefaults.standard.bool(forKey:"writer.readFirst")]
        if let info = note.editorReadOnlyInfo {
            data["readOnlyLabel"] = info.label
            data["readOnlyReason"] = info.reason
        }
        if tracksPosition, let store {
            data["trackPosition"] = true
            if let cursor = Self.lastCursor, cursor.owner == ObjectIdentifier(store),
               cursor.noteID == note.id, cursor.revision == note.updatedAt,
               ProcessInfo.processInfo.systemUptime - cursor.savedAt < 120 {
                data["position"] = ["path":cursor.path,"offset":cursor.offset,"top":cursor.top] as [String:Any]
            }
            Self.lastCursor = nil
        }
        anchor = ""
        invoke("phoneWriter.open(arg)",argument:data)
    }

    func clear() {
        store?.showAttachments(in: nil, viewer: attachmentViewer)
        session = ""
        retired = nil
        insertSession = nil
        selectedPicker = nil
        pickerID = UUID()
        current = nil
        loaded = nil
        permitted = false
        headings.removeAll()
        wordCount = nil
        finishPick(nil)
        sheet = nil
        quickLook = nil
        if let exported { NoteFileExporter.discard(exported); self.exported = nil }
        if ready { invoke("phoneWriter.clear()") }
    }

    func keyboardDidSettle() {
        // WebKit can restore its own scroll position at the end of the keyboard
        // animation, after SwiftUI has already resized the editor.
        guard ready, permitted, loaded != nil, web?.window != nil, sheet == nil else { return }
        invoke("phoneWriter.keyboardDidSettle()")
    }

    func flushWebEdits() {
        if ready { invoke("return await phoneWriter.flush()") }
    }

    func refreshAttachmentsAfterSync() {
        if ready, permitted { invoke("window.dispatchEvent(new CustomEvent('lots-sync-state',{detail:false}))") }
    }

    func detach(_ view: WKWebView) {
        func release() {
            view.configuration.userContentController.removeScriptMessageHandler(forName: "lotsWriter", contentWorld: .page)
            view.navigationDelegate = nil
            if view === web { clear(); web = nil; ready = false }
        }
        guard view === web, ready, let note = current,
              privacy?.allows(noteID:note.id,notebookID:note.notebookID) == true else { release(); return }
        // Keep the guarded message handler alive until already-committed edits
        // reach SQLite, including the final input immediately before Back.
        view.callAsyncJavaScript("return await phoneWriter.flush()",arguments:[:],in:nil,in:.page) { _ in release() }
    }

    private func invoke(_ js: String, argument: Any = NSNull()) {
        web?.callAsyncJavaScript(js, arguments: ["arg":argument], in: nil, in: .page)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame, message.webView === web,
              let body = message.body as? [String: Any], let name = body["name"] as? String else {
            replyHandler(nil,"Unavailable."); return
        }
        if name == "ready" {
            ready = true
            retries = 0
            needsReload = false
            invoke("window.LotsFonts.set(arg)",argument:WritingFonts.families)
            invoke("phoneWriter.preferences(arg)",argument:preferenceValues)
            update(note: current, settings: preferenceValues as? [String:Any] ?? [:])
            replyHandler(nil,nil)
            return
        }
        let payload = body["payload"] as? [String:Any] ?? [:]
        if name == "change", let retired, body["generation"] as? String == retired.generation,
           body["noteID"] as? String == retired.note.id {
            replyHandler(nil, saveLateEdit(payload))
            return
        }
        guard let id = body["noteID"] as? String, id == loaded?.id, permitted, let store,
              body["generation"] as? String == session,
              let fresh = store.note(id:id), privacy?.allows(noteID:id,notebookID:fresh.notebookID) == true else {
            replyHandler(nil,"This note is no longer available."); return
        }
        if name == "position" {
            if tracksPosition, fresh.updatedAt == loaded?.updatedAt,
               let path = payload["path"] as? [Int], path.count <= 64, path.allSatisfy({ $0 >= 0 }),
               let offset = payload["offset"] as? Int, offset >= 0, let top = payload["top"] as? Int {
                Self.lastCursor = Cursor(owner:ObjectIdentifier(store),noteID:id,revision:fresh.updatedAt,
                                         path:path,offset:offset,top:max(0,top))
            }
            replyHandler(nil,nil)
            return
        }
        if name == "external", let address = payload["url"] as? String,
           let url = URL(string: address), let link = LibraryAppLink(url: url) {
            appLinks.send(link.url)
            replyHandler(nil, nil)
            return
        }
        if name == "keyboard", let key = payload["action"] as? String, let action = WriterKeyboardAction(rawValue: key) {
            keyboardActions.send(action); replyHandler(nil, nil); return
        }
        if name == "change" {
            guard let revision = payload["revision"] as? Int, revision > newestWrite else {
                replyHandler(nil, "A newer edit has already arrived."); return
            }
            newestWrite = revision
            do {
                guard !fresh.readOnly && fresh.deletedAt == 0, let loaded, let title = payload["title"] as? String,
                      let text = payload["body"] as? String, let format = payload["markupLanguage"] as? Int,
                      [1,2].contains(format), payload["id"] as? String == id else { throw LibraryError.unavailable }
                if title != loaded.title || text != loaded.body || format != loaded.markupLanguage {
                    let value = try store.saveEditorNote(from:loaded,title:title,body:text,format:format,typing:true)
                    recoveryID = nil
                    self.loaded = value
                    current = value
                }
                replyHandler(nil,nil)
            } catch {
                // Keep the save warning inline with its matching revision.
                // A second native alert would outlive a later successful save.
                var warning = error.localizedDescription
                if let title = payload["title"] as? String, let text = payload["body"] as? String,
                    let format = payload["markupLanguage"] as? Int, !fresh.readOnly, fresh.deletedAt == 0 {
                    do {
                        recoveryID = try store.preserveFailedEdit(id:id,title:title,text:text,format:format,updating:recoveryID)
                        warning = "Saved a local recovery copy. See Settings → Sync and recovery."
                    } catch { warning = "Could not save a recovery copy. Keep the editor open and copy your changes." }
                }
                replyHandler(nil,warning)
            }
            return
        }
        if name == "preference", let key = payload["key"] as? String,
           ["typewriter","readFirst"].contains(key), let value = payload["value"] as? Bool {
            UserDefaults.standard.set(value,forKey:"writer."+key)
            replyHandler(nil,nil); return
        }
        if name == "copyHeading", let link = payload["link"] as? String, link.hasPrefix(":/"+id+"#") {
            UIPasteboard.general.setItems([["public.utf8-plain-text":link]],options:[.localOnly:true,.expirationDate:Date().addingTimeInterval(300)])
            replyHandler(nil,nil); return
        }
        if name == "video", sheet == nil, let value = payload["url"] as? String,
           value.range(of:#"^https://(www\.youtube-nocookie\.com/embed/[a-zA-Z0-9_-]{11}|player\.vimeo\.com/video/[0-9]{5,15}|geo[.]dailymotion[.]com/player/[a-zA-Z0-9_-]{1,64}[.]html[?]video=[a-zA-Z0-9]{1,32})$"#,options:.regularExpression) != nil,
           let url = URL(string:value) {
            videoURL = url
            sheet = .video
            replyHandler(nil,nil); return
        }
        if name == "writerOption", let key = payload["key"] as? String, writerKeys.contains(key),
           let value = payload["value"] as? String, value.utf8.count <= 4096 {
            UserDefaults.standard.set(value,forKey:key)
            replyHandler(nil,nil)
            return
        }
        if name == "templates" {
            let available = store.templates.filter { !$0.isConflict && $0.id != id &&
                privacy?.allows(noteID:$0.id,notebookID:$0.notebookID) == true }
            let rows: [[String:Any]] = available.map { ["id":$0.id,"title":$0.title,
                "body":$0.body,"markupLanguage":$0.markupLanguage] }
            replyHandler(rows,nil)
            return
        }
        if name == "suggest" {
            let term = (payload["term"] as? String ?? "").localizedLowercase
            func ranked<T>(_ items: [T], title: (T) -> String) -> [T] {
                var exact = [T](), partial = [T]()
                for item in items {
                    let value = title(item).trimmingCharacters(in: .whitespacesAndNewlines).localizedLowercase
                    if value == term { exact.append(item) }
                    else if partial.count < 8 && (term.isEmpty || value.contains(term)) { partial.append(item) }
                    if exact.count == 8 { break }
                }
                return Array((exact + partial).prefix(8))
            }
            let notes = store.visibleNotes.filter { $0.deletedAt == 0 && !$0.isConflict &&
                privacy?.allows(noteID:$0.id,notebookID:$0.notebookID) == true }
            if payload["prefix"] as? String == "#" {
                let used = Set(notes.flatMap { $0.tagIDs })
                replyHandler(ranked(store.tags.filter { used.contains($0.id) },title: { $0.title }).map { ["id":$0.id,"title":$0.title] },nil)
            } else {
                let matches = ranked(notes.filter { $0.id != id }, title: { $0.title })
                let ids = Set(matches.map { $0.notebookID })
                let paths = Dictionary(uniqueKeysWithValues:store.visibleNotebooks.filter { ids.contains($0.id) }.map { ($0.id,$0.title) })
                replyHandler(matches.map { ["id":$0.id,"title":$0.title,"notebook":paths[$0.notebookID] ?? ""] },nil)
            }
            return
        }
        if ["addTag","newLinkedNote"].contains(name), let title = payload["title"] as? String {
            do {
                guard fresh.editorReadOnlyInfo == nil, !title.isEmpty else { throw LibraryError.unavailable }
                if name == "addTag" {
                    let tags = store.tagSnapshot(noteID:id)
                    try store.setTags(noteID:id,titles:Array(tags.values)+[title],expectedTags:tags)
                    replyHandler(nil,nil)
                } else {
                    guard fresh.shareID.isEmpty && !fresh.locked,
                          store.visibleNotebooks.first(where: { $0.id == fresh.notebookID })?.shareID.isEmpty == true else { throw LibraryError.unavailable }
                    let created = try store.createNote(notebookID:fresh.notebookID,title:title)
                    replyHandler(created.id,nil)
                }
            } catch { replyHandler(nil,error.localizedDescription) }
            return
        }
        if name == "pickNote" {
            guard !fresh.readOnly && fresh.deletedAt == 0 else { replyHandler(nil,"Read-only note."); return }
            finishPick(nil); pickerReply = replyHandler; sheet = .pickNote
            return
        }
        if name == "editPhoto" {
            guard sheet == nil, photoRequest == nil, let initial = PhotoFraming(wire:payload["framing"] as? String ?? ""), fresh.sameEditorContent(as:loaded), fresh.editorReadOnlyInfo == nil,
                  let resourceID = payload["id"] as? String,
                  let resource = store.resource(id:resourceID,noteID:id),
                  AttachmentThumbnail.kind(resource.mime,title:resource.title) == "image",
                  let url = store.localResourceURL(id:resourceID,noteID:id)
            else { replyHandler(nil,"This photo is no longer available for editing."); return }
            photoRequest = PhotoRequest(initial:initial,url:url,resourceID:resourceID,note:fresh,generation:session)
            photoReply = replyHandler
            sheet = .editPhoto
            return
        }
        if name == "attach" {
            guard fresh.editorReadOnlyInfo == nil, sheet == nil else { replyHandler(nil,"This note is read only."); return }
            insertSession = session
            selectedPicker = nil
            if payload["imagesOnly"] as? Bool == true {
                pickerID = UUID()
                sheet = .photos
            } else {
                sheet = .insert
            }
            replyHandler(nil,nil)
            return
        }
        let expected = session
        Task { @MainActor in
            do {
                guard expected == session, loaded?.id == id,
                      privacy?.allows(noteID:id,notebookID:fresh.notebookID) == true else { throw LibraryError.unavailable }
                let response = try await handle(name,payload:payload,note:fresh)
                guard expected == session, privacy?.allows(noteID:id,notebookID:fresh.notebookID) == true else { throw LibraryError.unavailable }
                replyHandler(response,nil)
            } catch { replyHandler(nil,error.localizedDescription) }
        }
    }

    /// Saves typing that arrived after its editor generation was replaced. It
    /// lands in the note if nothing else changed it, otherwise in one recovery copy.
    private func saveLateEdit(_ payload: [String:Any]) -> String? {
        guard var late = retired, let store, let fresh = store.note(id:late.note.id),
              privacy?.allows(noteID:fresh.id,notebookID:fresh.notebookID) == true,
              let revision = payload["revision"] as? Int, revision > late.newest, payload["id"] as? String == fresh.id,
              let title = payload["title"] as? String, let text = payload["body"] as? String,
              let format = payload["markupLanguage"] as? Int, [1,2].contains(format)
        else { return "This note is no longer available." }
        late.newest = revision
        defer { retired = late }
        func matches(_ note: LibraryNote) -> Bool { title == note.title && text == note.body && format == note.markupLanguage }
        if late.copyID == nil && (matches(late.note) || matches(fresh)) { return nil }
        if late.copyID == nil, let saved = try? store.saveEditorNote(from:late.note,title:title,body:text,format:format) {
            late.note = saved
            return nil
        }
        do {
            let first = late.copyID == nil
            late.copyID = try store.preserveFailedEdit(id:fresh.id,title:title,text:text,format:format,updating:late.copyID)
            if first { issue = "This note changed on another device while you were typing. Your last edit is saved as a copy in Settings → Sync and recovery." }
            return nil
        } catch {
            let warning = "This note changed while you were typing, and your last edit could not be saved."
            issue = warning
            return warning
        }
    }

    func finishPick(_ chosen: LibraryNote?) {
        let callback = pickerReply
        pickerReply = nil
        guard let callback else { return }
        if let chosen, privacy?.allows(noteID:chosen.id,notebookID:chosen.notebookID) == true {
            callback(["id":chosen.id,"title":chosen.title],nil)
        } else { callback(NSNull(),nil) }
    }

    private func handle(_ action: String, payload: [String:Any], note: LibraryNote) async throws -> Any? {
        guard let store, let privacy, let sync else { throw LibraryError.unavailable }
        if action == "voice" { return try await voice(payload["action"] as? String ?? "",note:note) }
        if action == "protectSource" {
            guard loaded == note, store.note(id:note.id) == note, !note.readOnly, note.deletedAt == 0
            else { throw LibraryError.stale }
            try store.checkpoint(noteID:note.id)
            return true
        }
        if action == "external" {
            guard let value = payload["url"] as? String, let url = URL(string:value),
                  ["http","https","mailto"].contains(url.scheme?.lowercased() ?? "") else { throw LibraryError.unavailable }
            if !((await UIApplication.shared.open(url))) { throw LibraryError.unavailable }
            return nil
        }
        guard let id = payload["id"] as? String, id.count == 32 else { throw LibraryError.invalidID }
        if action == "reference", store.data.items[id]?.type == 1 {
            guard let link = LibraryAppLink(.note,id:id) else { throw LibraryError.invalidID }
            let expected = session
            if link.requiresUnlock(in:store) {
                guard await privacy.unlock() else { return nil }
            }
            guard expected == session, loaded?.id == note.id,
                  privacy.allows(noteID:note.id,notebookID:note.notebookID),
                  let target = link.destination(in:store)?.note, target.deletedAt == 0,
                  privacy.allows(noteID:id,notebookID:target.notebookID)
            else { throw LibraryError.unavailable }
            linkedAnchor = payload["anchor"] as? String ?? ""; linkedNote = id; return nil
        }
        guard let resource = store.resource(id:id,noteID:note.id) else {
            if action == "metadata" { return NSNull() }
            throw LibraryError.unavailable
        }
        let native = { store.localResourceURL(id:id,noteID:note.id) }
        let expected = session
        let active = { self.session == expected && self.loaded?.id == note.id && privacy.allows(noteID:note.id,notebookID:note.notebookID) &&
            store.resource(id:id,noteID:note.id) != nil }
        var url = native()
        if url == nil && ["download","openResource","reference"].contains(action) {
            _ = try await sync.fetchAttachment(id:id)
            guard active() else { throw LibraryError.unavailable }
            url = native()
            guard url != nil else { throw LibraryError.noLocalFile }
        }
        if action == "mediaPosition" {
            let key="media.resume."+id
            if let seconds=payload["seconds"] as? Double {UserDefaults.standard.set(seconds,forKey:key)}
            return UserDefaults.standard.double(forKey:key)
        }
        if action == "audio", let url, active() { return try audioControl(payload,id:id,url:url) }
        if action == "mediaRange" {
            guard let url, active(), let offset=payload["offset"] as? Int, let length=payload["length"] as? Int,
                  let size=payload["size"] as? Int, size == resource.size else { throw LibraryError.unavailable }
            let chunk = try await Task.detached {
                try AttachmentThumbnail.xpsRange(url:url, offset:offset, length:length, expectedSize:size,
                                             maximum:256*1024*1024).base64EncodedString()
            }.value
            guard active() else { throw LibraryError.unavailable }
            return chunk
        }
        if action == "saveAttachment" {
            guard active(), let url, sheet == nil, exported == nil else { throw LibraryError.unavailable }
            let edited: CaptureAttachment?
            if let wire = payload["framing"] as? String, !wire.isEmpty {
                guard let edit = PhotoFraming(wire:wire), AttachmentThumbnail.kind(resource.mime,title:resource.title) == "image"
                else { throw LibraryError.unavailable }
                edited = try await Task.detached { try edit.write(url) }.value
            } else { edited = nil }
            defer { edited?.discardStaging() }
            let copy = try await NoteFileExporter.attachment(edited?.url ?? url, title: edited?.url.lastPathComponent ?? resource.title)
            guard active(), sheet == nil, exported == nil else {
                NoteFileExporter.discard(copy)
                throw LibraryError.unavailable
            }
            exported = copy
            sheet = .saveAttachment
            return true
        }
        if action == "openResource" || action == "reference" {
            guard active(), let url else { throw LibraryError.unavailable }
            quickLook = url; return nil
        }
        let kind = AttachmentThumbnail.kind(resource.mime, title: resource.title)
        let supported = kind != "file" && resource.size > 0 && resource.size <= AttachmentThumbnail.limit(kind)
        var result: [String:Any] = ["id":id,"title":resource.title,"mime":resource.mime,"kind":kind,"size":resource.size,
                                    "local":url != nil,"previewSupported":supported,"canPreview":supported && url != nil,
                                    "state":url == nil ? "missing" : kind == "file" ? "unsupported" : supported ? "ready" : "too-large"]
        if kind == "image", url != nil, note.editorReadOnlyInfo == nil { result["canEditPhoto"] = true }
        if action == "metadata" || action == "download" { return result }
        if action == "xpsRange" {
            guard kind == "xps", supported, let url, let offset = payload["offset"] as? Int,
                  let length = payload["length"] as? Int, let size = payload["size"] as? Int else {
                throw LibraryError.unavailable
            }
            let chunk = try await Task.detached {
                try AttachmentThumbnail.xpsRange(url: url, offset: offset, length: length, expectedSize: size)
                    .base64EncodedString()
            }.value
            guard active() else { throw LibraryError.unavailable }
            return chunk
        }
        guard action == "preview" else { throw LibraryError.unavailable }
        if let url, supported, let page = payload["page"] as? Int, let side = payload["side"] as? Int {
            let value = await Task.detached { AttachmentThumbnail.render(url:url,kind:kind,page:page,side:side) }.value
            guard active() else { throw LibraryError.unavailable }
            if let value {
                result["page"] = page; result["pageCount"] = value.pageCount
                if let text = value.text { result["text"] = text }
                if let size = value.xpsSize { result["xpsSize"] = size }
                if let png = value.png { result["dataUrl"] = "data:image/png;base64," + png.base64EncodedString() }
            } else { result["state"] = "unsupported"; result["canPreview"] = false }
        }
        return result
    }

    func chooseInsertion(_ target: WriterSheet) {
        guard sheet == .insert else { return }
        selectedPicker = target
        sheet = nil
    }

    // Present a picker only once the Insert menu has finished dismissing.
    // Swipe-to-dismiss and explicit Cancel share the same caret restoration.
    func sheetDismissed() {
        if let request = photoRequest { finishPhoto(request,framing:nil) }
        pickerID = UUID()
        guard let expected = insertSession else { return }
        let picker = selectedPicker
        selectedPicker = nil
        guard session == expected, permitted, let note = loaded, note.editorReadOnlyInfo == nil,
              privacy?.allows(noteID:note.id,notebookID:note.notebookID) == true else {
            insertSession = nil
            return
        }
        if let picker {
            sheet = picker
        } else {
            insertSession = nil
            invoke("phoneWriter.restoreInsertion(arg)", argument:expected)
        }
    }

    func completePicker(_ result: Result<[CaptureAttachment],Error>, requestID: UUID, noteID: String) {
        // A photo provider can finish after a swipe dismissal or a new note.
        // Do not let it insert into an unrelated selection or close a new picker.
        guard pickerID == requestID, let sheet, [.attach,.camera,.photos,.scan,.drawing].contains(sheet) else {
            if case .success(let files) = result { files.forEach { $0.discardStaging() } }
            return
        }
        self.sheet = nil
        switch result {
        case .success(let files): insert(files,into:noteID)
        case .failure(let error): issue = error.localizedDescription
        }
    }

    private func insert(_ files: [CaptureAttachment], into noteID: String) {
        defer { for file in files { file.discardStaging() } }
        guard !files.isEmpty else { return }
        guard let note = current, note.id == noteID, let store, note.editorReadOnlyInfo == nil,
              privacy?.allows(noteID:note.id,notebookID:note.notebookID) == true else { return }
        if let insertSession, insertSession != session { issue = LibraryError.stale.localizedDescription; return }
        insertSession = nil
        do {
            for file in files {
                let item = try store.attachFile(file.url,to:note.id)
                invoke("phoneWriter.insert(arg)",argument:["id":item.id,"title":item.title,"noteID":note.id,"generation":session,
                                                         "isImage":AttachmentThumbnail.kind(item.mime) == "image"])
            }
        } catch { issue = error.localizedDescription }
    }

    func searchChanged(_ query: String) {
        findRequest &+= 1
        findResult = ""
        if permitted {
            invoke("phoneWriter.find(arg)",argument:["query":"","step":0,"session":session])
        }
    }

    func find(_ query: String, backwards: Bool) {
        guard let web, permitted, !query.isEmpty else { searchChanged(""); return }
        findRequest &+= 1
        let expected = session, request = findRequest
        let argument: [String:Any] = ["query":query,"step":backwards ? -1 : 1,"session":expected]
        Task { [weak self, weak web] in
            guard let web, self?.findRequest == request else { return }
            let result = try? await web.callAsyncJavaScript("return phoneWriter.find(arg)",
                arguments:["arg":argument],in:nil,contentWorld:.page) as? String
            guard let self, self.web === web, self.session == expected,
                  self.permitted, self.findRequest == request else { return }
            self.findResult = result ?? "Search unavailable"
        }
    }

    // WebKit's own touch recognizers can start before the second finger lands.
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                           shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        gestureRecognizer is UIPinchGestureRecognizer
    }

    @objc private func pinchNote(_ gesture: UIPinchGestureRecognizer) {
        guard permitted, ready, let web, gesture.view === web else { return }
        let start = gesture.state == .began
        guard start || gesture.state == .changed || gesture.state == .ended else { return }
        let point = gesture.location(in:web)
        invoke("phoneWriter.zoom(arg)", argument:["session":session, "action":start ? "start" : "pinch",
            "x":point.x, "y":point.y, "scale":gesture.scale])
    }

    func zoomNote(_ action: String) {
        guard ready, permitted else { return }
        invoke("phoneWriter.zoom(arg)", argument:["session":session, "action":action])
    }

    func showDetails() {
        guard let web, let note = loaded else { return }
        let expected = session
        Task {
            let info = try? await web.callAsyncJavaScript("return phoneWriter.info()",arguments:[:],in:nil,contentWorld:.page) as? [String:Any]
            guard expected == session, loaded?.id == note.id, privacy?.allows(noteID:note.id,notebookID:note.notebookID) == true else { return }
            headings = info?["outline"] as? [String] ?? []
            wordCount = info?["words"] as? Int
            sheet = .details
        }
    }

    func revisionText(_ revision: LibraryRevision) async -> String {
        guard let web, let note = loaded, note.id == revision.noteID,
              privacy?.allows(noteID:note.id,notebookID:note.notebookID) == true else { return "" }
        return (try? await web.callAsyncJavaScript("return phoneWriter.revisionText(arg)",
            arguments:["arg":["body":revision.body,"format":revision.markupLanguage]],in:nil,contentWorld:.page)) as? String ?? ""
    }

    func jump(_ index: Int) { sheet = nil; invoke("phoneWriter.jump(arg)",argument:index) }

    func publishCurrent(_ publish: Bool, id:String) {
        guard let web, let store, let loaded, let privacy, let sync, loaded.id == id else { return }
        let expected = session
        Task {
            do {
                _ = try await web.callAsyncJavaScript("await phoneWriter.flush(); return true",arguments:[:],in:nil,contentWorld:.page)
                guard expected == session, let note = store.note(id:id), !note.locked,
                      note.editorReadOnlyInfo == nil, privacy.allows(noteID:id,notebookID:note.notebookID)
                else { throw LibraryError.stale }
                if publish {
                    let link = try await sync.publish(noteID:id)
                    try store.setOrganization("published."+id,"1")
                    guard expected == session, privacy.allows(noteID:id,notebookID:note.notebookID) else { return }
                    UIPasteboard.general.setItems([["public.url":link]],options:[.localOnly:true,.expirationDate:Date().addingTimeInterval(300)])
                    issue = "Public link copied for five minutes."
                } else {
                    try await sync.stopPublishing(noteID:id)
                    try store.setOrganization("published."+id,nil)
                    issue = "Public links revoked."
                }
            } catch { issue = error.localizedDescription }
        }
    }

    func openAfterFlush(_ target: WriterSheet) {
        afterFlush { [self] note in
            guard target != .markdown || note.markupLanguage == 1 || store?.sourceDraft(for:note.id) != nil
            else { throw LibraryError.stale }
            sheet = target
        }
    }

    func afterFlush(_ action: @escaping (LibraryNote) throws -> Void) {
        guard let web, let store, let loaded, let privacy else { return }
        let expected = session
        Task {
            do {
                _ = try await web.callAsyncJavaScript("await phoneWriter.flush(); return true",arguments:[:],in:nil,contentWorld:.page)
                guard expected == session, let note = store.note(id:loaded.id),
                      privacy.allows(noteID:note.id,notebookID:note.notebookID)
                else { throw LibraryError.stale }
                try action(note)
            } catch { issue = error.localizedDescription }
        }
    }

    func export(_ format: NoteExportFormat) {
        guard let web, let store, let note = loaded, let privacy else { return }
        Task {
            do {
                guard privacy.allows(noteID:note.id,notebookID:note.notebookID) else { throw LibraryError.unavailable }
                _ = try await web.callAsyncJavaScript("await phoneWriter.flush(); return true",arguments:[:],in:nil,contentWorld:.page)
                guard let current = loaded, current.id == note.id, store.note(id:current.id) == current,
                      privacy.allows(noteID:current.id,notebookID:current.notebookID) else { throw LibraryError.unavailable }
                let html: String
                if format == .markdown {
                    html = current.body
                } else {
                    guard let rendered = try await web.callAsyncJavaScript("return phoneWriter.exportHTML()",arguments:[:],in:nil,contentWorld:.page) as? String else { throw LibraryError.unavailable }
                    html = rendered
                }
                let url = try await NoteFileExporter.export(title:current.title,html:html,format:format,
                    markupLanguage:format == .markdown ? current.markupLanguage : 2,offlineLabel:{ id in
                    guard privacy.allows(noteID:note.id,notebookID:note.notebookID) else { return nil }
                    return store.resource(id:id,noteID:note.id)?.title
                }) { id in
                    guard privacy.allows(noteID:note.id,notebookID:note.notebookID) else { return nil }
                    return store.localResourceURL(id:id,noteID:note.id)
                }
                guard loaded == current, store.note(id:current.id) == current,
                      privacy.allows(noteID:current.id,notebookID:current.notebookID) else {
                    NoteFileExporter.discard(url); throw LibraryError.unavailable
                }
                exported = url; sheet = .share
            } catch { issue = error.localizedDescription }
        }
    }
}

@MainActor
struct WriterWebView: UIViewRepresentable {
    let writer: MobileWriter
    let note: LibraryNote?
    let settings: [String:Any]
    let store: LibraryStore
    let sync: JoplinSync
    let privacy: MobilePrivacy

    func makeUIView(context: Context) -> WKWebView {
        writer.store = store; writer.sync = sync; writer.privacy = privacy
        return writer.makeWebView()
    }
    func updateUIView(_ web: WKWebView, context: Context) { writer.update(note:note,settings:settings) }
    func makeCoordinator() -> MobileWriter { writer }
    static func dismantleUIView(_ web: WKWebView, coordinator: MobileWriter) { coordinator.detach(web) }
}
