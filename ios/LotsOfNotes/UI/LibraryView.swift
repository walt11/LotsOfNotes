import SwiftUI
import Network

enum MobileLibraryPage: Hashable {
    case collection(LibraryScope), note(String)
}

enum MobileLibrarySheet: Identifiable {
    case organizeSidebar, manageTags
    case widgets, invitations, blockers(String)
    case newSearch(String,String,String?), renameSearch(LibrarySearch)
    case settings, recovery, portableImport, portableNote(String), newSpace, newBook(String?), renameBook(String), cover(String), share(String)
    case chooseSpace(String), moveBook(String), moveNote(String), memberships(String), tags(String), useTemplate(String)
    case files, scan, drawing, camera, photos, makeTemplate, export(LibraryScope)
    case markdownFiles(String?, String)
    case arrange(String), merge(LibraryScope)
    var id: String { String(describing: self) }
}

enum MobileTrashRequest: Identifiable {
    case note(String), book(String)
    var id: String { String(describing: self) }
}

/// A transient search and row IDs. No note titles or excerpts are retained.
struct LibraryReturnPoint {
    let filter: LibraryScope
    let query: String
    let selected: String?
    let anchor: String?
    let neighbor: String?
}

struct LibraryView: View {
    @EnvironmentObject var store: LibraryStore
    @EnvironmentObject var privacy: MobilePrivacy
    @EnvironmentObject var sync: JoplinSync
    @EnvironmentObject var routes: MobileRouteInbox
    @Environment(\.horizontalSizeClass) var horizontalSizeClass
    @Environment(\.scenePhase) var scenePhase
    @Environment(\.dynamicTypeSize) var typeSize
    @StateObject var covers = MobileBookCovers()
    @AppStorage("library.mobile.space") var space = "personal"
    @AppStorage("notebookTree") var notebookTree = NotebookTreeStyle.classic
    @AppStorage("workspaceTheme") var workspaceTheme = WorkspaceTheme.classic
    @AppStorage("appAccent") var accent = "Ocean"
    var libraryAccent: Color { mobileAccent(accent) }
    @State var scope = LibraryScope.all
    @State var selectedID: String?
    @State var path: [MobileLibraryPage] = [.collection(.all)]
    // The automatic choice hides the note list on an upright iPad. An empty library then has nothing to tap.
    @State var visibility = NavigationSplitViewVisibility.doubleColumn
    @State var query = ""
    @State var originalSearch: LibraryReturnPoint?
    @State private var beforeSearch: LibraryReturnPoint?
    @State private var parentPages: [LibraryReturnPoint] = []
    @State var scrollTarget: String?
    @State var taskReturn: (id:String, neighbor:String?)?
    @State var visibleRows = LibraryVisibleRows()
    @State var recentDestinations: [String] = []
    @State var isSearching = false
    @AppStorage("library.mobile.expandedBooks") var bookExpansion = NotebookExpansion()
    @State var collapsedSubnotebooks = Set<String>()
    @AppStorage("library.mobile.showBooks") var showBooks = true
    @State var showTags = false
    @State var showQuick = true
    @State var sheet: MobileLibrarySheet?
    @State var trashRequest: MobileTrashRequest?
    @State var reviewDeletionAfterDismiss: String?
    @State var pendingPurge: TrashSelection?
    @State private var incoming: IncomingAction?
    private struct FilingChange {
        let token = UUID()
        let space, noteID, original, current: String
        let revision, deleted: Int64
    }
    @State private var filingChange: FilingChange?
    @State var problem: String?
    @State var pendingFiles: [CaptureAttachment] = []
    @State var pendingImportTitle: String?
    @State var pendingDestination: CaptureDestination?
    @State var confirmCapture = false
    @State private var pendingQuickNote: CaptureDestination?
    @State private var quickChecklist = false
    @AppStorage("capture.quickBook") var quickBook = ""
    @AppStorage("wifiOnlyAttachments") var wifiOnlyAttachments = false
    @State private var pinRevision = 0
    @State var offlineProgress: [String: OfflineProgress] = [:]
    @State private var reading = true

    struct OfflineProgress {
        let total: Int, ready: Int
        let running: Bool
        var complete: Bool { ready == total }
        var label: String {
            if total == 0 { return "No files to download" }
            if complete { return "\(ready) of \(total) files available offline" }
            return "\(ready) of \(total) files offline" + (running ? " · Downloading" : " · Retry")
        }
    }
    func refreshPins() { pinRevision &+= 1 }

    // Listen while this library is on screen. Cancelling the view's task stops the monitor.
    @MainActor private func retryAfterReconnect() async {
        let updates = AsyncStream<Void> { continuation in
            let monitor = NWPathMonitor()
            monitor.pathUpdateHandler = { path in
                if path.status == .satisfied { continuation.yield(()) }
            }
            continuation.onTermination = { _ in monitor.cancel() }
            monitor.start(queue: DispatchQueue(label:"net.lotsofnotes.pinRetry"))
        }
        for await _ in updates where !Task.isCancelled { refreshPins() }
    }

    @MainActor private func downloadPinned() async {
        guard scenePhase == .active, !privacy.appLocked else { return }
        let pins = store.data.settings.offlineBooks ?? []
        offlineProgress = offlineProgress.filter { pins.contains($0.key) && store.readablePin($0.key) }
        var attempted = Set<String>()
        for id in pins.sorted() where store.readablePin(id) {
            guard !Task.isCancelled else { return }
            let files = store.offlineResourceIDs(notebookID:id)
            let missing = files.filter { store.syncResourceURL(id:$0) == nil }
            var ready = files.count - missing.count
            offlineProgress[id] = .init(total:files.count, ready:ready, running:!missing.isEmpty)
            for key in missing.sorted() where attempted.insert(key).inserted {
                guard !Task.isCancelled, scenePhase == .active, !privacy.appLocked,
                      store.data.settings.offlineBooks?.contains(id) == true,
                      store.readablePin(id) else { return }
                guard store.canFetchResource(id:key), sync.isConnected else { continue }
                do {
                    _ = try await sync.fetchAttachment(id:key)
                    guard !Task.isCancelled, !privacy.appLocked else { return }
                    ready += 1
                    offlineProgress[id] = .init(total:files.count, ready:ready, running:true)
                } catch is CancellationError { return }
                catch { continue }
            }
            guard !Task.isCancelled else { return }
            offlineProgress[id] = .init(total:files.count,ready:files.filter { store.syncResourceURL(id:$0) != nil }.count,running:false)
        }
    }

    var compact: Bool { horizontalSizeClass == .compact }
    var catalog: LibraryCatalog { LibraryCatalog(store: store, space: space, appLocked: privacy.appLocked) }
    var spaceTitle: String { store.spaces.first { $0.id == space }?.title ?? "Personal" }
    private func workspace(_ library:LibraryCatalog) -> some View {
        Group {
            if compact {
                NavigationStack(path: $path) {
                    sidebar(library)
                        .navigationDestination(for: MobileLibraryPage.self) { page in
                            switch page {
                            case .collection(let filter):
                                if filter.isShelf { gallery(filter, library) } else { noteList(filter, library) }
                            case .note(let id): editor(id, library)
                            }
                        }
                }
            } else if scope.isShelf {
                NavigationSplitView(columnVisibility: $visibility) {
                    sidebar(library).navigationSplitViewColumnWidth(min: 200, ideal: 232, max: 300)
                } detail: {
                    gallery(scope, library)
                }
            } else {
                NavigationSplitView(columnVisibility: $visibility) {
                    sidebar(library).navigationSplitViewColumnWidth(min: 200, ideal: 232, max: 300)
                } content: {
                    noteList(scope, library).navigationSplitViewColumnWidth(min: 235, ideal: 285, max: 400)
                } detail: {
                    let notes = library.notes(scope, query: query, preferences: store.preferences)
                    if let note = library.detail(selectedID, scope: scope, results: notes) {
                        editor(note.id, library)
                            .onChange(of:selectedID == nil ? note.id : nil,initial:true) { _, initial in
                                // Pin even when one collection replaces another in the same detail view.
                                if let initial, selectedID == nil, store.canRead(noteID:initial) { selectedID = initial }
                            }
                            .safeAreaInset(edge:.top, spacing:0) {
                                if !notes.contains(where:{ $0.id == note.id }) {
                                    outsideResults(note, library)
                                }
                            }
                    } else if selectedID != nil {
                        unavailableNote
                    } else {
                        ContentUnavailableView("No note selected", systemImage: "doc.text")
                    }
                }
                .navigationSplitViewStyle(.balanced)
            }
        }
        .environmentObject(covers)
        .safeAreaInset(edge:.top, spacing:0) { undoBar }
        .task(id:filingChange?.token) {
            guard let token = filingChange?.token else { return }
            do { try await Task.sleep(for:.seconds(12)) } catch { return }
            if filingChange?.token == token { filingChange = nil }
        }
        .onChange(of:space) { _,_ in filingChange = nil }
        .onChange(of:store.coverValues, initial:true) { _, values in covers.update(values) }
        .onChange(of:store.notebooks.map(\.id), initial:true) { _,_ in
            run { try covers.migrate(store) }
        }
        .task { await retryAfterReconnect() }
        .task(id:pinRevision) {
            // Coalesce rapid local edits and sync batches before rescanning attachment references.
            do { try await Task.sleep(for:.milliseconds(350)) } catch { return }
            await downloadPinned()
        }
        .onChange(of:sync.isSyncing) { _, busy in if !busy { refreshPins() } }
        .onChange(of:store.isUnlocked) { _, unlocked in
            refreshPins()
            if !unlocked {
                filingChange = nil
                resetSearch(); parentPages.removeAll(); recentDestinations.removeAll()
                reviewDeletionAfterDismiss = nil; pendingPurge = nil; trashRequest = nil
                sheet = nil
            }
        }
        .onChange(of:wifiOnlyAttachments) { _,_ in refreshPins() }
        .onChange(of:store.changeSequence) { _,_ in
            if !(store.data.settings.offlineBooks ?? []).isEmpty { refreshPins() }
        }
        .overlay(alignment: .top) {
            if let notice = routes.notice {
                Text(notice).font(.subheadline.weight(.medium))
                    .padding(.horizontal, 16).padding(.vertical, 10)
                    .background(.regularMaterial, in: Capsule())
                    .padding(.top, 6).allowsHitTesting(false)
            }
        }
    }

    private func dialogs(_ library:LibraryCatalog) -> some View {
        workspace(library)
        .sheet(item: $sheet, onDismiss: finishSheet) { item in sheetContent(item).environmentObject(covers) }
        .alert(quickChecklist ? "New checklist" : "New note",
               isPresented:Binding(get:{ pendingQuickNote != nil },set:{ if !$0 { pendingQuickNote = nil } }),
               presenting:pendingQuickNote) { target in
            Button("Create") { newNote(checklist:quickChecklist,quickDestination:target) }
            Button("Cancel",role:.cancel) {}
        } message: { target in Text("Save in " + target.title + "?") }
        .sheet(item:$incoming) { request in
            NavigationStack {
                List {
                    Text(request.title)
                    if request.action == "/new-note" {
                        Text(store.visibleNotebooks.first { $0.id == request.destination }?.title ?? "Unavailable")
                        Text(request.text)
                    }
                    Button("Create") { acceptIncoming(request) }
                }
                .navigationTitle(request.action == "/new-note" ? "Review incoming note" : "Create notebook?")
                .toolbar { Button("Cancel") { incoming = nil } }
            }
        }
        .alert("Save capture?", isPresented:$confirmCapture) {
            Button("Save to " + (pendingDestination?.title ?? "Inbox")) { finishImport() }
            Button("Cancel",role:.cancel) { discardCapture() }
        } message: {
            Text("\(pendingFiles.count) \(pendingFiles.count == 1 ? "file" : "files") in one private note.")
        }
        .alert("Empty Trash?", isPresented: Binding(get: { pendingPurge != nil }, set: { if !$0 { pendingPurge = nil } }), presenting: pendingPurge) { selection in
            Button("Delete Permanently", role: .destructive) {
                run {
                    guard selection.space == space else { throw LibraryError.trashChanged }
                    try store.emptyTrash(selection)
                    selectedID = nil
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { selection in
            let notes = selection.notes.count
            let books = selection.books.count
            Text("Permanently delete \(notes) \(notes == 1 ? "note" : "notes") and \(books) \(books == 1 ? "notebook" : "notebooks") from Trash in \(spaceTitle)? This cannot be undone. Deletions will sync to other devices and affect shared notebooks.")
        }
        .alert("Move to Trash?", isPresented: Binding(get: { trashRequest != nil }, set: { if !$0 { trashRequest = nil } }), presenting: trashRequest) { item in
            Button("Move to Trash", role: .destructive) {
                run {
                    switch item {
                    case .book(let id): try store.trashNotebook(id: id); choose(.all)
                    case .note(let id):
                        guard let original = store.note(id:id) else { throw LibraryError.unavailable }
                        try store.trashNote(id:id)
                        leaveNote(id)
                        offerUndo(original)
                    }
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { item in
            if case .book(let id) = item, let book = library.byID[id] {
                Text("“\(book.title)”, its notes, and its subnotebooks will move to Trash. You can restore them together.")
            } else {
                Text("You can restore this note from Trash.")
            }
        }
        .alert("LotsOfNotes", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
            if !pendingFiles.isEmpty { Button("Retry import") { finishImport() } }
            Button("Dismiss", role: .cancel) {
                discardCapture()
            }
        } message: { Text(problem ?? "") }
    }

    var body: some View {
        dialogs(catalog)
        .onChange(of: scenePhase == .background ? nil : routes.pending, initial: true) { _, url in
            if let url { Task { @MainActor in await handle(url) } }
        }
        .onChange(of: store.spaces.map(\.id)) { _, available in
            if !available.isEmpty && !available.contains(space) { chooseSpace("personal") }
        }
        .onChange(of: path) { _, pages in
            guard compact else { return }
            reading = pages.contains { if case .note = $0 { true } else { false } }
            guard let lastScope = pages.compactMap({ if case .collection(let value) = $0 { value } else { nil } }).last else {
                resetSearch(); parentPages.removeAll(); selectedID = nil; return
            }
            if !reading, let index = parentPages.lastIndex(where: { $0.filter == lastScope }) {
                let previous = parentPages[index]
                parentPages.removeSubrange(index...)
                resetSearch()
                query = previous.query
                isSearching = !query.isEmpty
                selectedID = previous.selected
                // The retained notebook list already knows its scroll position.
                // Scrolling to the first note here would hide its subnotebooks.
                if case .notebook = lastScope { scrollTarget = nil }
                else { scrollTarget = previous.anchor }
            } else if lastScope != scope {
                resetSearch(); selectedID = nil
            }
            scope = lastScope
            if !reading, scope == .tasks, let taskReturn {
                let rows = catalog.notes(.tasks,query:query,preferences:store.preferences)
                scrollTarget = rows.contains(where:{ $0.id == taskReturn.id }) ? taskReturn.id : taskReturn.neighbor
                self.taskReturn = nil
            }
        }
        .onChange(of: horizontalSizeClass) { _, value in
            let visible = catalog.notes(scope,query:query,preferences:store.preferences)
            if value == .compact {
                var next = parentPages.map { MobileLibraryPage.collection($0.filter) }
                next.append(.collection(scope))
                if reading, let id = catalog.detail(selectedID,scope:scope,results:visible)?.id {
                    next.append(.note(id))
                }
                path = next
            } else { reading = true }
        }
        .onChange(of: scenePhase) { _, phase in
            refreshPins()
            if phase == .background {
                filingChange = nil
                resetSearch(); parentPages.removeAll(); recentDestinations.removeAll()
                reviewDeletionAfterDismiss = nil
                sheet = nil; trashRequest = nil; pendingPurge = nil; problem = nil
                confirmCapture = false; pendingQuickNote = nil; discardCapture()
            }
        }
    }

    private func finishSheet() {
        defer { reviewDeletionAfterDismiss = nil }
        guard !privacy.appLocked, scenePhase != .background else { return }
        if let id = reviewDeletionAfterDismiss {
            guard let book = catalog.byID[id], book.deletedAt == 0, store.canRead(notebookID:id) else { return }
            if store.notebookTrashIssue(id:id) == nil { trashRequest = .book(id) }
            else { sheet = .blockers(id) }
        } else if !pendingFiles.isEmpty && pendingDestination != nil { confirmCapture = true }
    }

    private var unavailableNote: some View {
        ContentUnavailableView {
            Label("Note unavailable", systemImage: "lock.doc")
        } actions: {
            if store.hasProtectedItems && !store.isUnlocked { Button("Unlock protected items") { unlock() } }
        }
    }

    @ViewBuilder func editor(_ id: String, _ library: LibraryCatalog) -> some View {
        if let note = store.note(id: id), privacy.allows(noteID: id, notebookID: note.notebookID),
           (note.deletedAt > 0) == (scope == .trash) {
            NoteEditorView(noteID: id, moveNote: { sheet = .moveNote($0) }) { current in
                organizeNoteActions(current, library)
            }
            .id(id)
        } else { unavailableNote }
    }

    private func outsideResults(_ note: LibraryNote, _ library: LibraryCatalog) -> some View {
        HStack {
            Text("Outside these results").foregroundStyle(.secondary)
            Spacer()
            if scope == .trash || scope == .templates {
                Button("Clear search") { clearSearch() }
            } else {
                Button("Show in notebook") {
                    guard let book = library.byID[note.notebookID], store.canRead(noteID:note.id) else { return }
                    space = book.spaceID ?? "personal"
                    show(note, scope:.notebook(book.id))
                    scrollTarget = note.id
                }
            }
        }.font(.footnote).padding(.horizontal).frame(minHeight:44).background(.bar)
    }

    private func resetSearch() {
        originalSearch = nil; beforeSearch = nil; query = ""; isSearching = false
        scrollTarget = nil; taskReturn = nil; visibleRows.ids.removeAll()
    }

    func choose(_ filter: LibraryScope) {
        parentPages.removeAll()
        scope = filter; resetSearch(); selectedID = nil
        reading = !compact
        if compact { path = [.collection(filter)] }
    }

    private func returnPoint() -> LibraryReturnPoint {
        let rows = catalog.notes(scope, query:query, preferences:store.preferences)
        let first = rows.firstIndex { visibleRows.ids.contains($0.id) }
        var neighbor: String?
        var anchor = selectedID
        if let index = first {
            anchor = rows[index].id
            if rows.indices.contains(index+1) { neighbor = rows[index+1].id }
            else if index > 0 { neighbor = rows[index-1].id }
        }
        return LibraryReturnPoint(filter:scope,query:query,selected:selectedID,anchor:anchor,neighbor:neighbor)
    }

    func pushCollection(_ target: LibraryScope) {
        guard compact, let page = path.last, case .collection(let current) = page,
              current != target else { choose(target); return }
        guard !path.contains(.collection(target)) else { return }
        parentPages.append(returnPoint())
        scope = target; resetSearch(); selectedID = nil
        path.append(.collection(target))
    }

    func openSavedSearch(_ item: LibrarySearch, fromQuickAccess: Bool = false) {
        guard let target = catalog.savedScope(item.scope) else {
            problem = "This search’s notebook or tag is unavailable. Check access or sync and try again."
            return
        }
        if fromQuickAccess && scope != target { pushCollection(target) }
        else if scope != target || !fromQuickAccess { choose(target) }
        setSearch(item.query); isSearching = true
    }

    func setSearch(_ text: String) {
        if text.isEmpty {
            originalSearch = nil
            if let previous = beforeSearch, previous.filter == scope {
                let rows = catalog.notes(scope,query:"",preferences:store.preferences)
                if let selected = previous.selected, rows.contains(where:{ $0.id == selected }) { selectedID = selected }
                scrollTarget = [previous.anchor,previous.neighbor,previous.selected].compactMap { $0 }
                    .first { id in rows.contains(where:{ $0.id == id }) }
            }
            beforeSearch = nil
        } else if query.isEmpty {
            beforeSearch = returnPoint()
        }
        query = text
    }

    func widenSearch() {
        let previous = returnPoint()
        if compact && !path.contains(.collection(.all)) { pushCollection(.all) }
        else { choose(.all) }
        originalSearch = previous
        setSearch(previous.query)
        isSearching = true
    }

    func restoreSearchScope() {
        guard let previous = originalSearch else { return }
        let text = query
        if compact && path.dropLast().last == .collection(previous.filter) {
            if let index = parentPages.indices.last {
                parentPages[index] = LibraryReturnPoint(filter:previous.filter,query:text,selected:previous.selected,
                                                        anchor:previous.anchor,neighbor:previous.neighbor)
            }
            path.removeLast()
        } else {
            choose(previous.filter)
            setSearch(text)
            isSearching = true
            scrollTarget = previous.anchor
        }
    }
    func clearSearch() { setSearch(""); isSearching = false }

    func searchText(for filter:LibraryScope) -> Binding<String> {
        Binding(get:{ filter == scope ? query : parentPages.last(where: { $0.filter == filter })?.query ?? "" }, set:{ value in
            guard scope == filter else { return }
            if compact, case .note = path.last { return }
            setSearch(value)
        })
    }

    func chooseSpace(_ id: String) { space = id; choose(.all) }
    func show(_ note: LibraryNote, scope target: LibraryScope? = nil) {
        guard privacy.allows(noteID: note.id, notebookID: note.notebookID) else { return }
        if let target { choose(target) }
        reading = true; selectedID = note.id
        if compact {
            if case .note = path.last { path.removeLast() }
            if path.isEmpty { path.append(.collection(scope)) }
            path.append(.note(note.id))
        }
    }
    func offerUndo(_ previous:LibraryNote) {
        filingChange = nil
        guard previous.shareID.isEmpty, !previous.isConflict, !previous.locked,
              let note = store.note(id:previous.id), note.shareID.isEmpty,
              note.deletedAt > 0 || note.notebookID != previous.notebookID,
              catalog.byID[previous.notebookID] != nil, catalog.byID[note.notebookID] != nil else { return }
        filingChange = FilingChange(space:space,noteID:note.id,original:previous.notebookID,
                                    current:note.notebookID,revision:note.updatedAt,deleted:note.deletedAt)
    }

    @ViewBuilder private var undoBar: some View {
        if let change = filingChange, change.space == space, !privacy.appLocked {
            HStack(spacing:16) {
                Text(change.deleted > 0 ? "Moved to Trash" : "Moved to " + (catalog.byID[change.current]?.title ?? "notebook"))
                    .font(.subheadline).lineLimit(2).truncationMode(.middle)
                Button("Undo") {
                    filingChange = nil
                    run {
                        guard change.space == space, !privacy.appLocked,
                              let now = store.note(id:change.noteID), now.shareID.isEmpty,
                              !now.locked, !now.isConflict, now.notebookID == change.current,
                              now.deletedAt == change.deleted, now.updatedAt == change.revision,
                              catalog.byID[change.original] != nil else { throw LibraryError.stale }
                        if change.deleted > 0 { try store.restoreNote(id:now.id) }
                        else { try store.moveNote(id:now.id,to:change.original) }
                        if let restored = store.note(id:now.id) {
                            if change.deleted > 0 { scrollTarget = restored.id; selectedID = restored.id }
                            else { show(restored,scope:.notebook(change.original)) }
                        }
                    }
                }.keyboardShortcut("z",modifiers:[.command,.option]).frame(minHeight:44)
                Button { filingChange = nil } label: {
                    Image(systemName:"xmark").frame(width:44,height:44)
                }.accessibilityLabel("Dismiss undo")
            }.padding(.leading,16).background(.regularMaterial,in:RoundedRectangle(cornerRadius:16))
                .shadow(color:.black.opacity(0.12),radius:6).padding(.bottom,8)
        }
    }

    func leaveNote(_ id: String) {
        if selectedID == id { selectedID = nil; reading = !compact }
        if compact, path.last == .note(id) { path.removeLast() }
    }
    func run(_ operation: () throws -> Void) {
        do { try operation() } catch { problem = error.localizedDescription }
    }
    func unlock() {
        Task { if !(await privacy.unlock()), !privacy.message.isEmpty { problem = privacy.message } }
    }
    @MainActor func synchronize() async {
        guard !privacy.appLocked, scenePhase != .background else { return }
        guard sync.isConnected else { sheet = .settings; return }
        do {
            try await sync.sync()
            guard !privacy.appLocked, scenePhase != .background else { return }
            let waiting = store.waitingCount, issues = store.syncIssues
            if !sync.pausedItems.isEmpty || sync.compatibilityNotice != nil { routes.announce(sync.status) }
            else { routes.announce(waiting + issues == 0 ? "Synced" : "\(waiting) pending · \(issues) conflicts") }
        } catch is CancellationError {
            return
        } catch {
            guard !privacy.appLocked, scenePhase != .background else { return }
            if sync.lastError != nil { sheet = .recovery }
            else { problem = error.localizedDescription }
        }
    }
    func activeNotebook(_ library: LibraryCatalog) -> LibraryNotebook? {
        if case .notebook(let id) = scope, let book = library.books.first(where: { $0.id == id && !$0.readOnly }) { return book }
        return library.books.first { !$0.readOnly && !$0.locked && $0.parentID == nil && $0.shareID.isEmpty && $0.title == "Inbox" }
    }
    func newNote(checklist: Bool = false, quickDestination: CaptureDestination? = nil) {
        guard !privacy.appLocked else { return }
        let quick = quickDestination != nil
        run {
            let book: LibraryNotebook
            if !quick, case .notebook(let id) = scope, catalog.books.first(where: {$0.id == id})?.readOnly == true { throw LibraryError.readOnly }
            let destinationBook: LibraryNotebook?
            if let choice = quickDestination {
                let id = try store.destinationForCapture(choice)
                guard let chosen = store.visibleNotebooks.first(where:{ $0.id == id }) else { throw LibraryError.destination }
                destinationBook = chosen
                space = choice.spaceID
            } else { destinationBook = activeNotebook(catalog) }
            if let existing = destinationBook { book = existing }
            else { book = try store.createNotebook(title: "Inbox", parentID: nil, spaceID: space == "personal" ? nil : space) }
            let body = checklist ? #"<ul class="joplin-checklist"><li><input type="checkbox"> </li></ul>"# : ""
            let created = try store.createNote(notebookID: book.id, title: "", body: body)
            if !quick, case .tag(let id) = scope, let title = catalog.tagNames[id] {
                try store.setTags(noteID: created.id, titles: [title])
                show(created, scope: .tag(id))
            } else {
                let destination: LibraryScope = scope == .all ? .all : (scope == .tasks && checklist ? .tasks : .notebook(book.id))
                show(created, scope: destination)
            }
        }
    }
    private func captureChoice(quick:Bool) throws -> CaptureDestination {
        if quick, !quickBook.isEmpty {
            guard let target = store.captureBooks().first(where:{ $0.id == quickBook }) else { throw LibraryError.destination }
            return try store.captureDestination(in:target.spaceID ?? "personal",preferred:target.id)
        }
        if !quick, case .notebook(let id) = scope,
           store.captureBooks(in:space).contains(where:{ $0.id == id }) {
            return try store.captureDestination(in:space, preferred:id)
        }
        return try store.captureDestination(in:space, preferred:LotsOfNotesApp.preferences.string(forKey:"capture.space." + space))
    }
    func beginCapture(_ picker: MobileLibrarySheet, quick: Bool = false) {
        run {
            discardCapture()
            pendingDestination = try captureChoice(quick:quick)
            sheet = picker
        }
    }
    func discardCapture() {
        for file in pendingFiles { file.discardStaging() }
        pendingFiles.removeAll()
        pendingImportTitle = nil
        pendingDestination = nil
    }
    func capture(_ result: Result<[CaptureAttachment], Error>, title: String? = nil) {
        let alreadyDismissed = sheet == nil
        sheet = nil
        switch result {
        case .success(let files):
            guard !files.isEmpty else { return }
            guard !privacy.appLocked, scenePhase != .background else {
                for file in files { file.discardStaging() }
                return
            }
            pendingFiles = files; pendingImportTitle = title; confirmCapture = alreadyDismissed
        case .failure(let error):
            if (error as NSError).code != NSUserCancelledError { problem = error.localizedDescription }
        }
    }
    func importMarkdown(_ result: Result<[CaptureAttachment],Error>, into notebookID: String?, share: String) {
        sheet = nil
        let originalSpace = space
        Task { @MainActor in
            do {
                let files = try result.get()
                defer { files.forEach { $0.discardStaging() } }
                guard !files.isEmpty, !privacy.appLocked else { return }
                let urls = files.map(\.url)
                let documents = try await Task.detached(priority:.userInitiated) {
                    try MarkdownDocument.read(urls)
                }.value
                guard !privacy.appLocked, scenePhase != .background, space == originalSpace else { return }
                let target: String
                if let notebookID { target = notebookID }
                else if let inbox = catalog.books.first(where: {
                    !$0.readOnly && !$0.locked && $0.parentID == nil && $0.shareID.isEmpty && $0.title == "Inbox"
                }) { target = inbox.id }
                else { target = try store.createNotebook(title:"Inbox",spaceID:space == "personal" ? nil : space).id }
                let notes = try store.importMarkdown(documents,notebookID:target,expectedShare:share)
                if notes.count == 1, let note = notes.first { show(note,scope:.notebook(target)) }
                else { choose(.notebook(target)) }
            } catch { if !privacy.appLocked { problem = error.localizedDescription } }
        }
    }
    func finishImport() {
        guard !pendingFiles.isEmpty, !privacy.appLocked else { return }
        run {
            guard let destination = pendingDestination else { throw LibraryError.destination }
            let target = try store.destinationForCapture(destination)
            let new = try store.importFilesAsNote(pendingFiles, title:pendingImportTitle, notebookID:target)
            discardCapture()
            if let book = store.visibleNotebooks.first(where: { $0.id == new.notebookID }) { space = book.spaceID ?? "personal" }
            show(new, scope: .notebook(new.notebookID))
        }
    }

    private func promptNewCapture(checklist:Bool) {
        run {
            quickChecklist = checklist
            pendingQuickNote = try captureChoice(quick:true)
        }
    }
    private func acceptIncoming(_ request: IncomingAction) {
        incoming = nil
        guard !privacy.appLocked else { return }
        do {
            if request.action == "/new-notebook" {
                let book = try store.createNotebook(title:request.title,spaceID:space)
                choose(.notebook(book.id))
            } else {
                guard let book = store.visibleNotebooks.first(where:{ $0.id == request.destination }),
                      !book.locked, !book.readOnly, book.shareID.isEmpty, book.deletedAt == 0 else { throw LibraryError.unavailable }
                let escaped = request.text.replacingOccurrences(of:"&",with:"&amp;").replacingOccurrences(of:"<",with:"&lt;")
                    .replacingOccurrences(of:">",with:"&gt;").replacingOccurrences(of:"\n",with:"<br>")
                show(try store.createNote(notebookID:book.id,title:request.title,body:"<p>"+escaped+"</p>"))
            }
        } catch { problem = error.localizedDescription }
    }

    func handle(_ url: URL) async {
        guard !privacy.appLocked, routes.pending == url else { return }
        if let action = IncomingAction(url) {
            switch action.action {
            case "/tag":
                if let tag = LibraryCatalog(store:store,space:space).tags.first(where:{ $0.title == action.title }) { choose(.tag(tag.id)) }
            case "/filter":
                if let saved = store.searches.first(where:{ $0.id == action.destination && $0.spaceId == space }) { openSavedSearch(saved) }
            default: incoming = action
            }
        } else if let route = CaptureRoute(url: url) {
            switch route {
            case .newNote: promptNewCapture(checklist:false)
            case .checklist: promptNewCapture(checklist:true)
            case .scan: beginCapture(.scan,quick:true)
            case .drawing: beginCapture(.drawing,quick:true)
            case .camera: beginCapture(.camera,quick:true)
            case .photos: beginCapture(.photos,quick:true)
            case .widgetSetup: sheet = .widgets
            case .quickAccess: choose(.quick)
            case .allNotes: choose(.all)
            case .search: choose(.all); isSearching = true
            }
        } else if url.host == "new" { promptNewCapture(checklist:false) }
        else if let link = LibraryAppLink(url: url) {
            await open(link, request: url)
        }
        routes.consume(url)
    }

    @MainActor private func open(_ link: LibraryAppLink, request: URL) async {
        if link.requiresUnlock(in: store) {
            guard await privacy.unlock() else { return }
        }
        guard routes.pending == request, !privacy.appLocked, scenePhase != .background else { return }
        guard let target = link.destination(in: store) else {
            problem = "This " + link.kind.rawValue + " is unavailable. Check access or pull down to sync and try again."
            return
        }
        sheet = nil
        trashRequest = nil
        problem = nil
        if space != target.space {
            space = target.space
        }
        if let note = target.note {
            show(note, scope: target.scope)
        } else {
            if !compact { visibility = .all }
            choose(target.scope)
        }
    }
}
