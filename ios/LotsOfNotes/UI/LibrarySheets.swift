import PhotosUI
import SwiftUI

extension LibraryView {
    @ViewBuilder func sheetContent(_ item: MobileLibrarySheet) -> some View {
        let data = catalog
        switch item {
        case .settings: MobileSettingsView()
        case .organizeSidebar:
            SidebarManager(space:space) { target in sheet = nil; choose(target) }
        case .manageTags: BatchTagManager(space:space)
        case .widgets: NavigationStack {
            WidgetPrivacySettings().toolbar { ToolbarItem(placement:.confirmationAction) { Button("Done") { sheet = nil } } }
        }
        case .invitations: NavigationStack {
            InvitationsView().toolbar { ToolbarItem(placement:.confirmationAction) { Button("Done") { sheet = nil } } }
        }
        case .blockers(let id): blockerSummary(id,data)
        case .recovery: NavigationStack {
            RecoveryPanel().toolbar { ToolbarItem(placement:.confirmationAction) { Button("Done") { sheet = nil } } }
        }
        case .portableImport: PortableImportView()
        case .portableNote(let id):
            if let note = store.note(id:id), privacy.allows(noteID:id,notebookID:note.notebookID) {
                CollectionExportView(notes:[note],title:note.title,portable:true)
            } else { unavailable }
        case .arrange(let id):
            let ids = data.notes(.notebook(id), query: "", preferences: store.preferences).map(\.id)
            LibraryBatchView(mode: .arrange(id), noteIDs: ids, spaceID: space) { _ in }
        case .merge(let filter):
            let ids = data.notes(filter, query: query, preferences: store.preferences).map(\.id)
            LibraryBatchView(mode: .merge, noteIDs: ids, spaceID: space) { merged in
                show(merged, scope: .notebook(merged.notebookID))
            }
        case .export(let filter):
            CollectionExportView(notes: data.notes(filter, query: query, preferences: store.preferences), title: data.title(filter),
                collectionNotebookID: { if case .notebook(let id) = filter, query.isEmpty { return id }; return nil }())
        case .makeTemplate:
            let choices = data.active.filter { !$0.readOnly }.map {
                MobileLibraryChoice(id: $0.id, title: displayTitle($0), subtitle: data.byID[$0.notebookID]?.title ?? "")
            }
            MobileChoiceSheet(title: "Save as template", options: choices, emptyTitle: "No available notes") { id in
                try store.setTemplate(noteID: id, true); choose(.templates)
            }
        case .files: IntegrationFilePicker { capture($0) }
        case .markdownFiles(let target, let share):
            IntegrationFilePicker(markdownOnly:true) { importMarkdown($0,into:target,share:share) }
        case .camera: NotePhotoPicker(source: .camera) { capture($0) }
        case .photos: NotePhotoPicker(source: .library) { capture($0) }
        case .scan: DeviceScanner { capture($0.map { $0.map { [$0] } ?? [] }, title: "Scanned document") }
        case .drawing: DrawingCapture { capture($0.map { $0.map { [$0] } ?? [] }, title: "Drawing") }
        case .newSearch(let location,let text,let filter):
            SmartNotebookForm(name:String(text.prefix(128)), rules:text) { name, text in
                guard location == space, data.savedScope(filter) != nil else { throw SavedSearchError.changed }
                try store.saveSearch(space:location,query:text,scope:filter,name:name)
                routes.announce("Smart notebook created")
            }
        case .renameSearch(let item):
            SmartNotebookForm(name:item.name, rules:item.query) { name, rules in
                try store.renameSearch(item,to:name,query:rules)
            }
        case .newSpace:
            MobileNameForm(title: "New space", field: "Space name") { title in
                let created = try store.createSpace(title: title)
                chooseSpace(created.id)
            }
        case .newBook(let parent):
            if parent == nil || data.byID[parent ?? ""]?.readOnly == false {
                MobileNameForm(title: parent == nil ? "New notebook" : "New subnotebook", field: "Notebook name") { title in
                    let created = try store.createNotebook(title: title, parentID: parent, spaceID: parent == nil && space != "personal" ? space : nil)
                    bookExpansion.revealParent(parent, in: data)
                    showBooks = true
                    choose(.notebook(created.id))
                }
            } else { unavailable }
        case .renameBook(let id):
            if let book = data.byID[id], !book.readOnly {
                MobileNameForm(title: "Rename notebook", field: "Notebook name", initial: book.title) { try store.renameNotebook(id: id, title: $0) }
            } else { unavailable }
        case .cover(let id):
            if data.byID[id] != nil { MobileCoverPicker(id: id, store: store, covers: covers) } else { unavailable }
        case .share(let id):
            if let book = data.byID[id], !book.readOnly { NotebookSharingView(notebookID: id) } else { unavailable }
        case .chooseSpace(let id):
            if let book = data.byID[id], !book.readOnly {
                MobileChoiceSheet(title: "Notebook space", context: moveSummary(book,data), options: store.spaces.map { .init(id: $0.id, title: $0.title, selected: $0.id == (book.spaceID ?? "personal")) }) { target in
                    try store.assignNotebook(id: id, spaceID: target == "personal" ? nil : target)
                    space = target; choose(.notebook(id))
                }
            } else { unavailable }
        case .moveBook(let id):
            if let book = data.byID[id], !book.readOnly {
                let roots: [MobileLibraryChoice] = book.shareID.isEmpty ? [.init(id: "", title: "Top level", selected: book.parentID == nil)] : []
                let options = bookOptions(data, selected:book.parentID, share:book.shareID, excludingTree:id)
                MobileChoiceSheet(title:"Move notebook", context:moveSummary(book,data), options:roots + options, recent:recentDestinations, tree:true) { target in
                    try store.moveNotebook(id: id, parentID: target.isEmpty ? nil : target)
                    rememberDestination(target)
                    space = store.visibleNotebooks.first { $0.id == id }?.spaceID ?? "personal"
                    choose(.notebook(id))
                }
            } else { unavailable }
        case .moveNote(let id), .useTemplate(let id):
            if let note = store.note(id: id), privacy.allows(noteID: id, notebookID: note.notebookID) {
                let usingTemplate: Bool = { if case .useTemplate = item { true } else { false } }()
                let options = bookOptions(data,selected:usingTemplate ? nil : note.notebookID,share:nil,markShared:!usingTemplate)
                MobileChoiceSheet(title:usingTemplate ? "Create note in" : "Move note to", context:usingTemplate ? "" : "Choose a notebook to move this note to. Existing links will still work.", options:options, recent:recentDestinations, tree:!usingTemplate, review: { target in
                    guard !usingTemplate, let book = data.byID[target], book.shareID != note.shareID else { return nil }
                    let path = bookPath(book,data) + " › " + book.title
                    var message = "Move “" + displayTitle(note) + "” to “" + path + "”?"
                    if !book.shareID.isEmpty { message += " Everyone with access to the destination will be able to read the note and its attachments." }
                    if !note.shareID.isEmpty { message += " People in the original notebook may lose access. Previously saved copies remain." }
                    return MoveReview(message:message) {
                        try await sync.checkMoveAccess(from:note.shareID,to:book.shareID)
                        let files = try store.filesForMove(note,to:book)
                        for file in files {
                            try Task.checkCancellation()
                            _ = try await sync.fetchAttachment(id:file)
                        }
                        if !files.isEmpty { try await sync.checkMoveAccess(from:note.shareID,to:book.shareID) }
                        try Task.checkCancellation()
                        try store.moveReviewedNote(note,to:book)
                        guard let moved = store.note(id:id) else { throw LibraryError.unavailable }
                        rememberDestination(target)
                        space = book.spaceID ?? "personal"
                        show(moved,scope:.notebook(target))
                    }
                }) { target in
                    let placed: LibraryNote
                    if usingTemplate { placed = try store.createFromTemplate(id: id, notebookID: target) }
                    else {
                        try store.moveNote(id: id, to: target)
                        guard let moved = store.note(id: id) else { throw LibraryError.unavailable }
                        placed = moved
                        offerUndo(note)
                    }
                    rememberDestination(target)
                    space = data.byID[target]?.spaceID ?? "personal"; show(placed, scope: .notebook(target))
                }
            } else { unavailable }
        case .memberships(let id):
            if let note = store.note(id: id), privacy.allows(noteID: id, notebookID: note.notebookID), !note.readOnly {
                let options = bookOptions(data,selected:note.notebookID,share:note.shareID,memberships:note.notebookIDs)
                MobileChoiceSheet(title:"Also show in",context:"Show this same note in additional notebooks. Edits appear everywhere.",options:options,multiple:true) { target in
                    guard let current = store.note(id: id) else { throw LibraryError.unavailable }
                    try store.setMembership(noteID: id, notebookID: target, included: !current.notebookIDs.contains(target))
                }
            } else { unavailable }
        case .tags(let id):
            if let note = store.note(id: id), privacy.allows(noteID: id, notebookID: note.notebookID), !note.readOnly {
                MobileTagForm(selected:store.tagSnapshot(noteID:id), available:data.tags.map(\.title)) {
                    try store.setTags(noteID: id, titles: $0, expectedTags: $1)
                }
            } else { unavailable }
        }
    }
    private func blockerSummary(_ id:String, _ data:LibraryCatalog) -> some View {
        NavigationStack {
            List {
                if !store.canRead(notebookID:id) || data.byID[id]?.deletedAt != 0 {
                    unavailable
                } else if let message = store.notebookTrashIssue(id:id) {
                    Section("What needs attention") {
                        ForEach(message.split(separator:"\n").map(String.init),id:\.self) { reason in
                            Text(reason)
                        }
                    }
                    Section("Next steps") {
                        if store.hasProtectedItems && !store.isUnlocked {
                            Button { Task { await privacy.unlock() } } label: {
                                Label("Authenticate to unlock protected items", systemImage:"lock.open")
                            }.disabled(privacy.authenticating)
                            if !privacy.message.isEmpty { Text(privacy.message).font(.footnote).foregroundStyle(.secondary) }
                        }
                        NavigationLink { RecoveryPanel() } label: {
                            Label(store.syncIssues > 0 ? "Review conflicts" : "Open sync recovery", systemImage:"icloud")
                        }
                        if !data.movableNotes(from:id).isEmpty {
                            NavigationLink { relocateNotes(id,data) } label: {
                                Label("Move eligible notes", systemImage:"folder")
                            }
                        }
                    }
                } else if let book = data.byID[id], book.deletedAt == 0 {
                    Section {
                        Label("Ready to move to Trash", systemImage:"checkmark.circle")
                        Text(book.title)
                        Button("Review deletion", role:.destructive) {
                            reviewDeletionAfterDismiss = id
                            sheet = nil
                        }
                    }
                } else { unavailable }
            }.navigationTitle("Notebook access").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement:.confirmationAction) { Button("Done") { sheet = nil } } }
        }
    }

    private func relocateNotes(_ root:String,_ data:LibraryCatalog) -> some View {
        let notes = data.movableNotes(from:root)
        return List {
            Text("Choose a note and a destination outside this notebook. Protected items and conflict drafts stay in place.")
                .font(.footnote).foregroundStyle(.secondary)
            if notes.isEmpty { Text("No more eligible notes").foregroundStyle(.secondary) }
            ForEach(notes) { note in
                NavigationLink {
                    let options = bookOptions(data,selected:note.notebookID,share:note.shareID,excludingTree:root,avoidProtected:true)
                    MobileChoiceSheet(title:"Move note to",options:options,recent:recentDestinations,nested:true,tree:true) { id in
                        guard let destination = data.byID[id] else { throw LibraryError.stale }
                        try catalog.moveEligibleNote(note,from:root,to:destination)
                        rememberDestination(id)
                    }
                } label: {
                    VStack(alignment:.leading) {
                        Text(displayTitle(note))
                        if let book = data.byID[note.notebookID] {
                            Text(bookPath(book,data) + " › " + book.title).font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }
        }.navigationTitle("Move eligible notes").navigationBarTitleDisplayMode(.inline)
    }

    private var unavailable: some View {
        ContentUnavailableView("Item unavailable", systemImage: "lock")
    }
    private func moveSummary(_ book: LibraryNotebook, _ data: LibraryCatalog) -> String {
        let tree = Set(data.allLiveBooks.filter { data.nestedUnder($0.id,parent:book.id) }.map(\.id))
        let count = store.visibleNotes.filter { $0.deletedAt == 0 && tree.contains($0.notebookID) }.count
        let current = bookPath(book,data) + " › " + book.title
        return "\(current)\nMoving \(tree.count) visible \(tree.count == 1 ? "notebook" : "notebooks") and \(count) visible \(count == 1 ? "note" : "notes"). Protected items in this tree also move."
    }
    func bookPath(_ book: LibraryNotebook, _ data: LibraryCatalog) -> String {
        var path = [store.spaces.first { $0.id == (book.spaceID ?? "personal") }?.title ?? "Personal"]
        var id = book.parentID, seen = Set([book.id]), parents: [String] = []
        while let current = id, seen.insert(current).inserted, let parent = data.byID[current] {
            parents.append(parent.title); id = parent.parentID
        }
        path.append(contentsOf: parents.reversed()); return path.joined(separator: " › ")
    }
    private func rememberDestination(_ id:String) {
        guard !id.isEmpty else { return }
        recentDestinations = [id] + recentDestinations.filter { $0 != id }.prefix(4)
    }

    private func bookOptions(_ data:LibraryCatalog,selected:String?,share:String?,excludingTree:String? = nil,
                             avoidProtected:Bool = false,memberships:Set<String>? = nil,markShared:Bool = false) -> [MobileLibraryChoice] {
        data.allLiveBooks.map { item in
            let current = selected == item.id
            let reason: String?
            if current { reason = memberships == nil ? "Current location" : "Primary notebook" }
            else if let share, share != item.shareID { reason = "Different sharing permissions" }
            else if item.readOnly { reason = "Read only" }
            else if let excludingTree, data.nestedUnder(item.id,parent:excludingTree) { reason = "Inside this notebook" }
            else if avoidProtected && item.locked { reason = "Protected notebook" }
            else { reason = nil }
            return MobileLibraryChoice(id:item.id,title:item.title,subtitle:bookPath(item,data) + (markShared && !item.shareID.isEmpty ? " · Shared" : ""),
                selected:current || memberships?.contains(item.id) == true,reason:reason,
                parent:item.parentID, shared:!item.shareID.isEmpty)
        }
    }
}

private struct MobileNameForm: View {
    @Environment(\.dismiss) private var dismiss
    @FocusState private var focused: Bool
    let title: String, field: String
    let onSave: (String) throws -> Void
    @State private var text: String
    @State private var error: String?
    init(title: String, field: String, initial: String = "", onSave: @escaping (String) throws -> Void) {
        self.title = title; self.field = field; self.onSave = onSave; _text = State(initialValue: initial)
    }
    var body: some View {
        NavigationStack {
            Form {
                TextField(field, text: $text).focused($focused).submitLabel(.done).onSubmit(save)
                if let error { Text(error).foregroundStyle(.red) }
            }.navigationTitle(title).navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) { Button("Save", action: save).disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty) }
                }.onAppear { focused = true }
        }.presentationDetents([.medium, .large])
    }
    private func save() {
        do { try onSave(text); dismiss() } catch { self.error = error.localizedDescription }
    }
}

private struct MobileLibraryChoice: Identifiable {
    let id: String, title: String
    var subtitle = ""
    var selected = false
    var reason: String?
    var parent: String?
    var shared = false
    var depth = 0
    var branch = false
}

private struct MoveReview: Identifiable {
    let id = UUID()
    let message: String
    let perform: @MainActor () async throws -> Void
}

private struct MobileChoiceSheet: View {
    @Environment(\.dismiss) private var dismiss
    let title: String
    var context = ""
    let options: [MobileLibraryChoice]
    var multiple = false
    var emptyTitle = "No available notebooks"
    var recent: [String] = []
    var nested = false
    var tree = false
    @State private var expanded = Set<String>()
    @State private var showRecent = false
    var review: ((String) -> MoveReview?)? = nil
    let onSelect: (String) throws -> Void
    @State private var pending: MoveReview?
    @State private var moving = false
    @State private var error: String?
    @State private var search = ""

    var body: some View {
        if nested { choices }
        else {
            NavigationStack {
                choices.toolbar { ToolbarItem(placement:.cancellationAction) { Button(multiple ? "Done" : "Cancel") { dismiss() } } }
                    .disabled(moving)
                    .overlay { if moving { ProgressView("Preparing move…").padding().background(.regularMaterial, in: RoundedRectangle(cornerRadius:12)) } }
                    .alert(item:$pending) { move in
                        Alert(title:Text("Change notebook access?"),message:Text(move.message),
                              primaryButton:.default(Text("Move note")) {
                                moving = true
                                Task { @MainActor in
                                    defer { moving = false }
                                    do { try await move.perform(); dismiss() }
                                    catch { self.error = error.localizedDescription }
                                }
                              },secondaryButton:.cancel())
                    }
            }
            .interactiveDismissDisabled(moving)
        }
    }

    // Keep picker expansion local. The empty ID represents the separate
    // "Top level" action and must never become a parent of the roots.
    private var visibleTree: [MobileLibraryChoice] {
        let ids = Set(options.map(\.id)).subtracting([""])
        let groups = Dictionary(grouping:options) { item in
            item.parent.flatMap { ids.contains($0) ? $0 : nil } ?? ""
        }
        var stack = (groups[""] ?? []).reversed().map { ($0,0) }
        var result = [MobileLibraryChoice](), seen = Set<String>()
        while let (row, depth) = stack.popLast() {
            var item = row
            guard seen.insert(item.id).inserted else { continue }
            let children = item.id.isEmpty ? [] : groups[item.id] ?? []
            item.depth = depth
            item.branch = !children.isEmpty
            result.append(item)
            if expanded.contains(item.id) {
                stack += children.reversed().map { ($0,depth+1) }
            }
        }
        return result
    }

    private var choices: some View {
        let tokens = search.split(whereSeparator:\.isWhitespace).map(String.init)
        let matching = options.filter { item in
            tokens.allSatisfy { (item.title + " " + item.subtitle).localizedStandardContains($0) }
        }
        let current = matching.filter(\.selected)
        let recentItems = recent.compactMap { id in matching.first { $0.id == id && !$0.selected && $0.reason == nil } }
        let rest = matching.filter { !$0.selected && $0.reason == nil && !recent.contains($0.id) }
        let unavailable = matching.filter { !$0.selected && $0.reason != nil }
        return List {
            if !context.isEmpty { Text(context).font(.footnote).foregroundStyle(.secondary) }
            if multiple && !current.isEmpty { Section("Selected") { rows(current) } }
            if !multiple, let home = options.first(where: { $0.selected }) {
                Section("Current location") {
                    Text([home.subtitle, home.title].filter { !$0.isEmpty }.joined(separator:" › "))
                }
            }
            if tree && tokens.isEmpty {
                if !recentItems.isEmpty {
                    DisclosureGroup("Recent", isExpanded:$showRecent) { rows(recentItems) }
                }
                Section("Notebooks") { rows(visibleTree, hierarchy:true) }
            } else {
            if !recentItems.isEmpty { Section("Recent") { rows(recentItems) } }
            if !rest.isEmpty {
                if current.isEmpty && recentItems.isEmpty { rows(rest) }
                else { Section("Available") { rows(rest) } }
            }
            if !unavailable.isEmpty { Section("Unavailable") { rows(unavailable) } }
            }
            if matching.isEmpty || (!tree && !multiple && rest.isEmpty && recentItems.isEmpty && unavailable.isEmpty) {
                ContentUnavailableView(search.isEmpty ? emptyTitle : "No matches",systemImage:"magnifyingglass")
            }
        }.navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .searchable(text:$search,placement:.navigationBarDrawer(displayMode:.always),prompt:"Search names and paths")
            .alert("Couldn’t update",isPresented:Binding(get:{ error != nil },set:{ if !$0 { error = nil } })) {
                Button("OK") { error = nil }
            } message: { Text(error ?? "") }
    }

    private func rows(_ items:[MobileLibraryChoice], hierarchy:Bool = false) -> some View {
        ForEach(items) { item in
            HStack(spacing:0) {
                if hierarchy {
                    if item.branch {
                        let open = expanded.contains(item.id)
                        Button {
                            if open { expanded.remove(item.id) } else { expanded.insert(item.id) }
                        } label: {
                            Image(systemName:open ? "chevron.down" : "chevron.right")
                                .font(.subheadline.weight(.semibold)).frame(width:44,height:44).contentShape(Rectangle())
                        }.buttonStyle(.borderless)
                         .accessibilityLabel((open ? "Collapse " : "Expand ") + item.title)
                    } else { Color.clear.frame(width:44,height:1).accessibilityHidden(true) }
                }
                Button {
                    if let move = review?(item.id) { pending = move; return }
                    do { try onSelect(item.id); if !multiple { dismiss() } }
                    catch { self.error = error.localizedDescription }
                } label: {
                    HStack {
                        if hierarchy {
                            Image(systemName:item.id.isEmpty ? "arrow.up.to.line" : item.shared ? "folder.badge.person.crop" : "folder")
                                .foregroundStyle(Color.accentColor).accessibilityHidden(true)
                        }
                        VStack(alignment:.leading,spacing:3) {
                            Text(item.title).foregroundStyle(.primary)
                            if !item.subtitle.isEmpty && (!hierarchy || item.depth == 0 || item.shared) {
                                Text(hierarchy && item.depth > 0 ? "Shared" : item.subtitle)
                                    .font(.caption).foregroundStyle(.secondary)
                            }
                            if let reason = item.reason, reason != "Current location" {
                                Text(reason).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                            }
                        }
                        Spacer()
                        if item.selected { Image(systemName:"checkmark").accessibilityLabel("Selected") }
                    }.frame(minHeight:44).contentShape(Rectangle())
                }.buttonStyle(.plain).disabled(item.reason != nil || (item.selected && !multiple))
            }.padding(.leading,CGFloat(min(item.depth,5))*14)
        }
    }
}

private struct MobileTagForm: View {
    @Environment(\.dismiss) private var dismiss
    @State private var selected: Set<String>
    @State private var name = ""
    @State private var error: String?
    @State private var original: [String:String]
    let available: [String], onSave: ([String], [String:String]) throws -> Void
    init(selected: [String:String], available: [String], onSave: @escaping ([String], [String:String]) throws -> Void) {
        _original = State(initialValue: selected)
        _selected = State(initialValue: Set(selected.values)); self.available = available; self.onSave = onSave
    }
    private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }
    private func add() { if !trimmed.isEmpty { selected.insert(trimmed); name = "" } }
    var body: some View {
        NavigationStack {
            Form {
                HStack {
                    TextField("New tag", text: $name).textInputAutocapitalization(.never).submitLabel(.done).onSubmit(add)
                    Button("Add", action: add).disabled(trimmed.isEmpty)
                }
                Section("Tags") {
                    ForEach(Array(selected.union(available)).sorted(), id: \.self) { tag in
                        Button {
                            if !selected.insert(tag).inserted { selected.remove(tag) }
                        } label: {
                            HStack { Text(tag).foregroundStyle(.primary); Spacer(); if selected.contains(tag) { Image(systemName: "checkmark") } }
                        }
                    }
                }
                if let error { Text(error).foregroundStyle(.red) }
            }.navigationTitle("Edit tags").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Save") {
                            add()
                            do { try onSave(Array(selected), original); dismiss() } catch { self.error = error.localizedDescription }
                        }
                    }
                }
        }
    }
}

private struct MobileCoverPicker: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize
    let id: String
    let store: LibraryStore
    @ObservedObject var covers: MobileBookCovers
    @State private var picked: PhotosPickerItem?
    @State private var preview: (clean: UIImage, original: UIImage?)?
    private var newPhoto: UIImage? { removeWhite ? preview?.clean : preview?.original ?? preview?.clean }
    @State private var removeWhite = true
    @State private var loading = false
    @State private var error: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    photoControls
                    section("Folders", MobileBookCovers.folders)
                    section("Notebooks", MobileBookCovers.notebooks)
                    section("Landscapes", MobileBookCovers.colors)
                }.padding()
            }
            .navigationTitle("Notebook cover").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
            .task(id: picked) {
                guard let picked else { return }
                loading = true
                error = nil
                preview = nil
                do {
                    guard let data = try await picked.loadTransferable(type: Data.self) else {
                        throw CocoaError(.fileReadCorruptFile)
                    }
                    try Task.checkCancellation()
                    let prepared = try await Task.detached(priority: .userInitiated) {
                        try MobileBookCovers.photoPreview(data)
                    }.value
                    try Task.checkCancellation()
                    removeWhite = true
                    preview = prepared
                } catch {
                    guard !Task.isCancelled else { return }
                    self.error = error.localizedDescription
                }
                loading = false
            }
        }
    }

    @ViewBuilder private var photoControls: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 16) {
                if loading {
                    ProgressView().frame(width: 64, height: 68)
                } else {
                    MobileBookCover(style: covers.style(id), photo: newPhoto ?? covers.image(id), width: 52)
                }
                VStack(alignment: .leading, spacing: 6) {
                    Text(newPhoto == nil ? "Current cover" : "Photo preview")
                        .font(.caption).foregroundStyle(.secondary)
                    PhotosPicker(selection: $picked, matching: .images) {
                        Label("Choose a photo", systemImage: "photo")
                    }.buttonStyle(.bordered)
                }
                Spacer(minLength: 0)
            }
            if let preview, let newPhoto {
                if preview.original != nil {
                    Toggle("Remove white background", isOn: $removeWhite).font(.subheadline)
                }
                Button {
                    do {
                        try covers.setPhoto(newPhoto, for: id, store: store)
                        dismiss()
                    } catch { self.error = error.localizedDescription }
                } label: {
                    Text("Use photo").frame(maxWidth: .infinity)
                }.buttonStyle(.borderedProminent)
            }
            if let error { Text(error).font(.footnote).foregroundStyle(.red) }
        }
        .padding(12)
        .background(.quaternary.opacity(0.55), in: RoundedRectangle(cornerRadius: 14))
    }

    private func section(_ title: String, _ options: [String]) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title).font(.headline).accessibilityAddTraits(.isHeader)
            LazyVGrid(columns: [GridItem(.adaptive(minimum: typeSize.isAccessibilitySize ? 150 : 76), spacing: 6)], spacing: 8) {
                ForEach(options, id: \.self) { style in
                    let selected = covers.style(id) == style && newPhoto == nil
                    Button {
                        do {
                            try covers.set(style, for: id, store: store)
                            dismiss()
                        } catch { self.error = error.localizedDescription }
                    } label: {
                        VStack(spacing: 5) {
                            MobileBookCover(style: style, width: 46)
                            Text(MobileBookCovers.title(style)).font(.caption)
                                .multilineTextAlignment(.center).minimumScaleFactor(0.8)
                        }
                        .frame(maxWidth: .infinity).padding(.vertical, 8)
                        .background(selected ? Color.accentColor.opacity(0.10) : .clear, in: RoundedRectangle(cornerRadius: 10))
                        .overlay(alignment: .topTrailing) {
                            if selected {
                                Image(systemName: "checkmark.circle.fill").symbolRenderingMode(.palette)
                                    .foregroundStyle(.white, Color.accentColor).padding(2).accessibilityHidden(true)
                            }
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(Text("\(MobileBookCovers.title(style)), \(title)"))
                    .accessibilityAddTraits(selected ? .isSelected : [])
                    .accessibilityIdentifier("cover." + style)
                }
            }
        }
    }
}

private struct SmartNotebookForm: View {
    @Environment(\.dismiss) private var dismiss
    @State var name: String
    @State var rules: String
    var save: (String,String) throws -> Void
    @State private var problem: String?
    var body: some View {
        NavigationStack {
            Form {
                TextField("Name", text:$name)
                Section("Match all words and rules") {
                    TextField("Words or tag:work",text:$rules).textInputAutocapitalization(.never).autocorrectionDisabled()
                    ForEach([LibraryQuery.Filter.today, .task, .attachment, .pinned, .untagged], id:\.self) { filter in
                        let rule = filter.rawValue
                        Button {
                            var terms = rules.split(whereSeparator:\.isWhitespace).map(String.init)
                            if terms.contains(rule) { terms.removeAll { $0 == rule } } else { terms.append(rule) }
                            rules = terms.joined(separator:" ")
                        } label: {
                            Label(filter.label,systemImage:rules.split(whereSeparator:\.isWhitespace).contains(Substring(rule)) ? "checkmark.circle.fill" : "circle")
                        }
                    }
                }
                Text("Matching notes appear automatically and stay in their original notebooks.").font(.caption)
                if let problem { Text(problem).foregroundStyle(.red) }
            }.navigationTitle("Smart notebook").toolbar {
                ToolbarItem(placement:.cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement:.confirmationAction) {
                    Button("Save") { do { try save(name,rules); dismiss() } catch { problem=error.localizedDescription } }
                        .disabled(name.isEmpty || rules.isEmpty)
                }
            }
        }
    }
}
