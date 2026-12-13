import SwiftUI
import Network

enum MobileLibraryPage: Hashable {
    case collection(LibraryScope), note(String)
}

enum MobileLibrarySheet: Identifiable {
    case widgets, invitations, blockers(String)
    case newSearch(String,String,String?), renameSearch(LibrarySearch)
    case settings, recovery, portableImport, portableNote(String), newSpace, newBook(String?), renameBook(String), cover(String), share(String)
    case chooseSpace(String), moveBook(String), moveNote(String), memberships(String), tags(String), useTemplate(String)
    case files, scan, drawing, camera, photos, makeTemplate, export(LibraryScope)
    case markdownFiles(String?, String)
    case arrange(String), merge(LibraryScope)
    case moveNotes([String]), tagNotes([String])
    var id: String { String(describing: self) }
}

enum MobileTrashRequest {
    case book(String)
    case notes([String], secondary: String?)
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
    @AppStorage("appAccent") var accent = "Ocean"
    var libraryAccent: Color { mobileAccent(accent) }
    var themedSecondary: Color { MobileTheme.named(accent)?.color(.dim) ?? .secondary }
    @State var scope = LibraryScope.all
    @State var selectedID: String?
    @State var path: [MobileLibraryPage] = [.collection(.all)]
    @State var visibility = NavigationSplitViewVisibility.automatic
    @State var query = ""
    @State private var beforeSearch: LibraryReturnPoint?
    @State private var parentPage: LibraryReturnPoint?
    @State var scrollTarget: String?
    @State var notebookRevealID: String?
    @State private var revealedNote: (id: String, notebookID: String)?
    @State var taskReturn: (id:String, neighbor:String?)?
    @State var visibleRows = LibraryVisibleRows()
    @State var recentDestinations: [String] = []
    @State var isSearching = false
    /// Notes picked in the list. Nil when the list is not selecting.
    @State var picked: Set<String>?
    /// A new note's initial focus request, consumed when its editor first appears.
    @State var startsTyping: (id: String, focus: NewNoteFocus)?
    /// The sidebar stays as it was left, in every space and between launches.
    @AppStorage("library.mobile.closedBooks") private var closedBooks = ""
    var collapsedBooks: Set<String> {
        get { Set(closedBooks.split(separator: ",").map(String.init)) }
        nonmutating set { closedBooks = newValue.sorted().joined(separator: ",") }
    }
    @AppStorage("library.mobile.showBooks") var showBooks = true
    @AppStorage("library.mobile.showNotebookCounts") var showNotebookCounts = true
    @AppStorage("library.mobile.manualNotebookSpaces") private var manualNotebookSpaces = ""
    @State var notebookFilter = ""
    /// The filter field stays out of the sidebar until it is asked for.
    @State var filteringNotebooks = false
    @FocusState var notebookFilterFocused: Bool
    @State var notebookSidebarWidth: CGFloat = 200
    @State var arrangingNotebooks = false
    // Only the ordering preference is local. Switching back to A–Z leaves the
    // saved sibling order available for another device or a later switch.
    var manualNotebookOrder: Bool {
        get { manualNotebookSpaces.split(separator: ",").contains(Substring(space)) }
        nonmutating set {
            var spaces = Set(manualNotebookSpaces.split(separator: ",").map(String.init))
            if newValue { spaces.insert(space) } else { spaces.remove(space) }
            manualNotebookSpaces = spaces.sorted().joined(separator: ",")
        }
    }
    @AppStorage("library.mobile.showTags") var showTags = false
    @AppStorage("library.mobile.showQuick") var showQuick = true
    @State var sheet: MobileLibrarySheet?
    @State var trashRequest: MobileTrashRequest?
    @State var reviewDeletionAfterDismiss: String?
    @State var pendingPurge: TrashSelection?
    @State var problem: String?
    @State var pendingFiles: [CaptureAttachment] = []
    @State var pendingImportTitle: String?
    @State var pendingDestination: CaptureDestination?
    @State var confirmCapture = false
    @AppStorage("capture.quickBook") var quickBook = ""
    @AppStorage("wifiOnlyAttachments") var wifiOnlyAttachments = false
    @State private var pinRevision = 0
    @State var offlineProgress: [String: OfflineProgress] = [:]
    @State private var reading = true
    // Where the user was, by ID. Never a title or a tag's name.
    @AppStorage("library.mobile.place") private var savedPlace = ""
    @State private var returned = false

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
        for await _ in updates where !Task.isCancelled {
            refreshPins()
            // Send edits made offline now, not at the next periodic sync.
            sync.syncWaiting()
        }
    }

    @MainActor private func downloadPinned() async {
        guard scenePhase == .active, !privacy.appLocked else { return }
        let pins = store.data.settings.offlineBooks ?? []
        offlineProgress = offlineProgress.filter { pins.contains($0.key) && store.canRead(notebookID:$0.key) }
        var attempted = Set<String>()
        for id in pins.sorted() where store.canRead(notebookID:id) {
            guard !Task.isCancelled else { return }
            let files = store.offlineResourceIDs(notebookID:id)
            let missing = files.filter { store.syncResourceURL(id:$0) == nil }
            var ready = files.count - missing.count
            offlineProgress[id] = .init(total:files.count, ready:ready, running:!missing.isEmpty)
            for key in missing.sorted() where attempted.insert(key).inserted {
                guard !Task.isCancelled, scenePhase == .active, !privacy.appLocked,
                      store.data.settings.offlineBooks?.contains(id) == true,
                      store.canRead(notebookID:id) else { return }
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
            offlineProgress[id] = .init(total:files.count,ready:ready,running:false)
        }
    }

    var compact: Bool { horizontalSizeClass == .compact }
    var catalog: LibraryCatalog { LibraryCatalog(store: store, space: space, appLocked: privacy.appLocked) }
    var spaceTitle: String { store.spaces.first { $0.id == space }?.title ?? "Personal" }
    var body: some View {
        let library = catalog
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
                    noteList(scope, library)
                        .navigationSplitViewColumnWidth(min: 235, ideal: accent == "Rose" ? 364 : 285, max: 400)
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
                        unavailableNote.themedEmptyPage()
                    } else {
                        ContentUnavailableView("No note selected", systemImage: "doc.text").themedEmptyPage()
                            .onGeometryChange(for: Bool.self) { $0.size.height > $0.size.width } action: { tall in
                                // Upright, the list starts hidden and would leave an empty screen.
                                if tall && visibility == .automatic { visibility = .doubleColumn }
                            }
                    }
                }
                .navigationSplitViewStyle(.balanced)
            }
        }
        .environmentObject(covers)
        .onAppear(perform: returnToPlace)
        .onChange(of: place) { _, place in if returned { savedPlace = place } }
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
                resetSearch(); parentPage = nil; recentDestinations.removeAll()
                resetNotebookLocation()
                reviewDeletionAfterDismiss = nil; pendingPurge = nil; trashRequest = nil
                sheet = nil; picked = nil; routes.dismissNotice()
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
        .overlay(alignment: .bottom) {
            if let undo = routes.undo {
                HStack(spacing: 4) {
                    Text(undo.label).font(.subheadline.weight(.medium))
                    Button { routes.undoTrash(undo.id) } label: {
                        Text("Undo").font(.subheadline.weight(.semibold)).padding(.horizontal, 12)
                            .fixedSize().frame(minHeight: 44).contentShape(Rectangle())
                    }.accessibilityIdentifier("library.undo")
                }
                .padding(.leading, 18).padding(.trailing, 6)
                .background(.regularMaterial, in: Capsule())
                .shadow(color: .black.opacity(0.14), radius: 8, y: 2)
                .padding(.horizontal, 12).padding(.bottom, 58)
            }
        }
        .disabled(store.batchActivity != nil)
        .overlay {
            if let activity = store.batchActivity {
                ProgressView(activity)
                    .padding(20).background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
                    .accessibilityAddTraits(.isModal)
            }
        }
        .sheet(item: $sheet, onDismiss: finishSheet) { item in sheetContent(item).environmentObject(covers) }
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
                    routes.restored(Array(selection.notes.keys))
                    leaveAffectedNote(in: selection.notes.keys)
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { selection in
            let notes = selection.notes.count
            let books = selection.books.count
            Text("Permanently delete \(notes) \(notes == 1 ? "note" : "notes") and \(books) \(books == 1 ? "notebook" : "notebooks") from Trash in \(spaceTitle)? This cannot be undone. Deletions will sync to other devices and affect shared notebooks.")
        }
        .alert("Move to Trash?", isPresented: Binding(get: { trashRequest != nil }, set: { if !$0 { trashRequest = nil } }), presenting: trashRequest) { item in
            if case .notes(let ids, let bookID?) = item, let id = ids.first {
                Button("Remove from This Notebook") {
                    run {
                        guard scope == .notebook(bookID), store.note(id:id)?.notebookIDs.contains(bookID) == true
                        else { throw LibraryError.unavailable }
                        try store.setMembership(noteID:id, notebookID:bookID, included:false)
                        picked = nil
                        leaveNote(id)
                        routes.announce("Removed from this notebook")
                    }
                }
            }
            Button("Move to Trash", role: .destructive) {
                switch item {
                case .book(let id): run { try store.trashNotebook(id: id); leaveTrashedNotebook() }
                case .notes(let ids, _): moveToTrash(ids)
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: { item in
            if case .book(let id) = item, let book = library.byID[id] {
                Text("“\(book.title)”, its notes, and its subnotebooks will move to Trash. You can restore them together.")
            } else if case .notes(let ids, _) = item {
                Text(ids.count == 1
                     ? "Moving this note to Trash removes it from every notebook. You can restore it from Trash in any of its spaces."
                     : "Moving these \(ids.count) notes to Trash removes them from every notebook. Restore each note from Trash in any of its spaces.")
            }
        }
        .alert("Lots of Notes", isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
            if !pendingFiles.isEmpty { Button("Retry import") { finishImport() } }
            Button("Dismiss", role: .cancel) {
                discardCapture()
            }
        } message: { Text(problem ?? "") }
        .onChange(of: scenePhase == .background ? nil : routes.pending, initial: true) { _, url in
            if let url { Task { @MainActor in await handle(url) } }
        }
        .onChange(of: store.spaces.map(\.id)) { _, available in
            if !available.isEmpty && !available.contains(space) { chooseSpace("personal") }
        }
        .onChange(of: space) { _, _ in
            closeNotebookFilter()
            if let id = notebookRevealID, !library.books.contains(where: { $0.id == id }) { notebookRevealID = nil }
            if let note = revealedNote, !library.books.contains(where: { $0.id == note.notebookID }) { revealedNote = nil }
        }
        .onChange(of: path) { _, pages in
            guard compact else { return }
            reading = pages.contains { if case .note = $0 { true } else { false } }
            guard let lastScope = pages.compactMap({ if case .collection(let value) = $0 { value } else { nil } }).last else {
                resetSearch(); parentPage = nil; selectedID = nil; return
            }
            if let previous = parentPage, previous.filter == lastScope, pages.count == 1 {
                parentPage = nil; beforeSearch = nil
                query = previous.query
                isSearching = !query.isEmpty
                selectedID = previous.selected
                scrollTarget = previous.anchor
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
                var next = [MobileLibraryPage.collection(scope)]
                if let previous = parentPage { next.insert(.collection(previous.filter), at:0) }
                if reading, let id = catalog.detail(selectedID,scope:scope,results:visible)?.id {
                    next.append(.note(id))
                }
                path = next
            } else { reading = true }
        }
        .onChange(of: scenePhase) { _, phase in
            refreshPins()
            if phase == .background {
                resetSearch(); parentPage = nil; recentDestinations.removeAll()
                resetNotebookLocation()
                reviewDeletionAfterDismiss = nil
                sheet = nil; trashRequest = nil; pendingPurge = nil; problem = nil
                confirmCapture = false; discardCapture()
                routes.dismissNotice(); picked = nil
            }
        }
    }

    // "tree", or a collection and the open note on separate lines.
    private var place: String {
        if compact && path.isEmpty { return "tree" }
        if scope.isShelf { return savedPlace }
        let collection: String
        if case .tag(let id) = scope { collection = "tagged:" + id }
        else { collection = (try? catalog.searchScope(scope)) ?? "all" }
        var open = selectedID
        if compact { if case .note(let id) = path.last { open = id } else { open = nil } }
        return collection + "\n" + (open ?? "")
    }

    private func returnToPlace() {
        guard !returned else { return }
        returned = true
        // A link, widget or share opens its own page.
        guard !savedPlace.isEmpty, routes.pending == nil else { return }
        if savedPlace == "tree" { if compact { path = [] }; return }
        let parts = savedPlace.components(separatedBy: "\n")
        let library = catalog
        let tag = parts[0].hasPrefix("tagged:") ? String(parts[0].dropFirst(7)) : nil
        guard let target = tag == nil ? library.savedScope(parts[0])
                : library.tags.first(where: { $0.id == tag }).map({ .tag($0.id) }) else { return }
        scope = target
        if compact { path = [.collection(target)] }
        guard let id = parts.last, parts.count == 2, let note = store.note(id: id),
              (note.deletedAt > 0) == (target == .trash),
              privacy.allows(noteID: id, notebookID: note.notebookID),
              library.notes(target, query: "", preferences: store.preferences).contains(where: { $0.id == id }) else { return }
        selectedID = id
        if compact { path.append(.note(id)) }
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
            NoteEditorView(noteID: id, matches: LibraryQuery(query).words,
                           startsTyping: startsTyping?.id == id ? startsTyping?.focus : nil, closed: editorClosed) { current in
                organizeNoteActions(current, library)
            }
            .id(id)
            .onAppear {
                // The first writer owns the initial focus request. A split
                // view remount must restore the caret, even before Back.
                if startsTyping?.id == id { startsTyping = nil }
            }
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

    /// The editor has saved its last keystrokes by now, so an empty note really is empty.
    private func editorClosed(_ id: String) {
        if compact ? path.last == .note(id) : selectedID == id { return }
        // Also clear an abandoned request if the editor closed before appearing.
        if startsTyping?.id == id { startsTyping = nil }
        _ = try? store.discardUntouched(id: id)
        sync.syncWaiting()
    }

    func trash(_ notes: [LibraryNote]) {
        guard !notes.isEmpty else { return }
        let ids = notes.map(\.id)
        if notes.contains(where: { !$0.notebookIDs.isEmpty }) {
            var secondary: String?
            if notes.count == 1, case .notebook(let id) = scope, notes[0].notebookIDs.contains(id) {
                secondary = id
            }
            trashRequest = .notes(ids, secondary: secondary)
        } else {
            moveToTrash(ids)
        }
    }

    // A sync already in flight owns the write queue between network
    // callbacks. Serialize with that pass, otherwise let SQLite work off-main.
    func applyTrash(_ action: LibraryStore.TrashAction, completed: @escaping ([String:Int64]) -> Void) {
        Task { @MainActor in
            guard !privacy.appLocked else { return }
            do {
                if case .move(let ids) = action {
                    try await MobileWriter.flushBeforeTrash(Set(ids), in: store)
                }
                guard !privacy.appLocked else { return }
                let versions = try await store.applyTrashAction(action, background: !sync.isSyncing)
                if !privacy.appLocked { completed(versions) }
            } catch { problem = error.localizedDescription }
        }
    }

    private func moveToTrash(_ ids: [String]) {
        applyTrash(.move(ids)) { deleted in
            picked = nil
            leaveAffectedNote(in: ids)
            routes.offerTrashUndo(ids) { remaining in
                applyTrash(.undo(deleted.filter { remaining.contains($0.key) })) { _ in
                    if scope == .trash {
                        picked?.subtract(remaining)
                        leaveAffectedNote(in: remaining)
                    }
                }
            }
        }
    }

    /// Leave a removed row without disturbing another open note, including
    /// a note from another space that survived Empty Trash.
    func leaveAffectedNote(in ids: some Collection<String>) {
        if let id = selectedID, ids.contains(id) { leaveNote(id) }
        if compact, case .note(let id) = path.last, ids.contains(id) { leaveNote(id) }
    }

    /// Library has no list of its own, so both actions begin in All Notes.
    func searchEverything() { choose(.all); isSearching = true }

    private func resetSearch() {
        picked = nil
        beforeSearch = nil; query = ""; isSearching = false
        scrollTarget = nil; taskReturn = nil; visibleRows.ids.removeAll()
    }

    func closeNotebookFilter() {
        notebookFilter = ""
        filteringNotebooks = false
        notebookFilterFocused = false
    }

    private func resetNotebookLocation() {
        closeNotebookFilter()
        notebookRevealID = nil
        revealedNote = nil
    }

    // Keep the collection and note search intact. The tree can show where the
    // note lives without making that notebook the current collection.
    func isRevealedNotebook(_ id: String) -> Bool {
        guard let location = revealedNote, location.notebookID == id,
              selectedID == location.id || (compact && path.isEmpty),
              let note = store.note(id: location.id), note.deletedAt == 0 else { return false }
        return note.notebookID == id || note.notebookIDs.contains(id)
    }

    private func revealNotebook(_ id: String, in library: LibraryCatalog) {
        guard !privacy.appLocked, library.books.contains(where: { $0.id == id }),
              store.canRead(notebookID: id) else { return }
        showBooks = true
        // Filtering expands matching paths temporarily. Keep that filter and
        // the user's saved disclosure choices when the target already matches.
        let filtered = !notebookFilter.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        if !filtered || !library.rows(collapsed: collapsedBooks, query: notebookFilter).contains(where: { $0.book.id == id }) {
            if filtered { closeNotebookFilter() }
            let parents = library.ancestorIDs(of: id)
            if !collapsedBooks.isDisjoint(with: parents) { collapsedBooks.subtract(parents) }
        }
        notebookRevealID = id
    }

    /// The iPhone Library screen, with no list or note open above it.
    var inNotebookTree: Bool { compact && path.isEmpty }

    /// Changing a notebook keeps the current screen and shows the notebook's
    /// place in the tree. Only a change of space has to leave an open list.
    func returnToNotebook(_ id: String, in target: String? = nil) {
        let moved = target.map { $0 != space } ?? false
        if let target { space = target }
        if moved {
            if inNotebookTree { scope = .all }
            else if !scope.isShelf { choose(.notebook(id)); return }
        }
        revealNotebook(id, in: catalog)
    }

    private func leaveTrashedNotebook() {
        let library = catalog
        if case .notebook(let id) = scope, !library.books.contains(where: { $0.id == id }) {
            if inNotebookTree { scope = .all } else { choose(.all) }
        } else if let id = selectedID, let note = store.note(id: id), note.deletedAt > 0 {
            leaveNote(id)
        }
    }

    private func locateCollection(_ filter: LibraryScope, fromTree: Bool = false) {
        notebookRevealID = nil
        revealedNote = nil
        if !fromTree, case .notebook(let id) = filter { revealNotebook(id, in: catalog) }
    }

    private func locateNote(_ id: String, in filter: LibraryScope) {
        // An ordinary notebook was already located on entry. Don't reopen
        // branches the user closes while reading other notes in it.
        if case .notebook = filter, query.isEmpty { return }
        let library = catalog
        guard let bookID = library.revealTarget(noteID: id, scope: filter) else {
            revealedNote = nil
            notebookRevealID = nil
            return
        }
        if revealedNote?.notebookID != bookID { revealNotebook(bookID, in: library) }
        revealedNote = (id, bookID)
    }

    func choose(_ filter: LibraryScope, fromTree: Bool = false) {
        parentPage = nil
        scope = filter; resetSearch(); selectedID = nil
        locateCollection(filter, fromTree: fromTree)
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
              current != target, (current == .quick || current.isShelf) else { choose(target); return }
        parentPage = returnPoint()
        scope = target; resetSearch(); selectedID = nil
        locateCollection(target)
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
        picked = nil
        if text.isEmpty {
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

    func clearSearch() { setSearch(""); isSearching = false }

    func searchText(for filter:LibraryScope) -> Binding<String> {
        Binding(get:{ filter == scope ? query : parentPage?.query ?? "" }, set:{ value in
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
        locateNote(note.id, in: target ?? scope)
        if compact {
            if case .note = path.last { path.removeLast() }
            if path.isEmpty { path.append(.collection(scope)) }
            path.append(.note(note.id))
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
            startsTyping = (created.id, checklist ? .checklist : .title)
            if quick { routes.announce("New note in " + book.title) }
            if !quick, case .tag(let id) = scope, let title = catalog.tagNames[id] {
                try store.setTags(noteID: created.id, titles: [title])
                store.trackDraft(id: created.id)
                show(created, scope: .tag(id))
            } else {
                store.trackDraft(id: created.id)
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

    // Widgets and shortcuts go straight to the page. An unused note is discarded
    // afterwards, and the note can be moved like any other.
    private func startCapture(checklist:Bool) {
        run { newNote(checklist:checklist, quickDestination:try captureChoice(quick:true)) }
    }
    func handle(_ url: URL) async {
        guard !privacy.appLocked, routes.pending == url else { return }
        if let route = CaptureRoute(url: url) {
            switch route {
            case .newNote: startCapture(checklist:false)
            case .checklist: startCapture(checklist:true)
            case .scan: beginCapture(.scan,quick:true)
            case .drawing: beginCapture(.drawing,quick:true)
            case .camera: beginCapture(.camera,quick:true)
            case .photos: beginCapture(.photos,quick:true)
            case .widgetSetup: sheet = .widgets
            case .quickAccess: choose(.quick)
            case .allNotes: choose(.all)
            case .search: choose(.all); isSearching = true
            }
        } else if url.host == "new" { startCapture(checklist:false) }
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
        space = target.space
        if let note = target.note {
            show(note, scope: target.scope)
        } else {
            if !compact, visibility == .detailOnly { visibility = .doubleColumn }
            choose(target.scope)
        }
    }
}
