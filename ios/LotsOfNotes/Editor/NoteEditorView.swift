import SwiftUI
import QuickLook
import GameController
import WebKit

private struct AttachmentFilePicker: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context: Context) -> UIDocumentPickerViewController {
        UIDocumentPickerViewController(forExporting: [url], asCopy: true)
    }
    func updateUIViewController(_ controller: UIDocumentPickerViewController, context: Context) {}
}

// The online player has no editor message handlers or access to the library.
private struct VideoPlayerSheet: UIViewRepresentable {
    let url: URL
    func makeUIView(context:Context) -> WKWebView {
        let config=WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.allowsInlineMediaPlayback=true
        config.allowsPictureInPictureMediaPlayback=true
        let view=WKWebView(frame:.zero,configuration:config)
        let html="""
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <body style="margin:0;background:black">
        <iframe src="\(url.absoluteString)" style="width:100%;height:100%;border:0"
          allow="fullscreen; picture-in-picture; encrypted-media" allowfullscreen></iframe>
        """
        view.loadHTMLString(html,baseURL:URL(string:"https://net.lotsofnotes.ios/"))
        return view
    }
    func updateUIView(_ view:WKWebView,context:Context) {}
}

struct NoteEditorView<LibraryActions: View>: View {
    private let moveNote: (String) -> Void
    private let libraryActions: (LibraryNote) -> LibraryActions
    let noteID: String
    var initialCapture: String? = nil
    @EnvironmentObject private var store: LibraryStore
    @EnvironmentObject private var routes: MobileRouteInbox
    @EnvironmentObject private var sync: JoplinSync
    @EnvironmentObject private var privacy: MobilePrivacy
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.colorScheme) private var scheme
    @Environment(\.colorSchemeContrast) private var contrast
    @ScaledMetric(relativeTo: .body) private var textScale: CGFloat = 1
    @StateObject private var writer: MobileWriter
    @State private var focus = false
    @State private var finding = false
    @State private var confirmPublication = false
    @AccessibilityFocusState private var editorMenuFocused: Bool
    @State private var search = ""
    @State private var pickerSearch = ""
    @State private var beganCapture = false
    @AppStorage("downloadAttachmentsOnNoteOpen") private var autoDownload = true
    @AppStorage("editorFontSize") private var fontSize = WritingFonts.defaultSize
    @AppStorage("editorFontStyle") private var fontStyle = WritingFonts.defaultFamily
    @AppStorage("editorLineHeight") private var leading = WritingFonts.defaultLeading
    @AppStorage("editorParagraphSpacing") private var paragraphSpacing = WritingFonts.defaultParagraph
    @AppStorage("editorLineWidth") private var width = "Full"
    @AppStorage("workspaceTheme") var workspaceTheme = WorkspaceTheme.classic
    @AppStorage("appAccent") private var accent = "Ocean"

    init(noteID: String, initialCapture: String? = nil, anchor:String = "",
         moveNote: @escaping (String) -> Void,
         @ViewBuilder libraryActions: @escaping (LibraryNote) -> LibraryActions) {
        self.moveNote = moveNote
        self.libraryActions = libraryActions
        let instance = MobileWriter()
        instance.anchor = anchor
        _writer = StateObject(wrappedValue:instance)
        self.noteID = noteID
        self.initialCapture = initialCapture
    }

    @State private var loadingEditor = false
    private var note: LibraryNote? {
        guard let note = store.note(id:noteID), privacy.allows(noteID:noteID,notebookID:note.notebookID) else { return nil }
        return note
    }
    private var linked: Binding<Bool> {
        Binding(get: { writer.linkedNote != nil }, set: { if !$0 { writer.linkedNote = nil; writer.linkedAnchor = "" } })
    }
    private var writingPreferences: [String: Any] {
        let color = MobileAccent.rgb(accent, dark:scheme == .dark, increasedContrast:contrast == .increased)
        return ["skin":workspaceTheme.rawValue, "auto":autoDownload, "size":fontSize * Double(textScale), "font":fontStyle, "leading":leading, "paragraph":paragraphSpacing,
                "width":width, "accent":String(format:"#%06X", color), "isDark":scheme == .dark]
    }

    var body: some View {
        VStack(spacing:0) {
            if let note {
                if !note.shareID.isEmpty && note.editorReadOnlyInfo == nil {
                    Label("Shared notebook",systemImage:"person.2").font(.caption).foregroundStyle(.secondary)
                }
                if writer.needsReload {
                    Button("Retry loading editor",systemImage:"arrow.clockwise") { writer.retryLoading() }
                        .padding(8)
                }
                if store.sourceDraft(for:note.id) != nil, note.deletedAt == 0 {
                    Button("Resume Markdown draft",systemImage:"doc.text") { writer.sheet = .markdown }
                        .font(.callout).padding(6)
                }
                if finding { searchBar }
                WriterWebView(writer: writer, note: note, settings: writingPreferences,store:store,sync:sync,privacy:privacy)
                    .task(id:writer.ready) {
                        loadingEditor = false
                        guard !writer.ready else { return }
                        do { try await Task.sleep(for:.milliseconds(400)) } catch { return }
                        loadingEditor = !writer.ready
                    }
                    .overlay {
                        if loadingEditor && !writer.ready && !writer.needsReload {
                            ProgressView("Opening editor…").allowsHitTesting(false)
                        }
                    }
                if focus {
                    Button { focus = false } label: { Label("Leave focus mode",systemImage:"arrow.down.right.and.arrow.up.left") }
                        .font(.footnote).padding(6)
                        .keyboardShortcut(.cancelAction)
                        .accessibilityHint("Restores the editor actions and navigation bar.")
                }
            } else {
                ContentUnavailableView("Note unavailable",systemImage:"lock",description:Text("Unlock the notebook to read this note."))
                if privacy.isProtected(noteID:noteID) {
                    Button("Unlock") { Task { _ = await privacy.unlock() } }
                }
            }
        }
        .background(workspaceTheme.paper)
        .toolbarBackground(workspaceTheme.desk, for:.navigationBar)
        .toolbarBackground(workspaceTheme == .classic ? .automatic : .visible, for:.navigationBar)
        .onKeyPress("f", phases: .down) { key in
            guard key.modifiers == .command else { return .ignored }
            focus = false; finding = true; return .handled
        }
        .onKeyPress(.escape) {
            if finding { closeFind(); return .handled }
            if focus { focus = false; return .handled }
            return .ignored
        }
        .toolbar {
            if let note, !focus {
                ToolbarItemGroup(placement: .topBarTrailing) { actions(note) }
            }
        }
        .toolbar(focus ? .hidden : .automatic,for:.navigationBar)
        .navigationBarTitleDisplayMode(.inline)
        .onReceive(writer.appLinks) { routes.receive($0) }
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidChangeFrameNotification)) { _ in
            writer.keyboardDidSettle()
        }
        .onReceive(writer.keyboardActions) { action in
            switch action {
            case .find: focus = false; finding = true
            case .focus: focus = true; finding = false
            case .escape:
                if finding { closeFind() } else if focus { focus = false }
            }
        }
        .onChange(of: focus) { _, focused in
            writer.handlesEscape = focused || finding
            if !focused && !finding { editorMenuFocused = true }
        }
        .onChange(of: finding) { _, searching in writer.handlesEscape = searching || focus }
        .onChange(of: sync.lastSuccessfulSync) { _, _ in writer.refreshAttachmentsAfterSync() }
        .onAppear {
            if !beganCapture, note?.readOnly == false, let initialCapture {
                beganCapture = true
                writer.sheet = WriterSheet(rawValue:initialCapture)
            }
        }
        .onReceive(NotificationCenter.default.publisher(for:UIApplication.willResignActiveNotification)) { _ in
            writer.flushWebEdits()
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background {
                writer.discardRecording(notify:true)
                writer.finishPick(nil)
                if writer.sheet == .pickNote { writer.sheet = nil }
                if privacy.appLockEnabled || privacy.isProtected(noteID:noteID) {
                    writer.clear()
                }
            }
        }
        .sheet(item:$writer.sheet,onDismiss:{
            writer.finishPick(nil)
            writer.sheetDismissed()
            if let url = writer.exported { NoteFileExporter.discard(url); writer.exported = nil }
        }) { sheet in
            let requestID = writer.pickerID
            let complete: (Result<[CaptureAttachment],Error>) -> Void = { result in
                writer.completePicker(result,requestID:requestID,noteID:noteID)
            }
            switch sheet {
            case .markdown:
                if let note {
                    MarkdownSourceSheet(note:note,stored:store.sourceDraft(for:note.id)) { writer.sheet = nil }
                        .id(note.id)
                }
            case .portableMarkdown:
                if let note { CollectionExportView(notes:[note],title:note.title,portable:true) }
            case .video:
                if let url = writer.videoURL, note != nil { VideoPlayerSheet(url:url) }
            case .pickNote: pickNote
            case .details: details
            case .insert: insertMenu
            case .attach:
                IntegrationFilePicker { result in complete(result) }
            case .camera:
                NotePhotoPicker(source:.camera,onResult:complete)
            case .photos:
                NotePhotoPicker(source:.library,onResult:complete)
            case .scan:
                DeviceScanner { value in complete(value.map { $0.map { [$0] } ?? [] }) }
            case .drawing:
                DrawingCapture { value in complete(value.map { $0.map { [$0] } ?? [] }) }
            case .editPhoto:
                if let request = writer.photoRequest, request.note.id == note?.id {
                    NotePhotoEditor(url:request.url,initial:request.initial) { writer.finishPhoto(request,framing:$0) }
                        .id(request.id)
                }
            case .saveAttachment:
                if let url = writer.exported, note != nil { AttachmentFilePicker(url:url) }
            case .share:
                if let url = writer.exported, note != nil { IntegrationShareSheet(items:[url]) }
            }
        }
        .quickLookPreview($writer.quickLook)
        .navigationDestination(isPresented:linked) {
            if let next = writer.linkedNote {
                NoteEditorView(noteID: next, anchor: writer.linkedAnchor, moveNote: moveNote, libraryActions: libraryActions)
            }
        }
        .alert("Note editor",isPresented:Binding(get:{ writer.issue != nil },set:{if !$0 {writer.issue = nil}})) {
            Button("OK",role:.cancel) { writer.issue = nil }
        } message: { Text(writer.issue ?? "") }
    }

    @ViewBuilder
    private func actions(_ note: LibraryNote) -> some View {
        Button { finding = true } label: { Label("Find",systemImage:"magnifyingglass") }
            .keyboardShortcut("f", modifiers: .command)
            .accessibilityHint("Searches within this note.")
        Button { writer.showDetails() } label: { Label("Note information",systemImage:"info.circle") }
        Menu {
            if store.canMoveNote(note) {
                Button("Move to Notebook", systemImage: "folder") {
                    // The menu can open before WebKit accepts its first edit.
                    if writer.ready {
                        writer.afterFlush { current in moveNote(current.id) }
                    } else {
                        moveNote(note.id)
                    }
                }
            }
            Button("Copy App Link", systemImage: "link") { routes.copy(.note, id: note.id, from: store) }
            if note.markupLanguage == 1 && !note.readOnly && !note.isConflict && note.deletedAt == 0 {
                Button("Edit Markdown source") { writer.openAfterFlush(.markdown) }
            }
            Button("Focus mode",systemImage:"arrow.up.left.and.arrow.down.right") { focus = true; finding = false }
                .keyboardShortcut("f", modifiers: [.command, .shift])
            Menu("Zoom", systemImage:"plus.magnifyingglass") {
                Button("Fit tables", systemImage:"arrow.left.and.right") { writer.zoomNote("fit") }
                Button("Zoom out", systemImage:"minus.magnifyingglass") { writer.zoomNote("out") }
                Button("Zoom in", systemImage:"plus.magnifyingglass") { writer.zoomNote("in") }
                Button("Actual size (100%)", systemImage:"arrow.counterclockwise") { writer.zoomNote("reset") }
            }
            Menu("Export",systemImage:"square.and.arrow.up") {
                if note.editorReadOnlyInfo == nil && !note.locked {
                    Button("Publish to web…",systemImage:"globe") { confirmPublication = true }
                    Divider()
                }
                Button("Markdown only") { writer.export(.markdown) }
                Button("Markdown with files and folders (ZIP)") { writer.openAfterFlush(.portableMarkdown) }
                Button("HTML") { writer.export(.html) }
                Button("Plain text") { writer.export(.text) }
                Button("PDF") { writer.export(.pdf) }
            }
            Divider()
            libraryActions(note)
        } label: { Label("Note actions", systemImage: "ellipsis") }
        .confirmationDialog("Anyone with the public link can read the note, its attachments and future changes.",isPresented:$confirmPublication,titleVisibility:.visible) {
            Button("Publish and copy public link") { writer.publishCurrent(true,id:note.id) }
            Button("Revoke public links",role:.destructive) { writer.publishCurrent(false,id:note.id) }
        }
        .accessibilityIdentifier("library.noteActions")
        .accessibilityFocused($editorMenuFocused)
        .accessibilityHint("Opens link, focus, export and organization options.")
    }
    private var insertMenu: some View {
        NavigationStack {
            List {
                Button("Choose file",systemImage:"doc") { writer.chooseInsertion(.attach) }
                Button("Take photo",systemImage:"camera") { writer.chooseInsertion(.camera) }
                Button("Photo library",systemImage:"photo.on.rectangle") { writer.chooseInsertion(.photos) }
                Button("Scan document",systemImage:"document.viewfinder") { writer.chooseInsertion(.scan) }
                Button("Draw",systemImage:"pencil.tip") { writer.chooseInsertion(.drawing) }
            }
            .navigationTitle("Insert")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement:.cancellationAction) {
                    Button("Cancel") { writer.sheet = nil }.keyboardShortcut(.cancelAction)
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
    private var searchBar: some View {
        HStack(spacing: 2) {
            NoteFindField(text: $search, close: closeFind, submit: { writer.find(search, backwards: false) })
                .fixedSize(horizontal: false, vertical: true)
                .frame(minWidth: 60, minHeight: 36)
            if !writer.findResult.isEmpty { Text(writer.findResult).font(.caption).foregroundStyle(.secondary) }
            Button { writer.find(search,backwards:true) } label: { Label("Previous result",systemImage:"chevron.up").frame(minWidth:44,minHeight:44).contentShape(Rectangle()) }
                .keyboardShortcut("g", modifiers: [.command, .shift])
            Button { writer.find(search,backwards:false) } label: { Label("Next result",systemImage:"chevron.down").frame(minWidth:44,minHeight:44).contentShape(Rectangle()) }
                .keyboardShortcut("g", modifiers: .command)
            Button(action: closeFind) { Label("Close find",systemImage:"xmark").frame(minWidth:44,minHeight:44).contentShape(Rectangle()) }
                .keyboardShortcut(.cancelAction)
        }.labelStyle(.iconOnly).textFieldStyle(.roundedBorder).padding(.horizontal,12)
            .onChange(of: search) { _, query in writer.searchChanged(query) }
            .fixedSize(horizontal:false, vertical:true)
    }

    private func closeFind() {
        finding = false; search = ""; writer.find("", backwards: false)
    }

    private func location(of target: LibraryNote) -> String {
        var cursor: String? = target.notebookID
        var seen = Set<String>()
        var parts = [String]()
        var space = "Personal"
        while let id = cursor, seen.insert(id).inserted,
              let book = store.visibleNotebooks.first(where: { $0.id == id }) {
            if let name = store.spaces.first(where: { $0.id == book.spaceID })?.title { space = name }
            parts.append(book.title)
            cursor = book.parentID
        }
        return ([space] + parts.reversed()).joined(separator:" › ")
    }

    private var pickNote: some View {
        NavigationStack {
            List(store.visibleNotes.filter { $0.id != noteID && $0.deletedAt == 0 && privacy.allows(noteID:$0.id,notebookID:$0.notebookID) &&
                (pickerSearch.isEmpty || $0.title.localizedCaseInsensitiveContains(pickerSearch)) }) { target in
                Button {
                    writer.finishPick(target); writer.sheet = nil
                } label: {
                    VStack(alignment:.leading) {
                        Text(target.title.isEmpty ? "Untitled note" : target.title)
                        Text(location(of:target)).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            .searchable(text:$pickerSearch,prompt:"Find a note")
            .navigationTitle("Link to note")
            .toolbar { ToolbarItem(placement:.cancellationAction) { Button("Cancel") { writer.sheet = nil } } }
        }
    }
    private var details: some View {
        NavigationStack {
            List {
                if let note {
                    Section("Note information") {
                        if let count = writer.wordCount { LabeledContent("Words",value:count.formatted()) }
                        if let info = note.editorReadOnlyInfo {
                            Label(info.label, systemImage:"eye")
                            Text(info.reason).font(.subheadline).foregroundStyle(.secondary)
                        }
                        LabeledContent("Updated",value:Date(timeIntervalSince1970:Double(note.updatedAt)/1000).formatted(date:.abbreviated,time:.shortened))
                        LabeledContent("Created",value:Date(timeIntervalSince1970:Double(note.createdAt)/1000).formatted(date:.abbreviated,time:.shortened))
                    }
                    if !writer.headings.isEmpty {
                        Section("Table of contents") {
                            ForEach(Array(writer.headings.enumerated()),id:\.offset) { idx, title in
                                Button(title.isEmpty ? "Heading" : title) { writer.jump(idx) }
                            }
                        }
                    }
                    Section("Sync and versions") {
                        NavigationLink("Sync activity") { NoteActivityView(id:noteID) }
                        NavigationLink("Compare versions") { CompareNoteView(id:noteID) }
                    }
                    Section("History on this device") {
                        NavigationLink("View note history") {
                            List(store.revisions(noteID:noteID)) { version in
                                NavigationLink {
                                    RevisionPreview(version:version,writer:writer)
                                } label: {
                                    VStack(alignment:.leading) {
                                        Text(version.title.isEmpty ? "Untitled note" : version.title)
                                        Text(Date(timeIntervalSince1970:Double(version.updatedAt)/1000).formatted())
                                            .font(.caption).foregroundStyle(.secondary)
                                    }
                                }
                            }
                            .navigationTitle("Note history")
                            .overlay { if store.revisions(noteID:noteID).isEmpty { ContentUnavailableView("No saved versions",systemImage:"clock") } }
                        }
                        if !note.readOnly && note.deletedAt == 0 {
                            Button("Save current version") {
                                do { _ = try store.checkpoint(noteID:noteID) } catch { writer.issue = error.localizedDescription }
                            }
                        }
                    }
                    Section("Backlinks") {
                        let linked = store.backlinks(noteID:noteID).filter { privacy.allows(noteID:$0.id,notebookID:$0.notebookID) }
                        if linked.isEmpty { Text("No notes link here.").foregroundStyle(.secondary) }
                        ForEach(linked) { target in
                            Button(target.title.isEmpty ? "Untitled note" : target.title) {
                                writer.sheet = nil; writer.linkedAnchor = ""; writer.linkedNote = target.id
                            }
                        }
                    }
                }
            }.navigationTitle("Note details")
                .toolbar { ToolbarItem(placement:.confirmationAction) { Button("Done") { writer.sheet = nil } } }
        }
    }
}


private struct RevisionPreview: View {
    let version: LibraryRevision
    @ObservedObject var writer: MobileWriter
    @EnvironmentObject private var store: LibraryStore
    @EnvironmentObject private var privacy: MobilePrivacy
    @State private var preview = ""
    @State private var restore = false

    var body: some View {
        Group {
            if let note = store.note(id:version.noteID), privacy.allows(noteID:note.id,notebookID:note.notebookID) {
                ScrollView {
                    VStack(alignment:.leading,spacing:12) {
                        Text(version.title.isEmpty ? "Untitled note" : version.title).font(.title2.bold())
                        NavigationLink("Compare with current note") { CompareNoteView(id:version.noteID, revision:version) }
                        Text(preview).frame(maxWidth:.infinity,alignment:.leading).textSelection(.enabled)
                    }.padding()
                }
                .task(id:version.id) { preview = await writer.revisionText(version) }
                .toolbar {
                    if !note.readOnly && note.deletedAt == 0 {
                        Button("Restore") { restore = true }
                    }
                }
                .confirmationDialog("Restore this version?",isPresented:$restore) {
                    Button("Restore version") {
                        do {
                            _ = try store.restoreRevision(id:version.id,noteID:note.id,expectedUpdatedAt:note.updatedAt)
                            writer.sheet = nil
                        } catch { writer.issue = error.localizedDescription }
                    }
                } message: { Text("The current note will be saved in its history.") }
            }
        }.navigationTitle("Saved version")
    }
}

/// UITextField normally consumes Escape while editing. Handle it on the
/// first responder so the find bar can close while the keyboard is active.
struct NoteFindField: UIViewRepresentable {
    @Binding var text: String
    let close: () -> Void
    let submit: () -> Void

    final class Field: UITextField, UITextFieldDelegate {
        var changed: ((String) -> Void)?
        var close: (() -> Void)?
        var submit: (() -> Void)?
        override var keyCommands: [UIKeyCommand]? {
            let escape = UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(escapePressed(_:)))
            escape.wantsPriorityOverSystemBehavior = true
            return [escape] + (super.keyCommands ?? [])
        }
        // Hardware input can bypass UITextField's command chain. Observe only
        // Escape while Find owns focus, without replacing another listener.
        private weak var escapeButton: GCControllerButtonInput?
        func textFieldDidBeginEditing(_ textField: UITextField) {
            guard let input = GCKeyboard.coalesced?.keyboardInput,
                  let key = input.button(forKeyCode: .escape), key.pressedChangedHandler == nil else { return }
            escapeButton = key
            key.pressedChangedHandler = { [weak self, weak input] _, _, pressed in
                guard pressed, let input else { return }
                let modifiers: [GCKeyCode] = [.leftShift, .rightShift, .leftControl, .rightControl,
                                              .leftAlt, .rightAlt, .leftGUI, .rightGUI]
                guard !modifiers.contains(where: { input.button(forKeyCode: $0)?.isPressed == true }) else { return }
                Task { @MainActor [weak self] in
                    guard let self, isFirstResponder, window?.isKeyWindow == true,
                          markedTextRange == nil else { return }
                    close?()
                }
            }
        }
        private func stopObservingEscape() {
            escapeButton?.pressedChangedHandler = nil
            escapeButton = nil
        }
        func textFieldDidEndEditing(_ textField: UITextField) { stopObservingEscape() }
        override func didMoveToWindow() {
            super.didMoveToWindow()
            if window != nil { becomeFirstResponder() }
            else { stopObservingEscape() }
        }
        @objc private func escapePressed(_ sender: UIKeyCommand) {
            if markedTextRange == nil { close?() }
            else { unmarkText() }
        }
        static func isEscape(_ code: UIKeyboardHIDUsage, modifiers: UIKeyModifierFlags) -> Bool {
            // A hardware lock state can accompany an otherwise plain Escape.
            code == .keyboardEscape && modifiers.intersection([.command, .alternate, .control, .shift]).isEmpty
        }
        func textField(_ textField: UITextField, shouldChangeCharactersIn range: NSRange,
                       replacementString string: String) -> Bool {
            guard string == "\u{1B}", markedTextRange == nil else { return true }
            close?()
            return false
        }
        override func insertText(_ text: String) {
            if text == "\u{1B}" && markedTextRange == nil { close?(); return }
            super.insertText(text)
        }
        override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
            // Some keyboards send an unmodified Escape directly to the text
            // input instead of looking up the responder's key command.
            let other = presses.filter { press in
                guard let key = press.key, markedTextRange == nil else { return true }
                return !Self.isEscape(key.keyCode, modifiers: key.modifierFlags)
            }
            if other.count != presses.count { close?() }
            if !other.isEmpty { super.pressesBegan(other, with: event) }
        }
        // Some input methods consume key-down before the field sees it.
        override func pressesEnded(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
            if isFirstResponder, markedTextRange == nil, presses.contains(where: { press in
                guard let key = press.key else { return false }
                return Self.isEscape(key.keyCode, modifiers: key.modifierFlags)
            }) {
                close?()
                return
            }
            super.pressesEnded(presses, with: event)
        }
        override func accessibilityPerformEscape() -> Bool {
            guard let close else { return super.accessibilityPerformEscape() }
            close()
            return true
        }
        @objc func editingChanged() { changed?(text ?? "") }
        func textFieldShouldReturn(_ textField: UITextField) -> Bool { submit?(); return false }
    }
    func makeUIView(context: Context) -> Field {
        let view = Field()
        view.placeholder = "Find in note"; view.accessibilityLabel = "Find in note"
        view.accessibilityIdentifier = "editor.findField"
        view.borderStyle = .roundedRect; view.autocapitalizationType = .none
        view.font = .preferredFont(forTextStyle: .body); view.adjustsFontForContentSizeCategory = true
        view.autocorrectionType = .no; view.returnKeyType = .search; view.delegate = view
        view.spellCheckingType = .no
        view.smartDashesType = .no
        view.smartQuotesType = .no
        view.inlinePredictionType = .no
        view.addTarget(view, action: #selector(Field.editingChanged), for: .editingChanged)
        view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        return view
    }
    func updateUIView(_ view: Field, context: Context) {
        view.close = close; view.submit = submit; view.changed = { text = $0 }
        if view.text != text { view.text = text }
    }
}


private struct MarkdownSourceSheet: View {
    let note: LibraryNote
    let close: () -> Void
    @EnvironmentObject private var store: LibraryStore
    @EnvironmentObject private var privacy: MobilePrivacy
    @StateObject private var editor: MarkdownSourceEditor
    @State private var draft: LibrarySourceDraft
    @State private var persisted: LibrarySourceDraft?
    @State private var comparing = false
    @State private var discarding = false
    @State private var problem: String?

    init(note: LibraryNote, stored: LibrarySourceDraft?, close: @escaping () -> Void) {
        self.note = note
        self.close = close
        let initial = stored ?? LibrarySourceDraft(note:note)
        _draft = State(initialValue:initial)
        _editor = StateObject(wrappedValue:MarkdownSourceEditor(text:initial.body))
        _persisted = State(initialValue:stored)
    }

    private var allowed: Bool {
        privacy.allows(noteID:note.id,notebookID:note.notebookID) && note.shareID == draft.shareID
    }

    private var dirty: Bool { persisted != nil || problem != nil }

    @discardableResult private func journal() -> Bool {
        guard allowed else { return false }
        do {
            try store.recordSourceDraft(id:note.id,draft:draft,replacing:persisted)
            persisted = draft
            problem = nil
            return true
        } catch {
            problem = "Draft not saved. Copy your changes before closing. " + error.localizedDescription
            return false
        }
    }

    private func save(keepBoth: Bool) {
        guard allowed, (persisted == draft || journal()) else { return }
        do {
            try store.commitSourceDraft(id:note.id,draft:draft,keepBoth:keepBoth)
            close()
        } catch { problem = error.localizedDescription }
    }

    private func discard() {
        do {
            if let persisted { try store.recordSourceDraft(id:note.id,draft:nil,replacing:persisted) }
            close()
        } catch { problem = error.localizedDescription }
    }

    var body: some View {
        let changed = !draft.matches(note)
        let writable = !note.readOnly && note.deletedAt == 0 && !note.isConflict
        let editing = allowed && writable && !(comparing && changed)
        NavigationStack {
            VStack(spacing:8) {
                if allowed {
                    if changed {
                        Text("The note changed. Keep both to save your draft as a local recovery copy in Sync and recovery.")
                            .font(.callout).padding(.horizontal)
                        Picker("Compare revisions",selection:$comparing) {
                            Text("My draft").tag(false)
                            Text("Current note").tag(true)
                        }.pickerStyle(.segmented).padding(.horizontal)
                    }
                    if let problem { Text(problem).foregroundStyle(.red).font(.callout).padding(.horizontal) }
                    if (comparing && changed) || !writable {
                        ScrollView {
                            Text(verbatim:comparing && changed ? note.body : draft.body)
                                .textSelection(.enabled).frame(maxWidth:.infinity,alignment:.leading)
                                .font(.system(.body,design:.monospaced)).padding()
                        }
                    } else {
                        MarkdownSourceField(editor:editor)
                            .padding(.horizontal)
                            .onReceive(editor.$text) { value in
                                guard allowed, writable, value != draft.body else { return }
                                draft.body = value
                                journal()
                            }
                    }
                }
            }
            .navigationTitle("Markdown source")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement:.cancellationAction) {
                    Button("Cancel") { if dirty && writable { discarding = true } else { close() } }
                }
                if editing {
                    ToolbarItem(placement:.principal) {
                        HStack(spacing:0) {
                            Button { editor.undo() } label: {
                                Label("Undo",systemImage:"arrow.uturn.backward").frame(width:44,height:44)
                            }
                            .keyboardShortcut("z",modifiers:.command)
                            .disabled(!editor.canUndo)
                            .accessibilityIdentifier("markdown.undo")
                            Button { editor.redo() } label: {
                                Label("Redo",systemImage:"arrow.uturn.forward").frame(width:44,height:44)
                            }
                            .keyboardShortcut("z",modifiers:[.command,.shift])
                            .disabled(!editor.canRedo)
                            .accessibilityIdentifier("markdown.redo")
                        }
                        .labelStyle(.iconOnly)
                    }
                }
                ToolbarItem(placement:.confirmationAction) {
                    Button(changed ? "Keep both" : "Save") { save(keepBoth:changed) }
                        .disabled(!allowed || !dirty || !writable)
                }
            }
            .confirmationDialog("Keep this draft on this device?",isPresented:$discarding,titleVisibility:.visible) {
                Button("Keep draft") { if persisted == draft || journal() { close() } }
                Button("Discard changes",role:.destructive) { discard() }
                Button("Continue editing",role:.cancel) {}
            }
        }
        .interactiveDismissDisabled(dirty)
    }
}

// Keep one native editing session while comparing revisions. Reassigning text
// on every draft write would reset UIKit's selection, composition and history.
private struct MarkdownSourceField: UIViewRepresentable {
    let editor: MarkdownSourceEditor
    func makeUIView(context: Context) -> UITextView { editor.field }
    func updateUIView(_ view: UITextView, context: Context) {}
}

@MainActor
final class MarkdownSourceEditor: NSObject, ObservableObject, UITextViewDelegate {
    // Each draft owns its UITextView. Keep its native text undo manager:
    // UIKit registers typing on that manager, even if a subclass overrides
    // the responder's undoManager property to return a different instance.
    let field = UITextView()
    @Published private(set) var text: String
    @Published private(set) var canUndo = false
    @Published private(set) var canRedo = false

    init(text: String) {
        self.text = text
        super.init()
        field.font = UIFontMetrics(forTextStyle:.body).scaledFont(for:.monospacedSystemFont(ofSize:17,weight:.regular))
        field.adjustsFontForContentSizeCategory = true
        field.autocorrectionType = .no
        field.autocapitalizationType = .none
        field.smartQuotesType = .no
        field.smartDashesType = .no
        field.accessibilityLabel = "Markdown source"
        field.accessibilityIdentifier = "markdown.source"
        field.text = text
        field.delegate = self
        if let manager = field.undoManager {
            for name in [Notification.Name.NSUndoManagerDidUndoChange, .NSUndoManagerDidRedoChange] {
                NotificationCenter.default.addObserver(self, selector:#selector(didReplay(_:)), name:name, object:manager)
            }
            NotificationCenter.default.addObserver(self, selector:#selector(didGroup(_:)),
                                                   name:.NSUndoManagerDidCloseUndoGroup, object:manager)
        }
    }

    func undo() {
        guard field.markedTextRange == nil, canUndo else { return }
        field.undoManager?.undo()
    }

    func redo() {
        guard field.markedTextRange == nil, canRedo else { return }
        field.undoManager?.redo()
    }

    func textViewDidChange(_ textView: UITextView) {
        // A grouped undo can deliver multiple intermediate edits. Journal its
        // final value once, including changes triggered from a hardware keyboard.
        if let manager = field.undoManager, manager.isUndoing || manager.isRedoing { return }
        syncText()
    }

    @objc private func didReplay(_ notification: Notification) { syncText() }

    @objc private func didGroup(_ notification: Notification) {
        // UIKit can finish registering the edit after its delegate callback.
        Task { @MainActor [weak self] in self?.refreshButtons() }
    }

    private func syncText() {
        let value = field.text ?? ""
        if text != value { text = value }
        refreshButtons()
    }

    func textViewDidChangeSelection(_ textView: UITextView) {
        // UIKit can finish a marked-text session without changing the string.
        Task { @MainActor [weak self] in self?.refreshButtons() }
    }

    private func refreshButtons() {
        let ready = field.markedTextRange == nil
        let undo = ready && field.undoManager?.canUndo == true
        let redo = ready && field.undoManager?.canRedo == true
        if canUndo != undo { canUndo = undo }
        if canRedo != redo { canRedo = redo }
    }
}

private struct NoteActivityView: View {
    let id: String
    @EnvironmentObject private var store: LibraryStore
    @EnvironmentObject private var privacy: MobilePrivacy
    @EnvironmentObject private var sync: JoplinSync
    var body: some View {
        List {
            if let note=store.note(id:id), privacy.allows(noteID:id,notebookID:note.notebookID) {
                Section("Current status") {
                    if let issue=sync.pausedItems[id] { Text(issue) }
                    else if note.isConflict { Text("Local conflict copy") }
                    else if store.data.pending.values.contains(where: { $0.item.id == id }) { Text("Waiting to upload") }
                    else { Text(store.data.baseline[id] == nil ? "On this device" : "No pending changes") }
                }
                Section("Recent activity on this device") {
                    let events = store.data.activity[id] ?? []
                    if events.isEmpty { Text("Activity will appear after the next change.") }
                    ForEach(Array(events.enumerated()),id:\.offset) { _,event in
                        VStack(alignment:.leading) {
                            Text(event.action)
                            Text(Date(timeIntervalSince1970:Double(event.time)/1000).formatted(date:.abbreviated,time:.standard))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            } else { Text("Unlock the note to view activity.") }
        }.navigationTitle("Sync activity")
    }
}

private struct CompareNoteView: View {
    let id:String
    var revision: LibraryRevision? = nil
    @EnvironmentObject private var store: LibraryStore
    @EnvironmentObject private var privacy: MobilePrivacy
    @EnvironmentObject private var sync: JoplinSync
    @State private var selected = ""
    @State private var remote: JoplinSyncItem?
    @State private var loading = false
    @State private var issue: String?
    private func readServer(_ note:LibraryNote) async {
        loading=true; issue=nil; remote=nil
        defer { loading=false }
        do {
            let session=try sync.requireSession()
            guard let item=try await sync.remoteItem(id,session), !Task.isCancelled,
                  try sync.requireSession().account == session.account,
                  item.type == 1, item.id == id, !item.hiddenByEncryption,
                  (item.fields["share_id"] ?? "") == note.shareID, store.note(id:id) == note,
                  privacy.allows(noteID:id,notebookID:note.notebookID) else { throw LibraryError.unavailable }
            remote=item
        } catch { issue="Server version unavailable. Check access, connection and sync settings." }
    }
    var body: some View {
        List {
            if let note=store.note(id:id), privacy.allows(noteID:id,notebookID:note.notebookID) {
                let revisions=store.revisions(noteID:id)
                if revision == nil {
                    Picker("Compare against",selection:$selected) {
                        Text("Server").tag("")
                        ForEach(revisions) { item in
                            Text(Date(timeIntervalSince1970:Double(item.updatedAt)/1000).formatted(date:.abbreviated,time:.standard)).tag(item.id)
                        }
                    }
                }
                if let older = revision ?? revisions.first(where: { $0.id == selected }) {
                    differences("Saved version",older.title,older.body,note)
                } else if selected.isEmpty {
                    Button(loading ? "Checking…" : "Read server version") { Task { await readServer(note) } }
                        .disabled(loading || note.isConflict)
                    if note.isConflict { Text("Use Sync and recovery to compare conflict copies.") }
                    if let issue { Text(issue) }
                    if let remote, (remote.fields["share_id"] ?? "") == note.shareID {
                        differences("Server",remote.title,remote.body,note)
                    }
                }
            } else { Text("Unlock the note to compare versions.") }
        }.navigationTitle("Compare versions")
        .onDisappear { remote=nil }
    }
    @ViewBuilder private func differences(_ source:String,_ title:String,_ text:String,_ note:LibraryNote) -> some View {
        let a = [title] + text.replacingOccurrences(of:"><",with:">\n<").components(separatedBy:"\n")
        let b = [note.title] + note.body.replacingOccurrences(of:"><",with:">\n<").components(separatedBy:"\n")
        let diff=ConflictComparison(current:a,local:b)
        if diff.changes.isEmpty { Text("No text differences") }
        else {
            Section("Changed source lines · \(diff.changes.count)") {
                ForEach(Array(diff.changes.enumerated()),id:\.offset) { _,change in
                    VStack(alignment:.leading,spacing:6) {
                        if let n=change.current { Text("− \(source) · \(n+1)").font(.caption.bold()).foregroundStyle(.red); Text(a[n]) }
                        if let n=change.local { Text("+ Current · \(n+1)").font(.caption.bold()).foregroundStyle(.green); Text(b[n]) }
                    }.textSelection(.enabled)
                }
            }
        }
    }
}
