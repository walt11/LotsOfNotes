import SwiftUI

extension LibraryView {
    @ViewBuilder func bookActions(_ book: LibraryNotebook, _ data: LibraryCatalog, includeDelete: Bool = true) -> some View {
        Button("Copy App Link", systemImage: "link") { routes.copy(.notebook, id: book.id, from: store) }
        Button { choose(.notebook(book.id)) } label: { Label("Open notebook", systemImage: "book") }
        Button { run { try store.setNotebookShortcut(id: book.id, !book.shortcut) } } label: {
            Label(book.shortcut ? "Remove from Quick Access" : "Add to Quick Access", systemImage: book.shortcut ? "star.slash" : "star")
        }
        let offline = store.data.settings.offlineBooks?.contains(book.id) == true
        if offline, let progress = offlineProgress[book.id] {
            Button { refreshPins() } label: {
                Label(progress.label, systemImage:progress.complete ? "checkmark.icloud" : "arrow.clockwise")
            }.disabled(progress.complete || progress.running)
        }
        Button(offline ? "Remove offline pin" : "Keep offline") {
            run {
                try store.setOffline(book.id,!offline)
                refreshPins()
                if !offline { routes.announce("Checking files for offline use") }
            }
        }
        Button { sheet = .cover(book.id) } label: { Label("Change cover", systemImage: "photo") }
        if !book.readOnly {
            Button { sheet = .share(book.id) } label: { Label("Share notebook", systemImage: "person.badge.plus") }
            Menu {
                Button { sheet = .renameBook(book.id) } label: { Label("Rename", systemImage: "pencil") }
                Button { sheet = .newBook(book.id) } label: { Label("New subnotebook", systemImage: "folder.badge.plus") }
                Button { sheet = .moveBook(book.id) } label: { Label("Move notebook", systemImage: "folder") }
                Button { sheet = .chooseSpace(book.id) } label: { Label("Change space", systemImage: "square.grid.2x2") }
            } label: { Label("Organize", systemImage: "folder") }
        }
        if privacy.isProtected(notebookID: book.id) && !store.isDirectlyLocked(id: book.id) {
            Label("Locked by parent notebook", systemImage: "lock")
        } else {
            let locked = store.isDirectlyLocked(id: book.id)
            Button { Task {
                await privacy.setLocked(notebookID: book.id, locked: !locked)
                if !privacy.message.isEmpty { problem = privacy.message }
            } } label: { Label(locked ? "Remove notebook lock" : "Lock notebook", systemImage: locked ? "lock.open" : "lock") }
        }
        if includeDelete { deleteNotebookButton(book) }
    }

    @ViewBuilder func deleteNotebookButton(_ book: LibraryNotebook) -> some View {
        if book.readOnly {
            Button("Why can’t I delete this notebook?", systemImage:"lock") { sheet = .blockers(book.id) }
        } else {
            Button(role: .destructive) {
                if store.notebookTrashIssue(id:book.id) != nil { sheet = .blockers(book.id) }
                else { trashRequest = .book(book.id) }
            } label: {
                Label("Delete Notebook", systemImage: "trash")
            }
        }
    }

    @ViewBuilder func noteActions(_ note: LibraryNote, _ data: LibraryCatalog) -> some View {
        Button("Copy App Link", systemImage: "link") { routes.copy(.note, id: note.id, from: store) }
        Button { sheet = .portableNote(note.id) } label: { Label("Markdown with files and folders (ZIP)…",systemImage:"square.and.arrow.up") }
        organizeNoteActions(note, data)
    }

    func canManageTrash(_ note: LibraryNote) -> Bool {
        !note.readOnly || (note.isConflict && (try? store.writableNote(note.id, trash: true)) != nil)
    }

    @ViewBuilder func organizeNoteActions(_ note: LibraryNote, _ data: LibraryCatalog) -> some View {
        if note.deletedAt > 0 {
            if canManageTrash(note) {
                if data.byID[note.notebookID]?.deletedAt == 0 {
                    Button { run { try store.restoreNote(id: note.id); leaveNote(note.id) } } label: { Label("Restore note", systemImage: "arrow.uturn.backward") }
                } else { Text("Restore the notebook first") }
            }
        } else {
            let template = store.templates.contains { $0.id == note.id }
            if template {
                Button { sheet = .useTemplate(note.id) } label: { Label("New note from template", systemImage: "doc.badge.plus") }
            }
            Button { run { try store.setNotePinned(id: note.id, !note.pinned) } } label: {
                Label(note.pinned ? "Unpin note" : "Pin note", systemImage: note.pinned ? "pin.slash" : "pin")
            }
            Button { run { try store.setNoteShortcut(id: note.id, !note.shortcut) } } label: {
                Label(note.shortcut ? "Remove from Quick Access" : "Add to Quick Access", systemImage: note.shortcut ? "star.slash" : "star")
            }
            if !note.readOnly {
                Button { sheet = .tags(note.id) } label: { Label("Edit tags", systemImage: "number") }
                if !template {
                    Button { sheet = .memberships(note.id) } label: { Label("Add to notebooks", systemImage: "books.vertical") }
                    Button { sheet = .moveNote(note.id) } label: { Label("Move note", systemImage: "folder") }
                    Button { run { try store.setTemplate(noteID: note.id, true) } } label: {
                        Label("Save as template", systemImage: "square.on.square")
                    }
                }
            }
            if privacy.isProtected(noteID: note.id) && !store.isDirectlyLocked(id: note.id) {
                Label("Locked by notebook", systemImage: "lock")
            } else {
                let locked = store.isDirectlyLocked(id: note.id)
                Button { Task {
                    await privacy.setLocked(noteID: note.id, locked: !locked)
                    if !privacy.message.isEmpty { problem = privacy.message }
                } } label: { Label(locked ? "Remove note lock" : "Lock note", systemImage: locked ? "lock.open" : "lock") }
            }
            if canManageTrash(note) {
                Button(role: .destructive) { trashRequest = .note(note.id) } label: {
                    Label(note.isConflict ? "Move conflict copy to Trash" : "Move to Trash", systemImage: "trash")
                }
            }
        }
    }

    func toggleFilter(_ key: LibraryQuery.Filter) {
        setSearch(LibraryQuery(query).toggling(key))
        isSearching = !query.isEmpty
    }

    func preference(_ update: (inout LibraryPreferences) -> Void) {
        run { var value = store.preferences; update(&value); try store.setPreferences(value) }
    }
    private func sortMenu(_ filter:LibraryScope, _ data:LibraryCatalog) -> some View {
        let key = data.sortKey(filter)
        let rule = store.preferences.sortRule(for:key)
        let overridden = key.flatMap { store.preferences.listSorts?[$0] } != nil
        let notebook: String? = { if case .notebook(let id) = filter { id } else { nil } }()
        let hasOrder = notebook.flatMap { data.manualOrders[$0] } != nil
        let manual = hasOrder && !overridden
        return Menu {
            ForEach(LibrarySort.allCases, id: \.self) { field in
                let title = field == .created ? "Date created" : field == .updated ? "Date edited" : "Title"
                Button { preference { $0.changeSort(for:key,field:field) } } label: {
                    if !manual && rule.sort == field { Label(title, systemImage:"checkmark") }
                    else { Text(title) }
                }
            }
            if let id = notebook, data.byID[id]?.readOnly == false, data.counts[id, default:0] > 1 {
                Button { sheet = .arrange(id) } label: {
                    Label("Arrange manually",systemImage:manual ? "checkmark" : "list.bullet.indent")
                }
            }
            if !manual {
                Divider()
                ForEach([false,true], id: \.self) { descending in
                    let text = rule.sort == .title ? (descending ? "Z to A" : "A to Z") :
                        (descending ? "Newest first" : "Oldest first")
                    Button { preference { $0.changeSort(for:key,descending:descending) } } label: {
                        if rule.descending == descending { Label(text,systemImage:"checkmark") }
                        else { Text(text) }
                    }
                }
            }
            if overridden, let key {
                Divider()
                Button { preference { $0.resetSort(for:key) } } label: {
                    Label(hasOrder ? "Use manual order" : "Use default sort",systemImage:"arrow.uturn.backward")
                }
            }
        } label: { Label("Sort notes", systemImage:"arrow.up.arrow.down") }
    }

    @ViewBuilder func listActions(_ filter: LibraryScope, _ data: LibraryCatalog) -> some View {
        Button { isSearching = true } label: { Label("Search notes", systemImage: "magnifyingglass") }
        Menu {
            ForEach(LibraryQuery.Filter.allCases, id:\.self) { key in
                Button { toggleFilter(key) } label: {
                    Label(key.label,systemImage:LibraryQuery(query).filters.contains(key) ? "checkmark" : key.icon)
                }
            }
        } label: { Label("Filter notes",systemImage:"line.3.horizontal.decrease.circle") }
        Button { sheet = .recovery } label: { Label("Sync and recovery",systemImage:"arrow.triangle.2.circlepath") }
        sortMenu(filter, data)
        Button { preference { $0.showPreview.toggle() } } label: {
            Label(store.preferences.showPreview ? "Use compact list" : "Show note previews", systemImage: "list.bullet")
        }
        Button { sheet = .newBook(nil) } label: { Label("New notebook", systemImage: "book.closed") }
        Menu {
            Button { newNote(checklist: true) } label: { Label("Checklist", systemImage: "checklist") }
            Button { beginCapture(.files) } label: { Label("Import files", systemImage: "folder") }
            Button { beginCapture(.camera) } label: { Label("Take photo", systemImage: "camera") }
            Button { beginCapture(.photos) } label: { Label("Photo library", systemImage: "photo.on.rectangle") }
            Button { beginCapture(.scan) } label: { Label("Scan document", systemImage: "doc.viewfinder") }
            Button { beginCapture(.drawing) } label: { Label("Drawing", systemImage: "pencil.tip") }
        } label: { Label("Capture", systemImage: "plus") }
        if filter != .templates && filter != .trash {
            let eligible = data.notes(filter, query: query, preferences: store.preferences).filter { store.canMerge($0, in: space) }
            if Dictionary(grouping: eligible, by: \.shareID).values.contains(where: { $0.count > 1 }) {
                Button { sheet = .merge(filter) } label: { Label("Merge notes…", systemImage: "doc.on.doc") }
            }
        }
        if case .notebook(let id) = filter, let book = data.byID[id] {
            Button { sheet = .markdownFiles(id,book.shareID) } label: {
                Label(book.shareID.isEmpty ? "Import Markdown…" : "Import Markdown into shared notebook…", systemImage:"doc.badge.plus")
            }.disabled(book.readOnly || book.locked)
        } else {
            Button { sheet = .markdownFiles(nil,"") } label: { Label("Import Markdown to Inbox…",systemImage:"doc.badge.plus") }
        }
        Button { sheet = .portableImport } label: { Label("Import portable folder…", systemImage: "folder.badge.plus") }
        Button { sheet = .export(filter) } label: { Label("Export notes…", systemImage: "square.and.arrow.up") }
            .disabled(data.notes(filter, query: query, preferences: store.preferences).isEmpty)
        if case .notebook(let id) = filter, let book = data.byID[id] {
            Menu { bookActions(book, data, includeDelete: false) } label: { Label("Notebook actions", systemImage: "book") }
            deleteNotebookButton(book)
        }
    }
}
