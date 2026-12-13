import SwiftUI

extension LibraryView {
    @ViewBuilder func bookActions(_ book: LibraryNotebook, _ data: LibraryCatalog, includeDelete: Bool = true) -> some View {
        Button("Copy App Link", systemImage: "link") { routes.copy(.notebook, id: book.id, from: store) }
        Button { choose(.notebook(book.id)) } label: { Label("Open notebook", systemImage: "book") }
        if !book.readOnly {
            Button { sheet = .newBook(book.id) } label: { Label("New subnotebook", systemImage: "folder.badge.plus") }
        }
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
        Button { sheet = .portableNote(note.id) } label: { Label("Export as Markdown (ZIP)…",systemImage:"square.and.arrow.up") }
        organizeNoteActions(note, data)
    }

    func canManageTrash(_ note: LibraryNote) -> Bool {
        !note.readOnly || (note.isConflict && (try? store.writableNote(note.id, trash: true)) != nil)
    }

    func restoreNotes(_ ids: [String]) {
        guard !ids.isEmpty else { return }
        applyTrash(.restore(ids)) { _ in
            picked = nil
            // The detail pane can be showing a restored note even when
            // several rows were selected. Let Trash pick its next result.
            leaveAffectedNote(in: ids)
            routes.restored(ids)
            routes.announce(ids.count == 1 ? "Note restored" : "\(ids.count) notes restored")
        }
    }

    @ViewBuilder func organizeNoteActions(_ note: LibraryNote, _ data: LibraryCatalog) -> some View {
        if note.deletedAt > 0 {
            if canManageTrash(note) {
                if data.byID[note.notebookID]?.deletedAt == 0 {
                    Button { restoreNotes([note.id]) } label: { Label("Restore note", systemImage: "arrow.uturn.backward") }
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
                    Button { run { try store.setTemplate(noteID: note.id, true); routes.announce("Saved to Templates") } } label: {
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
                Button(role: .destructive) { trash([note]) } label: {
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
        let notes = data.notes(filter, query: query, preferences: store.preferences)
        Section {
            if filter != .tasks {
                Button { picked = [] } label: { Label("Select notes", systemImage: "checkmark.circle") }
                    .disabled(notes.isEmpty).accessibilityIdentifier("library.select")
            }
            sortMenu(filter, data)
            Menu {
                ForEach(LibraryQuery.Filter.allCases, id:\.self) { key in
                    Button { toggleFilter(key) } label: {
                        Label(key.label,systemImage:LibraryQuery(query).filters.contains(key) ? "checkmark" : key.icon)
                    }
                }
            } label: { Label("Filter notes",systemImage:"line.3.horizontal.decrease.circle") }
            Button { preference { $0.showPreview.toggle() } } label: {
                Label(store.preferences.showPreview ? "Use compact list" : "Show note previews", systemImage: "list.bullet")
            }
        }
        Section {
            Menu {
                Button { newNote(checklist: true) } label: { Label("Checklist", systemImage: "checklist") }
                Button { beginCapture(.files) } label: { Label("Import files", systemImage: "folder") }
                Button { beginCapture(.camera) } label: { Label("Take photo", systemImage: "camera") }
                Button { beginCapture(.photos) } label: { Label("Photo library", systemImage: "photo.on.rectangle") }
                Button { beginCapture(.scan) } label: { Label("Scan document", systemImage: "doc.viewfinder") }
                Button { beginCapture(.drawing) } label: { Label("Drawing", systemImage: "pencil.tip") }
            } label: { Label("New from…", systemImage: "plus") }
            Button { sheet = .newBook(nil) } label: { Label("New notebook", systemImage: "book.closed") }
        }
        Section {
            transferMenu(filter, data, notes)
            if case .notebook(let id) = filter, let book = data.byID[id] {
                Menu { bookActions(book, data, includeDelete: false) } label: { Label("Notebook actions", systemImage: "book") }
                deleteNotebookButton(book)
            }
        }
    }

    private func transferMenu(_ filter: LibraryScope, _ data: LibraryCatalog, _ notes: [LibraryNote]) -> some View {
        Menu {
            if case .notebook(let id) = filter, let book = data.byID[id] {
                Button { sheet = .markdownFiles(id,book.shareID) } label: {
                    Label(book.shareID.isEmpty ? "Import Markdown…" : "Import Markdown into shared notebook…", systemImage:"doc.badge.plus")
                }.disabled(book.readOnly || book.locked)
            } else {
                Button { sheet = .markdownFiles(nil,"") } label: { Label("Import Markdown to Inbox…",systemImage:"doc.badge.plus") }
            }
            Button { sheet = .portableImport } label: { Label("Import portable folder…", systemImage: "folder.badge.plus") }
            Divider()
            Button { sheet = .export(filter) } label: { Label("Export notes…", systemImage: "square.and.arrow.up") }
                .disabled(notes.isEmpty)
            if filter != .templates && filter != .trash {
                let eligible = notes.filter { store.canMerge($0, in: space) }
                if Dictionary(grouping: eligible, by: \.shareID).values.contains(where: { $0.count > 1 }) {
                    Button { sheet = .merge(filter) } label: { Label("Merge notes…", systemImage: "doc.on.doc") }
                }
            }
        } label: { Label("Import, export and merge", systemImage: "square.and.arrow.up.on.square") }
    }

    /// Actions for the notes picked in the list.
    func selectionBar(_ filter: LibraryScope, _ notes: [LibraryNote], _ data: LibraryCatalog) -> some View {
        let chosen = notes.filter { picked?.contains($0.id) == true }
        let ids = chosen.map(\.id)
        let writable = !chosen.isEmpty && chosen.allSatisfy { !$0.readOnly && !$0.isConflict }
        let removable = !chosen.isEmpty && chosen.allSatisfy(canManageTrash)
        return HStack {
            if filter == .trash {
                Button("Restore") { restoreNotes(ids) }
                    .disabled(!removable || !chosen.allSatisfy { data.byID[$0.notebookID]?.deletedAt == 0 })
                    .frame(minWidth: 44, minHeight: 44)
            } else {
                if filter != .templates {
                    Button { sheet = .moveNotes(ids) } label: { Label("Move", systemImage: "folder").frame(minWidth: 44, minHeight: 44) }
                        .disabled(!writable || Set(chosen.map(\.shareID)).count != 1)
                    Spacer()
                    Button { sheet = .tagNotes(ids) } label: { Label("Add tags", systemImage: "number").frame(minWidth: 44, minHeight: 44) }
                        .disabled(!writable)
                    Spacer()
                }
                Button(role: .destructive) { trash(chosen) } label: {
                    Label("Move to Trash", systemImage: "trash").frame(minWidth: 44, minHeight: 44)
                }.disabled(!removable).accessibilityIdentifier("library.trashSelected")
            }
        }
        .font(.subheadline).labelStyle(.titleAndIcon).buttonStyle(.borderless)
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
        .padding(.horizontal, 18).padding(.vertical, 4)
        .frame(maxWidth: .infinity).background(.bar)
    }
}
