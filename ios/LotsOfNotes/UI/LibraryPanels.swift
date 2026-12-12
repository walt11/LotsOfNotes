import SwiftUI

// List rows report visibility without publishing scroll events to the entire library.
final class LibraryVisibleRows {
    var ids = Set<String>()
}

private func noteCount(_ n: Int) -> String {
    n == 1 ? String(localized:"1 note") : String(localized:"\(n.formatted()) notes")
}


// Own the library insets so native list margins don't stack with row padding.
private extension View {
    func librarySidebarRow(leading: CGFloat = 14) -> some View {
        listRowInsets(EdgeInsets(top: 0, leading: leading, bottom: 0, trailing: 14))
            .listRowSeparator(.hidden)
    }
}

extension LibraryView {
    func sidebar(_ library: LibraryCatalog) -> some View {
        List {
            Section {
                sidebarLink("All Notes", "doc.on.doc", .all, library.active.count).librarySidebarRow()
                sidebarLink("To-do", "checklist", .tasks, nil, color: .red).librarySidebarRow()
                HStack(spacing: 0) {
                    sidebarLink("Quick Access", "star", .quick, nil, color: .orange)
                    disclosure($showQuick, label: "Quick Access")
                }.librarySidebarRow()
                if showQuick {
                    ForEach(store.searches.filter { $0.spaceId == space }) { saved in
                        Button { openSavedSearch(saved) } label: {
                            Label(saved.name,systemImage:"magnifyingglass").lineLimit(1).padding(.leading, 15)
                        }.librarySidebarRow().contextMenu {
                            savedSearchActions(saved)
                        }
                    }
                    ForEach(library.books.filter(\.shortcut)) { book in
                        Button { choose(.notebook(book.id)) } label: {
                            Label { Text(book.title).lineLimit(1) } icon: { bookCover(book, width: 14) }
                                .padding(.leading, 15)
                                .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
                        }.buttonStyle(.plain).librarySidebarRow()
                            .contextMenu { bookActions(book, library) }
                    }
                    ForEach(library.active.filter(\.shortcut).sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }.prefix(6)) { note in
                        Button { show(note, scope: .quick) } label: {
                            Label { Text(displayTitle(note)).lineLimit(1) } icon: { Image(systemName: "doc.text").foregroundStyle(.secondary) }
                                .padding(.leading, 15)
                                .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
                        }.buttonStyle(.plain).librarySidebarRow()
                            .contextMenu { noteActions(note, library) }
                    }
                }
            }
            Section {
                HStack(spacing: 0) {
                    sidebarLink("Notebooks", "books.vertical", .shelf)
                    Button { sheet = .newBook(nil) } label: { Image(systemName: "plus").frame(width: 44, height: 44).contentShape(Rectangle()) }
                        .buttonStyle(.borderless).accessibilityLabel("New notebook")
                    disclosure($showBooks, label: "Notebooks")
                }.librarySidebarRow()
                if showBooks {
                    ForEach(library.rows(collapsed: collapsedBooks), id: \.book.id) { row in
                        let book = row.book
                        HStack(spacing: 0) {
                            sidebarNotebook(book,library)
                            if row.hasChildren {
                                Button {
                                    if !collapsedBooks.insert(book.id).inserted { collapsedBooks.remove(book.id) }
                                } label: { Image(systemName: collapsedBooks.contains(book.id) ? "chevron.right" : "chevron.down")
                                        .font(.caption2.weight(.semibold)).foregroundStyle(.secondary).frame(width: 44, height: 44).contentShape(Rectangle()) }
                                    .buttonStyle(.borderless).accessibilityLabel((collapsedBooks.contains(book.id) ? "Expand " : "Collapse ") + book.title)
                            }
                        }
                        .padding(.leading, CGFloat(min(row.depth, 4)) * 7)
                        .librarySidebarRow()
                        .contextMenu { bookActions(book, library) }
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) { deleteNotebookButton(book) }
                        .listRowBackground(selectionColor(.notebook(book.id)))
                    }
                }
                sidebarLink("Shared Notebooks", "person.2", .shared).librarySidebarRow()
            }
            Section {
                Button { showTags.toggle() } label: {
                    HStack {
                        Label("Tags", systemImage: "number"); Spacer()
                        Image(systemName: showTags ? "chevron.down" : "chevron.right").font(.caption2)
                    }.frame(minHeight: 36).contentShape(Rectangle())
                }.buttonStyle(.plain).librarySidebarRow()
                if showTags {
                    if library.tags.isEmpty {
                        Text("No tags in this space").font(.footnote).foregroundStyle(.secondary).padding(.leading, 24).librarySidebarRow()
                    }
                    ForEach(library.tags) { tag in
                        sidebarLink(tag.title, "number", .tag(tag.id), nil, color: .secondary).padding(.leading, 16).librarySidebarRow()
                    }
                }
                sidebarLink("Templates", "square.on.square", .templates).librarySidebarRow()
                sidebarLink("Trash", "trash", .trash).librarySidebarRow()
            }
            if store.hasProtectedItems && !store.isUnlocked {
                Button { unlock() } label: { Label("Unlock protected items", systemImage: "lock.open") }.librarySidebarRow()
            }
        }
        .listStyle(.plain)
        .refreshable { await synchronize() }
        .environment(\.defaultMinListRowHeight, 36)
        .listRowSpacing(0)
        .listSectionSpacing(6)
        .font(.subheadline)
        .navigationTitle("Library").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                Menu {
                    ForEach(store.spaces) { item in
                        Button { chooseSpace(item.id) } label: {
                            if item.id == space { Label(item.title, systemImage: "checkmark") } else { Text(item.title) }
                        }
                    }
                    Divider()
                    Button { sheet = .newSpace } label: { Label("New space", systemImage: "plus") }
                } label: {
                    HStack(spacing: 5) { Text(spaceTitle).font(.headline); Image(systemName: "chevron.down").font(.caption2.weight(.bold)) }
                }.accessibilityLabel("Switch space, "+spaceTitle)
            }
            ToolbarItem(placement: .topBarLeading) {
                Button { Task { await synchronize() } } label: {
                    if sync.isSyncing { ProgressView().controlSize(.small) } else { Image(systemName: "arrow.triangle.2.circlepath") }
                }.disabled(sync.isSyncing).accessibilityLabel("Synchronize")
                    .accessibilityValue(sync.recoverySummary)
                    .keyboardShortcut("s",modifiers:[.command,.shift])
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button { sheet = .settings } label: { Image(systemName: "gearshape") }.accessibilityLabel("Settings")
            }
        }
    }

    private func disclosure(_ expanded: Binding<Bool>, label: String) -> some View {
        Button { expanded.wrappedValue.toggle() } label: {
            Image(systemName: expanded.wrappedValue ? "chevron.down" : "chevron.right").font(.caption2.weight(.semibold)).frame(width: 44, height: 44).contentShape(Rectangle())
        }.buttonStyle(.borderless).foregroundStyle(.secondary)
            .accessibilityLabel((expanded.wrappedValue ? "Collapse " : "Expand ") + label)
    }
    private func sidebarNotebook(_ book: LibraryNotebook, _ library: LibraryCatalog) -> some View {
        let count = library.counts[book.id, default:0]
        let progress = offlineProgress[book.id]
        let label = [bookPath(book,library), book.title, noteCount(count), book.shareID.isEmpty ? nil : "Shared",
                     book.readOnly ? "Read only" : nil, progress?.label].compactMap { $0 }.joined(separator:", ")
        return Button { choose(.notebook(book.id)) } label: {
            HStack(spacing:7) {
                bookCover(book,width:14)
                ViewThatFits(in:.horizontal) {
                    HStack(spacing:6) {
                        Text(book.title).fixedSize(horizontal:true,vertical:false)
                        Spacer(minLength:1)
                        if let progress {
                            Image(systemName:progress.complete ? "checkmark.icloud" : progress.running ? "icloud.and.arrow.down" : "exclamationmark.icloud")
                                .font(.caption2).foregroundStyle(.secondary)
                        }
                        if !book.shareID.isEmpty { Image(systemName:"person.2").font(.caption2).foregroundStyle(.secondary) }
                        Text(count,format:.number).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    }
                    Text(book.title).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                        .frame(maxWidth:.infinity,alignment:.leading)
                }
            }.frame(minHeight:36).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityLabel(label)
            .accessibilityAddTraits(scope == .notebook(book.id) ? .isSelected : [])
            .accessibilityIdentifier("library.book." + book.id)
    }

    private func selectionColor(_ filter: LibraryScope) -> some View {
        selectionBackground(!compact && scope == filter)
    }

    private func selectionBackground(_ selected: Bool) -> some View {
        Color.clear.overlay {
            if selected {
                RoundedRectangle(cornerRadius:8)
                    .fill(libraryAccent.opacity(0.13))
                    .overlay(alignment:.leading) { Capsule().fill(libraryAccent).frame(width:3).padding(.vertical,5) }
                    .padding(.horizontal,5).padding(.vertical,1)
            }
        }.allowsHitTesting(false)
    }
    private func sidebarLink(_ title: String, _ icon: String, _ filter: LibraryScope, _ count: Int? = nil,
                             color: Color? = nil) -> some View {
        Button { choose(filter) } label: {
            HStack {
                Label { Text(title).lineLimit(1) } icon: { Image(systemName: icon).foregroundStyle(color ?? libraryAccent) }
                Spacer(minLength: 3)
                if let count { Text("\(count)").font(.caption.monospacedDigit()).foregroundStyle(.secondary) }
            }.frame(minHeight: 36).contentShape(Rectangle())
        }.buttonStyle(.plain).listRowBackground(selectionColor(filter))
            .accessibilityAddTraits(scope == filter ? .isSelected : [])
            .accessibilityIdentifier("library.scope." + String(describing: filter))
    }

    func gallery(_ filter: LibraryScope, _ library: LibraryCatalog) -> some View {
        let books = library.books.filter { filter != .shared || !$0.shareID.isEmpty }
        return ScrollView {
            if books.isEmpty {
                ContentUnavailableView {
                    Label(filter == .shared ? "No shared notebooks" : "No notebooks", systemImage: filter == .shared ? "person.2" : "books.vertical")
                } description: {
                    if filter == .shared { Text("Use a notebook’s Share action to invite someone.") }
                } actions: {
                    if filter == .shared {
                        Button(sync.isConnected ? "Manage invitations" : "Connect to Joplin Server") {
                            sheet = sync.isConnected ? .invitations : .settings
                        }
                    } else { Button("New notebook") { sheet = .newBook(nil) } }
                }.padding(.top, 68)
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 94, maximum: 132), spacing: 8)], alignment: .center, spacing: 14) {
                    ForEach(books) { book in
                        Button { pushCollection(.notebook(book.id)) } label: {
                            VStack(spacing: 4) {
                                bookCover(book, width: 54)
                                Text(book.title).font(.footnote.weight(.medium)).foregroundStyle(.primary).multilineTextAlignment(.center).lineLimit(2)
                                Text(noteCount(library.counts[book.id, default: 0])).font(.caption).foregroundStyle(.secondary)
                            }.frame(maxWidth: .infinity, alignment: .top)
                        }.buttonStyle(.plain).accessibilityElement(children: .combine)
                            .contextMenu { bookActions(book, library) }
                    }
                }.padding(.horizontal, 12).padding(.vertical, 10)
            }
        }
        .scrollBounceBehavior(.always, axes: .vertical)
        .refreshable { await synchronize() }
        .navigationTitle(library.title(filter)).navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .primaryAction) {
            if filter == .shared {
                Button { sheet = sync.isConnected ? .invitations : .settings } label: {
                    Image(systemName:"envelope")
                }.accessibilityLabel(sync.isConnected ? "Manage invitations" : "Connect to Joplin Server")
            } else {
                Button { sheet = .newBook(nil) } label: { Image(systemName: "plus") }.accessibilityLabel("New notebook")
            }
        } }
    }

    func bookCover(_ book: LibraryNotebook, width: CGFloat) -> some View {
        MobileBookCover(style: covers.style(book.id), photo: covers.image(book.id), width: width)
    }
    func displayTitle(_ note: LibraryNote) -> String { (note.isConflict ? "Local conflict · " : (note.shareID.isEmpty ? "" : "Shared · ")) + (note.title.isEmpty ? "Untitled" : note.title) }

    @ViewBuilder private func savedSearchActions(_ item: LibrarySearch) -> some View {
        Button("Rename search", systemImage:"pencil") { sheet = .renameSearch(item) }
        Button("Remove search", role:.destructive) { run { try store.removeSearch(item) } }
    }

    @ViewBuilder private func quickLinks(_ books:[LibraryNotebook], _ searches:[LibrarySearch], _ library:LibraryCatalog) -> some View {
        if !searches.isEmpty {
            Section("Saved searches") {
                ForEach(searches) { item in
                    Button { openSavedSearch(item,fromQuickAccess:true) } label: {
                        VStack(alignment:.leading, spacing:2) {
                            Label(item.name,systemImage:"magnifyingglass")
                            if let target = library.savedScope(item.scope) {
                                Text(library.title(target)).font(.caption).foregroundStyle(.secondary)
                            } else { Text("Scope unavailable").font(.caption).foregroundStyle(.secondary) }
                        }.padding(.vertical,5).frame(minHeight:44)
                    }
                    .contextMenu {
                        savedSearchActions(item)
                    }
                }
            }
        }
        if !books.isEmpty {
            Section("Notebooks") {
                ForEach(books) { book in
                    Button { pushCollection(.notebook(book.id)) } label: {
                        HStack {
                            bookCover(book,width:16)
                            Text(book.title).foregroundStyle(.primary)
                            Spacer()
                            Image(systemName:"chevron.right").font(.caption).foregroundStyle(.secondary)
                        }.frame(minHeight:44).contentShape(Rectangle())
                    }.buttonStyle(.plain).contextMenu { bookActions(book, library) }
                }
            }
        }
    }

    @ViewBuilder private func taskSections(_ notes:[LibraryNote], _ library:LibraryCatalog, _ highlighted:String?) -> some View {
        ForEach(Array(notes.enumerated()),id:\.element.id) { index, note in
            Section {
                ForEach(MobileNoteText.pending(note)) { task in
                    Button {
                        run {
                            try MobileNoteText.complete(task, in:note, store:store)
                            if let edited = store.note(id:note.id), !MobileNoteText.hasToDo(edited) {
                                scrollTarget = adjacentID(to:index,in:notes)
                            }
                        }
                    } label: { Label(task.title,systemImage:"square") }.disabled(note.readOnly)
                }
                Button("Open note") {
                    taskReturn = (note.id, adjacentID(to:index,in:notes))
                    show(note)
                }.contextMenu { noteActions(note, library) }
                    .listRowBackground(selectionBackground(!compact && highlighted == note.id))
                    .accessibilityLabel("Open note, " + displayTitle(note))
            } header: { Text(displayTitle(note)) }
            .id(note.id)
            .onAppear { visibleRows.ids.insert(note.id) }
            .onDisappear { visibleRows.ids.remove(note.id) }
        }
    }

    private func adjacentID(to index:Int, in notes:[LibraryNote]) -> String? {
        if notes.indices.contains(index+1) { return notes[index+1].id }
        return index > 0 ? notes[index-1].id : nil
    }

    func noteList(_ filter: LibraryScope, _ library: LibraryCatalog) -> some View {
        let binding = searchText(for:filter)
        let search = binding.wrappedValue
        let notes = library.notes(filter,query:search,preferences:store.preferences)
        return ScrollViewReader { proxy in
            results(filter,library,notes,search:search)
                .onChange(of:scrollTarget,initial:true) { _, id in
                    guard filter == scope, let id else { return }
                    proxy.scrollTo(id,anchor:.top)
                    scrollTarget = nil
                }
        }
        .searchable(text:binding,isPresented:Binding(get:{ filter == scope && isSearching }, set:{ value in
            if scope == filter { isSearching = value }
        }),placement:.navigationBarDrawer(displayMode:.automatic),prompt:Text("Search " + library.title(filter) + " · " + spaceTitle))
        .safeAreaInset(edge:.top,spacing:0) {
            if !search.isEmpty { filterChips(filter,library,query:search) }
        }
        .navigationTitle(library.title(filter)).navigationBarTitleDisplayMode(.inline)
        .toolbar { listToolbar(filter,library) }
    }

    private func results(_ filter: LibraryScope,_ library:LibraryCatalog,_ notes:[LibraryNote],search:String) -> some View {
        let highlighted = LibraryCatalog.selection(selectedID, in:notes)?.id
        let pinned = notes.filter(\.pinned), regular = notes.filter { !$0.pinned }
        let showShortcuts = filter == .quick && search.isEmpty
        let shortcuts = showShortcuts ? library.books.filter(\.shortcut) : []
        let searches = showShortcuts ? store.searches.filter { $0.spaceId == space } : []
        let hasLinks = !shortcuts.isEmpty || !searches.isEmpty
        return List {
            if hasLinks { quickLinks(shortcuts,searches,library) }
            if filter == .tasks { taskSections(notes,library,highlighted) }
            if filter != .tasks && !pinned.isEmpty { Section("Pinned") { noteRows(pinned, filter, library, highlighted) } }
            if filter != .tasks && !regular.isEmpty {
                if !pinned.isEmpty || hasLinks { Section("Notes") { noteRows(regular, filter, library, highlighted) } }
                else { noteRows(regular, filter, library, highlighted) }
            }
            if filter == .trash && search.isEmpty && !library.trashedBooks.isEmpty {
                Section("Notebooks") {
                    ForEach(library.trashedBooks) { book in
                        HStack {
                            bookCover(book, width: 21); Text(book.title)
                            Spacer()
                            if !book.readOnly && (book.parentID.flatMap { library.byID[$0]?.deletedAt } ?? 0) == 0 {
                                Button("Restore") { run { try store.restoreNotebook(id: book.id) } }.buttonStyle(.borderless)
                            }
                        }
                    }
                }
            }
            if notes.isEmpty && !hasLinks && (filter != .trash || library.trashedBooks.isEmpty || !search.isEmpty) {
                ContentUnavailableView {
                    Label(search.isEmpty ? emptyTitle(filter) : "No matching notes", systemImage: search.isEmpty ? "note.text" : "magnifyingglass")
                } description: {
                    if filter == .quick && search.isEmpty { Text("Star notes or notebooks, or save a search to keep it here.") }
                } actions: {
                    if !search.isEmpty { Button("Clear filters") { clearSearch() } }
                    else if filter == .templates { Button("Choose a note as template") { sheet = .makeTemplate } }
                    else if search.isEmpty && [.all, .tasks].contains(filter) { Button("New note") { newNote(checklist: filter == .tasks) } }
                    else if case .notebook(let id) = filter, search.isEmpty, library.byID[id]?.readOnly == false {
                        Button("New note") { newNote() }
                    }
                }
                .padding(.top, 58)
                .buttonStyle(.borderless)
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
            }
        }
        .listStyle(.plain)
        .listRowSpacing(0)
        .listSectionSpacing(4)
        .environment(\.defaultMinListRowHeight, 40)
        .scrollBounceBehavior(.always, axes: .vertical)
        .refreshable { await synchronize() }
    }

    private func filterChips(_ filter:LibraryScope, _ library:LibraryCatalog, query:String) -> some View {
        let parsed = LibraryQuery(query)
        return ScrollView(.horizontal,showsIndicators:false) {
            HStack(spacing:6) {
                Text(library.title(filter)).font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                ForEach(LibraryQuery.Filter.allCases.filter(parsed.filters.contains),id:\.self) { key in
                    Button { toggleFilter(key) } label: {
                        Label(key.label,systemImage:"xmark.circle.fill").font(.caption.weight(.medium))
                            .padding(.horizontal,9).padding(.vertical,5)
                            .background(libraryAccent.opacity(0.12),in:Capsule())
                            .frame(minHeight:44).contentShape(Rectangle())
                    }.accessibilityLabel("Remove filter, " + key.label)
                }
                Button("Clear") { clearSearch() }.font(.caption.weight(.medium)).frame(minWidth:44,minHeight:44)
            }.padding(.horizontal,14)
        }.background(.bar)
    }

    @ToolbarContentBuilder private func listToolbar(_ filter:LibraryScope, _ library:LibraryCatalog) -> some ToolbarContent {
        ToolbarItem(placement:.principal) { statusTitle(filter,library) }
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                if !query.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {
                    Button("Save search") {
                        run { sheet = .newSearch(space,query,try library.searchScope(filter)) }
                    }
                }
                listActions(filter, library)
            } label: { Image(systemName: "ellipsis.circle") }.accessibilityLabel("List options").accessibilityIdentifier("library.listOptions")
        }
        ToolbarItem(placement: .primaryAction) {
            if filter == .trash {
                Button("Empty Trash", role: .destructive) {
                    pendingPurge = store.trashSelection(space: space)
                }
                .disabled(!query.isEmpty || (library.trash.isEmpty && library.trashedBooks.isEmpty))
                .accessibilityIdentifier("library.emptyTrash")
            } else if filter == .templates {
                Button { sheet = .makeTemplate } label: { Image(systemName: "plus") }.accessibilityLabel("Add template")
            } else {
                Button { newNote(checklist: filter == .tasks) } label: { Image(systemName: "square.and.pencil") }
                    .accessibilityLabel("New note").accessibilityIdentifier("library.newNote").keyboardShortcut("n", modifiers: .command)
                    .disabled({ if case .notebook(let id) = filter { library.byID[id]?.readOnly != false } else { false } }())
            }
        }
    }

    // A fixed navigation title keeps the list still when sync or pin state changes.
    private func statusTitle(_ filter:LibraryScope, _ library:LibraryCatalog) -> some View {
        let progress: OfflineProgress? = {
            if case .notebook(let id) = filter, library.byID[id] != nil { return offlineProgress[id] }
            return nil
        }()
        let attention = sync.localWriteFailed || sync.lastError != nil || sync.requiresEncryptionPassword ||
            !sync.pausedItems.isEmpty || store.syncIssues > 0 || sync.compatibilityNotice != nil
        let status: String = {
            if sync.localWriteFailed { return "Local save failed" }
            if sync.isSyncing { return "Syncing…" }
            if sync.requiresEncryptionPassword { return "Unlock sync" }
            if sync.waitingForWifi { return "Waiting for Wi-Fi" }
            if sync.lastError != nil { return store.waitingCount > 0 ? "Upload paused" : "Sync paused" }
            if !sync.pausedItems.isEmpty { return "Needs attention" }
            if store.syncIssues > 0 { return "Review conflicts" }
            if sync.compatibilityNotice != nil { return "Review keys" }
            if let progress, !progress.complete { return "\(progress.ready)/\(progress.total) offline" }
            if !sync.isConnected { return "On device" }
            if store.waitingCount > 0 { return "\(store.waitingCount) pending" }
            if sync.lastSuccessfulSync != nil { return "Synced" }
            return "Sync status"
        }()
        return Menu {
            Button { sheet = .recovery } label: { Label(sync.recoverySummary,systemImage:"icloud") }
            if let progress {
                Button { refreshPins() } label: { Label(progress.label,systemImage:"icloud.and.arrow.down") }
                    .disabled(progress.complete || progress.running)
            }
        } label: {
            VStack(spacing:1) {
                Text(library.title(filter)).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                HStack(spacing:3) {
                    Image(systemName:attention ? "exclamationmark.icloud" : "icloud")
                    Text(status)
                }.font(.caption2).foregroundStyle(attention ? libraryAccent : Color.secondary)
            }.lineLimit(1).dynamicTypeSize(...DynamicTypeSize.xLarge).frame(minHeight:44)
        }.accessibilityLabel(library.title(filter) + ", " + sync.recoverySummary + (progress.map { ", " + $0.label } ?? ""))
    }

    private func emptyTitle(_ filter: LibraryScope) -> String {
        switch filter {
        case .trash: return "Trash is empty"
        case .tasks: return "No open tasks"
        case .quick: return "Quick Access is empty"
        case .templates: return "No templates"
        default: return "No notes yet"
        }
    }

    private func noteButton(_ note: LibraryNote, _ filter:LibraryScope, _ library:LibraryCatalog, _ highlighted:String?) -> some View {
        let match = LibraryQuery(query).excerpt(in:note,tags:note.tagIDs.compactMap { library.tagNames[$0] },filenames:library.filenames(note))
        let preview = !match.isEmpty ? match : store.preferences.showPreview ? MobileNoteText.preview(note) : ""
        let notebook = library.byID[note.notebookID]
        let fullPath = notebook.map { bookPath($0,library) + " › " + $0.title }
        let subtitle = !match.isEmpty || filter == .notebook(note.notebookID) ? nil : notebook?.title
        let created = store.preferences.sortRule(for:library.sortKey(filter)).sort == .created
        let time = created ? note.createdAt : note.updatedAt
        let date: Date? = time > 0 ? Date(timeIntervalSince1970:Double(time)/1000) : nil
        let stamp = date.map { (created ? "Created " : "Edited ") + $0.formatted(date:.abbreviated,time:.shortened) }
        let labels: [String] = [displayTitle(note), note.pinned ? "Pinned" : "", note.shortcut ? "Starred" : "", preview,
                                fullPath ?? "", stamp ?? "", note.readOnly ? "Read only" : ""]
        let selected = !compact && highlighted == note.id
        return Button { show(note) } label: {
            MobileNoteRow(note:note,preview:preview,book:subtitle,compact:!store.preferences.showPreview && match.isEmpty,date:date)
                .frame(maxWidth:.infinity,alignment:.leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityLabel(labels.filter { !$0.isEmpty }.joined(separator:", "))
        .accessibilityIdentifier("library.note." + note.id)
        .listRowInsets(EdgeInsets(top:0,leading:16,bottom:0,trailing:14))
        .listRowSeparator(.hidden)
        .listRowBackground(selectionBackground(selected))
        .id(note.id)
        .onAppear { visibleRows.ids.insert(note.id) }
        .onDisappear { visibleRows.ids.remove(note.id) }
    }

    private func noteRows(_ notes: [LibraryNote], _ filter: LibraryScope, _ library: LibraryCatalog, _ highlighted: String?) -> some View {
        ForEach(notes) { note in
            noteButton(note, filter, library, highlighted)
            .contextMenu { noteActions(note, library) }
            .swipeActions(edge: .leading, allowsFullSwipe: false) {
                if filter == .templates {
                    Button { sheet = .useTemplate(note.id) } label: { Label("Use template", systemImage: "doc.badge.plus") }.tint(.blue)
                } else if note.deletedAt == 0 {
                    Button { run { try store.setNoteShortcut(id: note.id, !note.shortcut) } } label: {
                        Label(note.shortcut ? "Unstar" : "Star", systemImage: note.shortcut ? "star.slash" : "star")
                    }.tint(.orange)
                    Button { run { try store.setNotePinned(id: note.id, !note.pinned) } } label: {
                        Label(note.pinned ? "Unpin" : "Pin", systemImage: note.pinned ? "pin.slash" : "pin")
                    }.tint(.blue)
                }
            }
            .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                if canManageTrash(note) {
                    if filter == .trash {
                        if library.byID[note.notebookID]?.deletedAt == 0 {
                            Button("Restore") { run { try store.restoreNote(id: note.id) } }.tint(.green)
                        }
                    } else {
                        Button(role: .destructive) { trashRequest = .note(note.id) } label: { Label("Trash", systemImage: "trash") }
                    }
                }
            }
        }
    }
}

private struct MobileNoteRow: View {
    let note: LibraryNote
    let preview: String
    let book: String?
    let compact: Bool
    let date: Date?
    @Environment(\.dynamicTypeSize) private var typeSize

    private var title: some View {
        Text(note.title.isEmpty ? "Untitled" : note.title)
            .font(.subheadline.weight(.medium)).lineLimit(typeSize.isAccessibilitySize ? nil : 1)
    }

    @ViewBuilder private var badges: some View {
        if note.isConflict { Image(systemName:"exclamationmark.triangle").foregroundStyle(.orange) }
        else if note.readOnly { Image(systemName:"lock").foregroundStyle(.secondary) }
        else if !note.shareID.isEmpty { Image(systemName:"person.2").foregroundStyle(.secondary) }
        if note.shortcut { Image(systemName:"star.fill").foregroundStyle(.orange) }
    }

    @ViewBuilder private var dateLabel: some View {
        if let date {
            if Calendar.current.isDateInToday(date) {
                Text(date,style:.time)
            } else if Calendar.current.isDate(date,equalTo:.now,toGranularity:.year) {
                Text(date,format:.dateTime.month(.abbreviated).day())
            } else { Text(date,style:.date) }
        }
    }

    var body: some View {
        VStack(alignment:.leading,spacing:2) {
            if typeSize.isAccessibilitySize {
                title
                HStack { badges; dateLabel }.font(.caption).foregroundStyle(.secondary)
            } else {
                ViewThatFits(in:.horizontal) {
                    HStack(spacing:6) {
                        title.fixedSize(horizontal:true,vertical:false)
                        Spacer(minLength:2)
                        badges
                        dateLabel.foregroundStyle(.secondary)
                    }
                    HStack(spacing:6) {
                        title
                        Spacer(minLength:0)
                        badges
                    }
                }.font(.caption)
            }
            if !compact || typeSize.isAccessibilitySize {
                HStack(spacing:5) {
                    if let book {
                        Text(book).font(.caption.weight(.medium)).lineLimit(typeSize.isAccessibilitySize ? nil : 1).truncationMode(.middle)
                            .frame(maxWidth: preview.isEmpty || typeSize.isAccessibilitySize ? nil : 108, alignment: .leading)
                        if !preview.isEmpty { Text("·") }
                    }
                    if !preview.isEmpty { Text(preview).lineLimit(typeSize.isAccessibilitySize ? 3 : 1) }
                }.font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, compact ? 3 : 6)
        .frame(minHeight: compact ? 44 : 48, alignment: .leading)
    }
}
