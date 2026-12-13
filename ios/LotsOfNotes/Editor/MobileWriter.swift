import Combine
import SwiftUI
import WebKit

enum WriterSheet: String, Identifiable {
    case markdown, portableMarkdown, insert, attach, camera, photos, scan, drawing, pickNote, details, share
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

enum NewNoteFocus: String {
    case title, checklist
}

enum WriterKeyboardAction: String {
    case find, focus, escape
}

/// The styles on the selected text, and the colors the editor offers.
struct WriterSelectionFormat: Equatable {
    var bold = false, italic = false, underline = false, strike = false
    init(_ values: [String: Any]) {
        bold = values["bold"] as? Bool ?? false
        italic = values["italic"] as? Bool ?? false
        underline = values["underline"] as? Bool ?? false
        strike = values["strike"] as? Bool ?? false
    }
}

struct WriterPalettes {
    struct Swatch { let name: String, value: String }
    var highlight: [Swatch] = [], ink: [Swatch] = []
    init() {}
    init(_ values: Any?) {
        func swatches(_ key: String) -> [Swatch] {
            ((values as? [String: Any])?[key] as? [[String]] ?? []).compactMap {
                $0.count == 2 ? Swatch(name: $0[0], value: $0[1]) : nil
            }
        }
        highlight = swatches("highlight")
        ink = swatches("ink")
    }
}

/// The web content is usually the first responder while writing. Declare
/// editor commands on its responder chain as well as on the native toolbar.
private final class WriterKeyboardWebView: WKWebView {
    var performShortcut: ((WriterKeyboardAction) -> Void)?
    var handlesEscape = false
    /// Set while editable note text is selected.
    var selectionFormat: WriterSelectionFormat?
    var palettes = WriterPalettes()
    var formatSelection: ((_ action: String, _ value: String) -> Void)?
    static let formatMenu = UIMenu.Identifier("net.lotsofnotes.selection-format")

    override func buildMenu(with builder: UIMenuBuilder) {
        super.buildMenu(with: builder)
        guard builder.system == .context, let format = selectionFormat else { return }
        // The phone's narrow menu shows an icon only for an item without a
        // title. Icons keep the colors on its first page.
        let compact = UIDevice.current.userInterfaceIdiom == .phone
        func icon(_ name: String, _ title: String) -> UIImage? {
            let image = UIImage(systemName: name)
            image?.accessibilityLabel = title
            return image
        }
        func style(_ title: String, _ image: String, _ action: String, _ on: Bool) -> UIAction {
            UIAction(title: compact ? "" : title, image: icon(image, title), state: on ? .on : .off) { [weak self] _ in
                self?.formatSelection?(action, "")
            }
        }
        func colors(_ title: String, _ image: String, _ action: String, _ swatches: [WriterPalettes.Swatch]) -> UIMenu {
            UIMenu(title: compact ? "" : title, image: icon(image, title), children: swatches.map { swatch in
                let color = UIColor(writerHex: swatch.value)
                let icon = color.map { UIImage(systemName: "circle.fill")?.withTintColor($0, renderingMode: .alwaysOriginal) }
                    ?? UIImage(systemName: "circle.slash")
                return UIAction(title: swatch.name, image: icon) { [weak self] _ in
                    self?.formatSelection?(action, swatch.value)
                }
            })
        }
        let common = UIMenu(options: .displayInline, children: [
            style("Bold", "bold", "bold", format.bold),
            colors("Highlight", "highlighter", "highlight", palettes.highlight),
            colors("Color", "paintpalette", "ink", palettes.ink)
        ])
        let styles = UIMenu(options: .displayInline, children: [
            style("Italic", "italic", "italic", format.italic),
            style("Underline", "underline", "underline", format.underline),
            style("Strikethrough", "strikethrough", "strike", format.strike)
        ])
        // The expanded menu lays each group out as a row of icons.
        if compact { common.preferredElementSize = .small; styles.preferredElementSize = .small }
        let menu = UIMenu(identifier: Self.formatMenu, options: .displayInline, children: [common, styles])
        // The system's own Format menu repeats three of these.
        builder.remove(menu: .textStyle)
        builder.insertSibling(menu, afterMenu: .standardEdit)
    }
    // The editor has its own formatting bar with a Hide keyboard button. Leave
    // out the system's second bar so more of the note stays visible.
    override var inputAccessoryView: UIView? { nil }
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
final class MobileWriter: NSObject, ObservableObject, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    @Published private(set) var needsReload = false
    private var retries = 0
    @Published var sheet: WriterSheet?
    @Published var issue: String?
    @Published var linkedNote: String?
    var anchor = ""
    /// On iPad, the library query can change while this editor stays mounted.
    private var matches: [String] = []
    /// Set for a note that was just created, so its first version opens ready to type.
    var startsTyping: NewNoteFocus?
    /// Called after the last edits have reached the library and the editor has closed.
    var closed: ((String) -> Void)?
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
    /// How far down each recent note was left, newest last. Numbers only.
    private static let scrollKey = "editor.scroll"
    private var scrollTops: [[String:Any]] {
        LotsOfNotesApp.preferences.array(forKey:Self.scrollKey) as? [[String:Any]] ?? []
    }
    private func rememberScroll(_ top: Int, noteID: String) {
        var tops = scrollTops.filter { $0["id"] as? String != noteID }
        if top > 0 { tops.append(["id":noteID,"top":top]) }
        LotsOfNotesApp.preferences.set(Array(tops.suffix(100)), forKey:Self.scrollKey)
    }
    private var tracksPosition: Bool { UIDevice.current.userInterfaceIdiom == .pad }
    private(set) var session = ""
    /// The version that was on screen before the editor last reopened. Typing
    /// already on its way from the web view still names that generation.
    private struct Retired {
        let generation: String
        var note: LibraryNote
        var newest: Int
        var copyID: String?
    }
    private var retired: Retired?
    private var newestWrite = 0
    private var insertSession: String?
    private var selectedPicker: WriterSheet?
    private(set) var pickerID = UUID()
    private var ready = false
    private var permitted = false
    private var preferenceValues: NSDictionary = [:]
    private var pickerReply: ((Any?, String?) -> Void)?

    // A list command can also target the live iPad detail pane. Do not let
    // Trash overtake pending WebKit input or an uncommitted keyboard suggestion.
    private static let writers = NSHashTable<MobileWriter>.weakObjects()
    static func flushBeforeTrash(_ ids: Set<String>, in store: LibraryStore) async throws {
        for writer in writers.allObjects where writer.store === store && writer.ready && writer.permitted {
            guard let current = writer.loaded, current.deletedAt == 0, !current.readOnly,
                  ids.contains(current.id), let web = writer.web else { continue }
            let session = writer.session
            _ = try await web.callAsyncJavaScript("await phoneWriter.flush(); return true",
                                                   arguments:[:],in:nil,contentWorld:.page)
            guard writer.session == session, writer.permitted else { throw LibraryError.stale }
        }
    }

    func makeWebView() -> WKWebView {
        Self.writers.add(self)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "lotsWriter")
        let view = WriterKeyboardWebView(frame: .zero, configuration: config)
        view.handlesEscape = handlesEscape
        view.performShortcut = { [weak self] action in
            guard let self, self.permitted else { return }
            self.keyboardActions.send(action)
        }
        view.formatSelection = { [weak self] action, value in
            guard let self, self.ready, self.permitted else { return }
            self.invoke("phoneWriter.format(arg.action, arg.value, arg.generation)",
                        argument: ["action": action, "value": value, "generation": self.session])
        }
        view.scrollView.isScrollEnabled = false
        view.scrollView.keyboardDismissMode = .interactive
        view.navigationDelegate = self
        view.isOpaque = false
        view.backgroundColor = .editorPaper(theme: LotsOfNotesApp.preferences.string(forKey: "appAccent"))
        if let dark = preferenceValues["isDark"] as? Bool { view.overrideUserInterfaceStyle = dark ? .dark : .light }
        self.web = view
        retries = 0
        ready = false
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

    func update(note: LibraryNote?, settings: [String: Any], matches: [String] = []) {
        if !preferenceValues.isEqual(to: settings) {
            preferenceValues = settings as NSDictionary
            if let dark = settings["isDark"] as? Bool {
                web?.overrideUserInterfaceStyle = dark ? .dark : .light
            }
            web?.backgroundColor = .editorPaper(theme: settings["theme"] as? String)
            if ready { invoke("phoneWriter.preferences(arg)", argument: settings) }
        }
        // A SwiftUI render can arrive after additional keystrokes have already
        // committed to SQLite. Reopening its captured value would rewind the
        // DOM and reject the newer input messages under a fresh generation.
        let latest = note.flatMap { store?.note(id:$0.id) }
        permitted = latest.map { privacy?.allows(noteID:$0.id,notebookID:$0.notebookID) == true } ?? false
        current = permitted ? latest : nil
        let changedQuery = self.matches != matches
        self.matches = permitted ? matches : []
        store?.showAttachments(in: current?.id, viewer: attachmentViewer)
        guard ready else { return }
        guard let note = current else {
            if loaded != nil { clear() }
            return
        }
        if note.id == loaded?.id && note.body == loaded?.body && note.title == loaded?.title &&
            note.markupLanguage == loaded?.markupLanguage && note.readOnly == loaded?.readOnly && note.deletedAt == loaded?.deletedAt &&
            note.isConflict == loaded?.isConflict && note.shareID == loaded?.shareID {
            if changedQuery {
                // Change the displayed results without resetting edits or undo history.
                invoke("phoneWriter.showMatches(arg.words, arg.generation)", argument: ["words": matches, "generation": session])
            }
            loaded = note
            return
        }
        retired = loaded.map { Retired(generation: session, note: $0, newest: newestWrite) }
        loaded = note
        session = UUID().uuidString
        (web as? WriterKeyboardWebView)?.selectionFormat = nil
        newestWrite = 0
        var data: [String: Any] = ["id":note.id,"notebookId":note.notebookID,"title":note.title,"body":note.body,
                                   "markupLanguage":note.markupLanguage,"readOnly":note.readOnly || note.deletedAt > 0,
                                   "generation":session,"anchor":anchor]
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
        if let top = scrollTops.last(where: { $0["id"] as? String == note.id })?["top"] as? Int { data["top"] = top }
        if !matches.isEmpty { data["matches"] = matches }
        if let startsTyping, note.editorReadOnlyInfo == nil, note.title.isEmpty,
           startsTyping == .checklist || note.body.isEmpty, data["position"] == nil {
            data["focus"] = startsTyping.rawValue
            web?.becomeFirstResponder()
        }
        anchor = ""
        startsTyping = nil
        invoke("phoneWriter.open(arg)",argument:data)
    }

    func clear() {
        (web as? WriterKeyboardWebView)?.selectionFormat = nil
        store?.showAttachments(in: nil, viewer: attachmentViewer)
        matches = []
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

    /// Leaving the app commits typing, which hides the keyboard.
    func pause() {
        if ready { invoke("return await phoneWriter.pause()") }
    }

    /// Bring the keyboard back if the same note was being typed in.
    func resume() {
        guard ready, permitted, loaded != nil, sheet == nil, web?.window != nil else { return }
        let session = session
        web?.callAsyncJavaScript("return phoneWriter.wasTyping(arg)",arguments:["arg":session],in:nil,in:.page) { [weak self] result in
            guard let self, case .success(let value) = result, value as? Bool == true,
                  self.session == session, self.sheet == nil else { return }
            self.web?.becomeFirstResponder()
            self.invoke("phoneWriter.resume(arg)",argument:session)
        }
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
        let closed = self.closed
        view.callAsyncJavaScript("return await phoneWriter.flush()",arguments:[:],in:nil,in:.page) { result in
            release()
            if case .success = result { closed?(note.id) }
        }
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
            (web as? WriterKeyboardWebView)?.palettes = WriterPalettes((body["payload"] as? [String: Any])?["palettes"])
            invoke("phoneWriter.preferences(arg)",argument:preferenceValues)
            update(note: current, settings: preferenceValues as? [String:Any] ?? [:], matches: matches)
            replyHandler(nil,nil)
            return
        }
        // A change already in transit from a different editor must wait for
        // the writer, then pass all the original generation and access checks.
        if name == "change", let store, store.batchActivity != nil {
            Task { @MainActor in
                await store.waitForBatchWrite()
                self.userContentController(userContentController, didReceive:message, replyHandler:replyHandler)
            }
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
        if name == "scroll" {
            if let top = payload["top"] as? Int { rememberScroll(top, noteID:id) }
            replyHandler(nil,nil)
            return
        }
        if name == "external", let address = payload["url"] as? String,
           let url = URL(string: address), let link = LibraryAppLink(url: url) {
            appLinks.send(link.url)
            replyHandler(nil, nil)
            return
        }
        if name == "selection" {
            (web as? WriterKeyboardWebView)?.selectionFormat =
                (payload["format"] as? [String: Any]).map(WriterSelectionFormat.init)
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
                    let value = try store.saveNote(id:id,title:title,body:text,expectedUpdatedAt:loaded.updatedAt,markupLanguage:format)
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
                        try store.preserveFailedEdit(id:id,title:title,text:text,format:format)
                        warning = "Saved a local recovery copy. See Settings → Sync and recovery."
                    } catch { warning = "Could not save a recovery copy. Keep the editor open and copy your changes." }
                }
                replyHandler(nil,warning)
            }
            return
        }
        if name == "pickNote" {
            guard !fresh.readOnly && fresh.deletedAt == 0 else { replyHandler(nil,"Read-only note."); return }
            finishPick(nil); pickerReply = replyHandler; sheet = .pickNote
            return
        }
        if name == "attach" {
            guard fresh.editorReadOnlyInfo == nil, sheet == nil else { replyHandler(nil,"This note is read only."); return }
            insertSession = session
            selectedPicker = nil
            sheet = .insert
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
        if late.copyID == nil, let saved = try? store.saveNote(id:fresh.id,title:title,body:text,
                                                               expectedUpdatedAt:late.note.updatedAt,markupLanguage:format) {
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
        if let id = chosen?.id, let target = store?.note(id:id), target.deletedAt == 0,
           privacy?.allows(noteID:target.id,notebookID:target.notebookID) == true {
            // Do not turn private body text into a link label in a different share.
            let canUseBody = !target.locked && loaded?.shareID == target.shareID
            let title = canUseBody ? MobileNoteText.title(target) : target.title
            callback(["id":target.id,"title":title],nil)
        } else { callback(NSNull(),nil) }
    }

    private func handle(_ action: String, payload: [String:Any], note: LibraryNote) async throws -> Any? {
        guard let store, let privacy, let sync else { throw LibraryError.unavailable }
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
        if action == "openResource" || action == "reference" {
            guard active(), let url else { throw LibraryError.unavailable }
            quickLook = url; return nil
        }
        let kind = AttachmentThumbnail.kind(resource.mime)
        let supported = kind != "file" && resource.size > 0 && resource.size <= AttachmentThumbnail.limit(kind)
        var result: [String:Any] = ["id":id,"title":resource.title,"mime":resource.mime,"kind":kind,"size":resource.size,
                                    "local":url != nil,"previewSupported":supported,"canPreview":supported && url != nil,
                                    "state":url == nil ? "missing" : kind == "file" ? "unsupported" : supported ? "ready" : "too-large"]
        if action == "metadata" || action == "download" { return result }
        guard action == "preview" else { throw LibraryError.unavailable }
        if let url, supported, let page = payload["page"] as? Int, let side = payload["side"] as? Int {
            let value = await Task.detached { AttachmentThumbnail.render(url:url,kind:kind,page:page,side:side) }.value
            guard active() else { throw LibraryError.unavailable }
            if let value {
                result["page"] = page; result["pageCount"] = value.pageCount
                if let text = value.text { result["text"] = text }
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
        if query.isEmpty && permitted { web?.find("", configuration: WKFindConfiguration()) { _ in } }
    }

    func find(_ query: String, backwards: Bool) {
        searchChanged(query)
        guard let web, permitted, !query.isEmpty else { return }
        let expected = session, request = findRequest
        let config = WKFindConfiguration()
        config.backwards = backwards; config.wraps = true
        web.find(query,configuration:config) { [weak self, weak web] result in
            guard let self, self.web === web, self.session == expected,
                  self.permitted, self.findRequest == request else { return }
            self.findResult = result.matchFound ? "" : "No match"
        }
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

    func openAfterFlush(_ target: WriterSheet) {
        guard let web, let store, let loaded, let privacy else { return }
        let expected = session
        Task {
            do {
                _ = try await web.callAsyncJavaScript("await phoneWriter.flush(); return true",arguments:[:],in:nil,contentWorld:.page)
                guard expected == session, let note = store.note(id:loaded.id),
                      privacy.allows(noteID:note.id,notebookID:note.notebookID),
                      target != .markdown || note.markupLanguage == 1 || store.sourceDraft(for:note.id) != nil
                else { throw LibraryError.stale }
                sheet = target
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

extension UIColor {
    /// A palette color such as "#ffe49a". Nil for values that clear a color.
    convenience init?(writerHex value: String) {
        guard value.count == 7, value.hasPrefix("#"), let rgb = Int(value.dropFirst(), radix: 16) else { return nil }
        self.init(rgb: rgb)
    }
    /// Matches --paper in the editor, so the bars and the note read as one page.
    static func editorPaper(theme: String?) -> UIColor {
        if let theme = theme.flatMap(MobileTheme.named) { return theme.uiColor(.paper) }
        return UIColor { $0.userInterfaceStyle == .dark ? UIColor(rgb: 0x191B1F) : .white }
    }
}

@MainActor
struct WriterWebView: UIViewRepresentable {
    let writer: MobileWriter
    let note: LibraryNote?
    let settings: [String:Any]
    let matches: [String]
    let store: LibraryStore
    let sync: JoplinSync
    let privacy: MobilePrivacy

    func makeUIView(context: Context) -> WKWebView {
        writer.store = store; writer.sync = sync; writer.privacy = privacy
        return writer.makeWebView()
    }
    func updateUIView(_ web: WKWebView, context: Context) { writer.update(note:note,settings:settings,matches:matches) }
    func makeCoordinator() -> MobileWriter { writer }
    static func dismantleUIView(_ web: WKWebView, coordinator: MobileWriter) { coordinator.detach(web) }
}
