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
    func librarySidebarRow<Background: View>(leading: CGFloat = 14, background: Background = Color.clear) -> some View {
        listRowInsets(EdgeInsets(top: 0, leading: leading, bottom: 0, trailing: 14))
            .listRowSeparator(.hidden)
            .listRowBackground(background)
    }
}

extension LibraryView {
    private var treeStep: CGFloat { notebookTree == .classic ? 7 : compact ? 19 : 14 }
    private var shortcutIndent: CGFloat { notebookTree == .classic ? 15 : treeStep }
    private var sidebarTint: Color { notebookTree.tint(family: 0, accent: libraryAccent) }

    private func sidebarSelected(_ filter: LibraryScope) -> Bool {
        scope == filter && !compact
    }

    @ViewBuilder private func sidebarIcon(_ name: String, color: Color, selected: Bool = false) -> some View {
        let symbol = Image(systemName: name)
        switch notebookTree {
        case .classic: symbol.foregroundStyle(color)
        case .premium: symbol.font(.title3).frame(width: 25).foregroundStyle(color)
        case .native: symbol.foregroundStyle(selected ? Color.white : color)
        case .minimal, .explorer: symbol.foregroundStyle(.secondary).frame(width: 19)
        case .color:
            symbol.foregroundStyle(sidebarTint).frame(width: 29, height: 29)
                .background(sidebarTint.opacity(0.14), in: RoundedRectangle(cornerRadius: 8))
        }
    }

    func sidebar(_ library: LibraryCatalog) -> some View {
        List {
            Section {
                sidebarLink("All Notes", "doc.on.doc", .all, library.active.count).librarySidebarRow(background: selectionColor(.all))
                sidebarLink("To-do", "checklist", .tasks, nil, color: .red).librarySidebarRow(background: selectionColor(.tasks))
                Button { sheet = .newSearch(space,"",nil) } label: {
                    HStack { Label("Smart notebooks",systemImage:"folder.badge.gearshape"); Spacer(); Image(systemName:"plus") }
                }.librarySidebarRow()
                    ForEach(store.searches.filter { $0.spaceId == space }) { saved in
                        Button { openSavedSearch(saved) } label: {
                            HStack {
                                Label { Text(saved.name).lineLimit(1) } icon: { sidebarIcon("magnifyingglass", color: libraryAccent) }
                                Spacer()
                                if let target = library.savedScope(saved.scope) {
                                    Text(String(library.notes(target,query:saved.query,preferences:store.preferences).count)).font(.caption).foregroundStyle(.secondary)
                                }
                            }
                                .padding(.leading, shortcutIndent)
                                .frame(maxWidth: .infinity, minHeight: notebookTree.height, alignment: .leading).contentShape(Rectangle())
                        }.librarySidebarRow().contextMenu {
                            savedSearchActions(saved)
                        }
                    }
                HStack(spacing: 0) {
                    sidebarLink("Quick Access", "star", .quick, nil, color: .orange)
                    disclosure($showQuick, label: "Quick Access")
                }.librarySidebarRow(background: selectionColor(.quick))
                if showQuick {
                    ForEach(library.books.filter(\.shortcut)) { book in
                        Button { choose(.notebook(book.id)) } label: {
                            Label { Text(book.title).lineLimit(1) } icon: {
                                if notebookTree == .classic || notebookTree == .premium {
                                    bookCover(book, width: notebookTree == .premium ? 25 : 14)
                                } else { sidebarIcon("book.closed", color: .blue) }
                             }
                                .padding(.leading, shortcutIndent)
                                .frame(maxWidth: .infinity, minHeight: notebookTree.height, alignment: .leading).contentShape(Rectangle())
                        }.buttonStyle(.plain).librarySidebarRow()
                            .contextMenu { bookActions(book, library) }
                    }
                    ForEach(library.active.filter(\.shortcut).sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }.prefix(6)) { note in
                        Button { show(note, scope: .quick) } label: {
                            HStack(spacing:5) {
                                if note.pinned { NotePin() }
                                Text(displayTitle(note)).lineLimit(1)
                            }
                                .padding(.leading, shortcutIndent)
                                .frame(maxWidth: .infinity, minHeight: notebookTree.height, alignment: .leading).contentShape(Rectangle())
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
                }.librarySidebarRow(background: selectionColor(.shelf))
                if showBooks {
                    ForEach(library.rows(expanded: bookExpansion.ids), id: \.book.id) { row in
                        treeRow(row,library)
                    }
                    if !compact, notebookTree == .explorer, case .notebook(let id) = scope,
                       let book = library.books.first(where: { $0.id == id }) {
                        Text(bookPath(book,library) + " › " + book.title)
                            .font(.caption).foregroundStyle(.secondary)
                            .padding(.vertical,6).librarySidebarRow()
                    }
                }
                sidebarLink("Shared Notebooks", "person.2", .shared).librarySidebarRow(background: selectionColor(.shared))
            }
            Section {
                Button { showTags.toggle() } label: {
                    HStack {
                        Label { Text("Tags") } icon: { sidebarIcon("number", color: .primary) }; Spacer()
                        Image(systemName: showTags ? "chevron.down" : "chevron.right").font(.caption2)
                    }.frame(minHeight: notebookTree.height).contentShape(Rectangle())
                }.buttonStyle(.plain).librarySidebarRow()
                if showTags {
                    if library.tags.isEmpty {
                        Text("No tags in this space").font(.footnote).foregroundStyle(.secondary).padding(.leading, 24).librarySidebarRow()
                    }
                    ForEach(library.ordered(library.tags.filter { library.shown($0.id) }, key:"labels."+space)) { tag in
                        sidebarLink(tag.title, "number", .tag(tag.id), nil, color: .secondary).padding(.leading, notebookTree == .classic ? 16 : treeStep).librarySidebarRow(background: selectionColor(.tag(tag.id)))
                    }
                }
                sidebarLink("Templates", "square.on.square", .templates).librarySidebarRow(background: selectionColor(.templates))
                sidebarLink("Trash", "trash", .trash).librarySidebarRow(background: selectionColor(.trash))
            }
            if store.hasProtectedItems && !store.isUnlocked {
                Button { unlock() } label: { Label("Unlock protected items", systemImage: "lock.open") }.librarySidebarRow()
            }
        }
        .listStyle(.plain)
        .workspaceSurface(workspaceTheme)
        .refreshable { await synchronize() }
        .environment(\.defaultMinListRowHeight, 36)
        .listRowSpacing(notebookTree == .classic ? (workspaceTheme == .studio ? 7 : workspaceTheme == .blueprint ? 5 : 0) : 0)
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
            ToolbarItemGroup(placement: .topBarTrailing) {
                Menu {
                    sidebarActions
                } label: { Image(systemName: "ellipsis.circle") }
                    .accessibilityLabel("Library actions")
                    .accessibilityIdentifier("library.actions")
                Button { sheet = .settings } label: { Image(systemName: "gearshape") }.accessibilityLabel("Settings")
            }
        }
    }

    @ViewBuilder private var sidebarActions: some View {
        Button { sheet = .organizeSidebar } label: { Label("Organize sidebar", systemImage:"slider.horizontal.3") }
        Button { sheet = .manageTags } label: { Label("Manage tags", systemImage:"tag") }
    }

    private func disclosure(_ expanded: Binding<Bool>, label: String) -> some View {
        Button { expanded.wrappedValue.toggle() } label: {
            Image(systemName: expanded.wrappedValue ? "chevron.down" : "chevron.right").font(.caption2.weight(.semibold)).frame(width: 44, height: 44).contentShape(Rectangle())
        }.buttonStyle(.borderless).foregroundStyle(.secondary)
            .accessibilityLabel((expanded.wrappedValue ? "Collapse " : "Expand ") + label)
    }
    private func treeRow(_ row: LibraryCatalog.TreeRow, _ library: LibraryCatalog) -> some View {
        let book = row.book
        let selected = sidebarSelected(.notebook(book.id))
        let collapsed = !bookExpansion.ids.contains(book.id)
        let onPath: Bool = {
            guard !compact, notebookTree == .explorer, case .notebook(let id) = scope else { return false }
            return library.nestedUnder(id,parent:book.id)
        }()
        let step = treeStep
        let indent = CGFloat(min(row.depth,4)) * step
        let tint = notebookTree.tint(family:row.family,accent:libraryAccent)
        let expand = Button {
            bookExpansion.toggle(book.id, in: library)
        } label: {
            Image(systemName:collapsed ? "chevron.right" : "chevron.down")
                .font(.caption2.weight(.semibold)).frame(width:44,height:44).contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityLabel((collapsed ? "Expand " : "Collapse ") + book.title)
        let count = library.counts[book.id, default:0]
        let progress = offlineProgress[book.id]
        let label = [bookPath(book,library), book.title, noteCount(count), book.shareID.isEmpty ? nil : "Shared",
                     book.readOnly ? "Read only" : nil, progress?.label].compactMap { $0 }.joined(separator:", ")
        return HStack(spacing:0) {
            if notebookTree != .classic {
                if row.hasChildren { expand }
                else { Color.clear.frame(width:44,height:1).accessibilityHidden(true) }
            }
            Button { choose(.notebook(book.id)) } label: {
                HStack(spacing:7) {
                    treeIcon(row,tint:tint,selected:selected)
                    ViewThatFits(in:.horizontal) {
                        HStack(spacing:6) {
                            Text(book.title).fixedSize(horizontal:true,vertical:false)
                            Spacer(minLength:1)
                            if let progress {
                                Image(systemName:progress.complete ? "checkmark.icloud" : progress.running ? "icloud.and.arrow.down" : "exclamationmark.icloud")
                                    .font(.caption2).foregroundStyle(.secondary)
                            }
                            if !book.shareID.isEmpty { Image(systemName:"person.2").font(.caption2).foregroundStyle(.secondary) }
                            sidebarCount(count, tint: tint, selected: selected)
                        }
                        Text(book.title).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                            .frame(maxWidth:.infinity,alignment:.leading)
                    }
                    .fontWeight(notebookTree != .classic && (row.hasChildren || selected) ? .semibold : nil)
                }
                .frame(minHeight:notebookTree.height).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel(label)
                .accessibilityAddTraits(selected ? .isSelected : [])
                .accessibilityIdentifier("library.book." + book.id)
            if notebookTree == .classic && row.hasChildren { expand }
        }
        .foregroundStyle(notebookTree == .native && selected ? Color.white : onPath || (notebookTree == .color && selected) ? tint : .primary)
        .padding(.leading,indent)
        .background { treeGuides(row,step:step,tint:tint,onPath:onPath) }
        .librarySidebarRow(leading: notebookTree == .classic ? 14 : 5, background: treeBackground(selected, tint: tint))
        .contextMenu { bookActions(book, library) }
        .swipeActions(edge:.trailing,allowsFullSwipe:false) { deleteNotebookButton(book) }
    }

    @ViewBuilder private func treeIcon(_ row: LibraryCatalog.TreeRow, tint: Color, selected: Bool) -> some View {
        switch notebookTree {
        case .classic, .premium:
            bookCover(row.book,width:notebookTree == .premium ? 25 : 14)
        case .native:
            Image(systemName:"folder.fill").foregroundStyle(selected ? Color.white : .blue)
        case .color:
            Image(systemName:row.hasChildren ? "books.vertical" : "book.closed")
                .font(.subheadline).foregroundStyle(tint)
                .frame(width:29,height:29).background(tint.opacity(0.14),in:RoundedRectangle(cornerRadius:8))
        case .explorer, .minimal:
            Image(systemName:row.hasChildren ? "folder" : notebookTree == .explorer ? "doc.text" : "book.closed")
                .foregroundStyle(.secondary).frame(width:19)
        }
    }

    @ViewBuilder private func treeBackground(_ selected:Bool, tint:Color) -> some View {
        if notebookTree == .classic { selectionBackground(selected) }
        else {
            let radius:CGFloat = notebookTree == .explorer ? 4 : 10
            Color.clear.overlay {
                if selected {
                    RoundedRectangle(cornerRadius:radius)
                        .fill(notebookTree == .native ? tint : tint.opacity(0.15))
                        .overlay(alignment:.leading) {
                            if notebookTree == .explorer { Capsule().fill(tint).frame(width:3) }
                        }
                        .padding(.horizontal,5).padding(.vertical,1)
                }
            }.allowsHitTesting(false)
        }
    }

    @ViewBuilder private func treeGuides(_ row: LibraryCatalog.TreeRow, step:CGFloat, tint:Color, onPath:Bool) -> some View {
        if notebookTree == .explorer || notebookTree == .minimal || notebookTree == .color {
            let colored = notebookTree == .color
            let ink = colored || onPath ? tint.opacity(onPath ? 0.8 : 0.4) : Color.secondary.opacity(0.35)
            Canvas { context,size in
                var lines = Path()
                for (index,more) in row.guides.enumerated() {
                    let tip = index == row.guides.count-1
                    guard tip || more else { continue }
                    let x = 22 + CGFloat(index)*step
                    lines.move(to:CGPoint(x:x,y:0))
                    lines.addLine(to:CGPoint(x:x,y:more ? size.height : size.height/2))
                    if tip && !colored {
                        lines.move(to:CGPoint(x:x,y:size.height/2))
                        lines.addLine(to:CGPoint(x:x+step*0.54,y:size.height/2))
                    }
                }
                context.stroke(lines,with:.color(ink),lineWidth:colored ? 2 : 1)
            }.allowsHitTesting(false).accessibilityHidden(true)
        }
    }

    @ViewBuilder private func sidebarCount(_ count: Int, tint: Color, selected: Bool) -> some View {
        if notebookTree != .minimal {
            Text(count,format:.number).font(.caption.monospacedDigit())
                .foregroundStyle(notebookTree == .color ? tint : notebookTree == .native && selected ? Color.white : .secondary)
                .padding(.horizontal,notebookTree == .color ? 7 : 0)
                .padding(.vertical,notebookTree == .color ? 3 : 0)
                .background(notebookTree == .color ? tint.opacity(0.13) : .clear,in:Capsule())
        }
    }

    private func selectionColor(_ filter: LibraryScope) -> some View {
        treeBackground(sidebarSelected(filter), tint: sidebarTint)
    }

    private func selectionBackground(_ selected: Bool) -> some View {
        Color.clear.overlay {
            if selected {
                RoundedRectangle(cornerRadius:workspaceTheme.radius)
                    .fill(libraryAccent.opacity(0.13))
                    .overlay(alignment:.leading) { Capsule().fill(libraryAccent).frame(width:3).padding(.vertical,5) }
                    .padding(.horizontal,5).padding(.vertical,1)
            }
        }.allowsHitTesting(false)
    }
    private func sidebarLink(_ title: String, _ icon: String, _ filter: LibraryScope, _ count: Int? = nil,
                             color: Color? = nil) -> some View {
        let selected = sidebarSelected(filter)
        return Button { choose(filter) } label: {
            HStack {
                Label { Text(title).lineLimit(1) } icon: {
                    sidebarIcon(icon, color: color ?? libraryAccent, selected: selected)
                }
                .fontWeight(notebookTree != .classic && (selected || filter == .quick || filter == .shelf || filter == .all) ? .semibold : nil)
                .foregroundStyle(selected && notebookTree == .native ? Color.white : selected && notebookTree == .color ? sidebarTint : .primary)
                Spacer(minLength: 3)
                if let count { sidebarCount(count, tint: sidebarTint, selected: selected) }
            }.frame(minHeight: notebookTree.height).contentShape(Rectangle())
        }.buttonStyle(.plain)
            .accessibilityAddTraits(selected ? .isSelected : [])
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
        .workspaceSurface(workspaceTheme)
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
        Button("Edit smart notebook", systemImage:"pencil") { sheet = .renameSearch(item) }
        Button("Remove smart notebook", role:.destructive) { run { try store.removeSearch(item) } }
    }

    @ViewBuilder private func quickLinks(_ books:[LibraryNotebook], _ searches:[LibrarySearch], _ library:LibraryCatalog) -> some View {
        if !searches.isEmpty {
            Section("Smart notebooks") {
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
            if typeSize.isAccessibilitySize {
                statusTitle(filter,library).padding(.horizontal).background(.bar)
            }
            if !search.isEmpty { filterChips(filter,library,query:search) }
        }
        .navigationTitle(library.title(filter)).navigationBarTitleDisplayMode(.inline)
        .toolbar { listToolbar(filter,library,notes) }
    }

    private func subnotebookSection(_ books: [LibraryNotebook], library: LibraryCatalog) -> some View {
        Section {
            ForEach(books) { book in
                let count = library.counts[book.id, default:0]
                Button { pushCollection(.notebook(book.id)) } label: {
                    HStack(spacing:10) {
                        bookCover(book,width:21)
                        Text(book.title).font(.body.weight(.medium)).multilineTextAlignment(.leading)
                            .fixedSize(horizontal:false,vertical:true)
                        Spacer(minLength:4)
                        if !book.shareID.isEmpty { Image(systemName:"person.2").foregroundStyle(.secondary) }
                        Text(count.formatted()).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                        Image(systemName:"chevron.right").font(.caption).foregroundStyle(.secondary)
                    }.padding(.vertical,5).frame(minHeight:44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(book.title).accessibilityValue(noteCount(count))
                .accessibilityIdentifier("library.subnotebook."+book.id)
                .contextMenu { bookActions(book,library) }
                .listRowInsets(EdgeInsets(top:0,leading:14,bottom:0,trailing:14))
                .listRowBackground(Color.clear)
            }
        }
    }

    private func results(_ filter: LibraryScope,_ library:LibraryCatalog,_ notes:[LibraryNote],search:String) -> some View {
        let highlighted = LibraryCatalog.selection(selectedID, in:notes)?.id
        let showShortcuts = filter == .quick && search.isEmpty
        let shortcuts = showShortcuts ? library.books.filter(\.shortcut) : []
        let searches = showShortcuts ? store.searches.filter { $0.spaceId == space } : []
        let children: [LibraryNotebook]
        if case .notebook(let parent) = filter, search.isEmpty, !collapsedSubnotebooks.contains(parent) {
            children = library.subnotebooks(in:filter)
        } else { children = [] }
        let hasLinks = !shortcuts.isEmpty || !searches.isEmpty
        return List {
            if !children.isEmpty {
                subnotebookSection(children,library:library)
            }
            if hasLinks { quickLinks(shortcuts,searches,library) }
            if filter == .tasks { taskSections(notes,library,highlighted) }
            else if !notes.isEmpty {
                if case .notebook = filter { Section { noteRows(notes, filter, library, highlighted) } }
                else if hasLinks { Section("Notes") { noteRows(notes, filter, library, highlighted) } }
                else { noteRows(notes, filter, library, highlighted) }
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
            if notes.isEmpty && children.isEmpty && !hasLinks && (filter != .trash || library.trashedBooks.isEmpty || !search.isEmpty) {
                ContentUnavailableView {
                    Label(search.isEmpty ? emptyTitle(filter) : "No matching notes", systemImage: search.isEmpty ? "note.text" : "magnifyingglass")
                } description: {
                    if filter == .quick && search.isEmpty { Text("Star notes or notebooks, or save a search to keep it here.") }
                } actions: {
                    if !search.isEmpty {
                        if ![.all,.templates,.trash].contains(filter) {
                            Button("Search all notes in " + spaceTitle) { widenSearch() }
                        }
                        Button(LibraryQuery(search).words.isEmpty ? "Clear filters" : "Clear search") { clearSearch() }
                    }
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
        .workspaceSurface(workspaceTheme)
        .listRowSpacing(workspaceTheme == .studio ? 7 : workspaceTheme == .blueprint ? 5 : 0)
        .listSectionSpacing(children.isEmpty ? 4 : 12)
        .environment(\.defaultMinListRowHeight, 40)
        .scrollBounceBehavior(.always, axes: .vertical)
        .refreshable { await synchronize() }
    }

    private func filterChips(_ filter:LibraryScope, _ library:LibraryCatalog, query:String) -> some View {
        let parsed = LibraryQuery(query)
        return ScrollView(.horizontal,showsIndicators:false) {
            HStack(spacing:6) {
                if let previous = originalSearch, filter == .all {
                    Button { restoreSearchScope() } label: {
                        Label(library.title(previous.filter),systemImage:"arrow.uturn.backward").frame(minHeight:44)
                    }
                }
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

    @ToolbarContentBuilder private func listToolbar(_ filter:LibraryScope, _ library:LibraryCatalog, _ notes:[LibraryNote]) -> some ToolbarContent {
        if !typeSize.isAccessibilitySize {
            ToolbarItem(placement:.principal) { statusTitle(filter,library) }
        }
        ToolbarItem(placement: .topBarTrailing) {
            Menu {
                if !query.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {
                    Button("Save as smart notebook") {
                        run { sheet = .newSearch(space,query,try library.searchScope(filter)) }
                    }
                }
                listActions(filter, library, notes)
                if compact { Section { sidebarActions } }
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
                    .contextMenu { captureChoices }
                    .disabled({ if case .notebook(let id) = filter { library.byID[id]?.readOnly != false } else { false } }())
            }
        }
    }

    private func ancestors(_ id:String, _ library:LibraryCatalog) -> [LibraryNotebook] {
        var seen = Set([id]), result = [LibraryNotebook]()
        var next = library.byID[id]?.parentID
        while let key = next, seen.insert(key).inserted, let book = library.byID[key], !book.locked {
            result.append(book)
            next = book.parentID
        }
        return result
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
            if sync.needsSignIn { return "Sign in again" }
            if sync.isSyncing { return "Syncing…" }
            if sync.requiresEncryptionPassword { return "Unlock sync" }
            if sync.waitingForWifi { return "Waiting for Wi-Fi" }
            if sync.lastError != nil { return store.waitingCount > 0 ? "Upload paused" : "Sync paused" }
            if !sync.pausedItems.isEmpty { return "Needs attention" }
            if store.syncIssues > 0 { return "Review conflicts" }
            if sync.compatibilityNotice != nil { return "Review keys" }
            if let progress, !progress.complete { return "\(progress.ready)/\(progress.total) offline" }
            if !sync.isConnected { return "Sync off" }
            if store.waitingCount > 0 { return "\(store.waitingCount) pending" }
            if let date = sync.lastSuccessfulSync { return "Synced " + date.formatted(date:.omitted,time:.shortened) }
            return "Sync status"
        }()
        return Menu {
            if case .notebook(let id) = filter {
                ForEach(ancestors(id,library)) { parent in
                    Button { choose(.notebook(parent.id)) } label: { Label(parent.title,systemImage:"folder") }
                }
            }
            Button { sheet = .recovery } label: { Label(sync.recoverySummary,systemImage:"icloud") }
            if let progress {
                Button { refreshPins() } label: { Label(progress.label,systemImage:"icloud.and.arrow.down") }
                    .disabled(progress.complete || progress.running)
            }
        } label: {
            VStack(spacing:1) {
                HStack(spacing:4) {
                    Text(library.title(filter)).font(.subheadline.weight(.semibold)).foregroundStyle(.primary)
                    Image(systemName:"chevron.down").font(.caption2).accessibilityHidden(true)
                }
                HStack(spacing:3) {
                    Image(systemName:attention ? "exclamationmark.icloud" : "icloud")
                    Text(status)
                }.font(.caption2).foregroundStyle(attention ? libraryAccent : Color.secondary)
            }.lineLimit(typeSize.isAccessibilitySize ? nil : 1).frame(minHeight:44)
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

    @ViewBuilder private func noteSurface(_ selected: Bool) -> some View {
        if workspaceTheme == .classic {
            selectionBackground(selected)
        } else {
            let card = workspaceTheme == .studio || workspaceTheme == .blueprint
            let shape = RoundedRectangle(cornerRadius: workspaceTheme.radius)
            shape.fill(workspaceTheme.paper)
                .overlay { if selected { shape.fill(libraryAccent.opacity(0.14)) } }
                .overlay {
                    if card {
                        shape.strokeBorder(selected ? libraryAccent : workspaceTheme.mark.opacity(workspaceTheme == .studio ? 0.12 : 0.7),
                                           lineWidth:selected ? 2 : 1)
                    }
                }
                .overlay(alignment:.bottom) {
                    if !card {
                        Rectangle().fill(workspaceTheme == .editorial ? Color.primary : workspaceTheme.mark.opacity(0.28))
                            .frame(height:1).padding(.horizontal,12)
                    }
                }
                .overlay(alignment:.leading) {
                    if selected && !card { Rectangle().fill(libraryAccent).frame(width:4) }
                }
                .padding(.horizontal,card ? 7 : 0)
                .allowsHitTesting(false)
        }
    }

    private func noteButton(_ note: LibraryNote, _ filter:LibraryScope, _ library:LibraryCatalog, _ highlighted:String?) -> some View {
        let parsed = LibraryQuery(query)
        let match = parsed.excerpt(in:note,tags:note.tagIDs.compactMap { library.tagNames[$0] },filenames:library.filenames(note))
        let base = match.isEmpty && store.preferences.showPreview ? MobileNoteText.preview(note) : ""
        let photo = !base.isEmpty && !note.locked && (note.body.localizedCaseInsensitiveContains("<img") || note.body.contains("!["))
        let preview = !match.isEmpty ? match : photo && !base.isEmpty && base != "Image attachment" ? "Image · " + base : base
        let notebook = library.byID[note.notebookID]
        let fullPath = notebook.map { bookPath($0,library) + " › " + $0.title }
        let subtitle = !match.isEmpty || filter == .notebook(note.notebookID) ? nil : notebook?.title
        let created = store.preferences.sortRule(for:library.sortKey(filter)).sort == .created
        let time = created ? note.createdAt : note.editedAt
        let date: Date? = time > 0 ? Date(timeIntervalSince1970:Double(time)/1000) : nil
        let stamp = date.map { (created ? "Created " : "Edited ") + $0.formatted(date:.abbreviated,time:.shortened) }
        let labels: [String] = [displayTitle(note), note.pinned ? "Pinned" : "", note.shortcut ? "Starred" : "", preview,
                                fullPath ?? "", stamp ?? "", note.readOnly ? "Read only" : ""]
        let selected = !compact && highlighted == note.id
        return Button { show(note) } label: {
            MobileNoteRow(theme:workspaceTheme,note:note,preview:preview,terms:parsed.words,book:subtitle,compact:!store.preferences.showPreview && match.isEmpty,date:date)
                .frame(maxWidth:.infinity,alignment:.leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityLabel(labels.filter { !$0.isEmpty }.joined(separator:", "))
        .accessibilityIdentifier("library.note." + note.id)
        .listRowInsets(EdgeInsets(top:0,leading:16,bottom:0,trailing:14))
        .listRowSeparator(.hidden)
        .listRowBackground(noteSurface(selected))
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
                if store.canMoveNote(note) {
                    Button("Move", systemImage: "folder") { sheet = .moveNote(note.id) }.tint(.blue)
                }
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

struct NotePin: View {
    var body: some View {
        Image(systemName:"pin.fill").font(.subheadline).foregroundStyle(Color.accentColor)
            .rotationEffect(.degrees(38)).accessibilityLabel("Pinned")
    }
}

private struct MobileNoteRow: View {
    let theme: WorkspaceTheme
    let note: LibraryNote
    let preview: String
    let terms: [String]
    private func marked(_ text:String) -> Text {
        var value = AttributedString(text)
        for word in terms where !word.isEmpty {
            if let range = value.range(of:word, options:[.caseInsensitive,.diacriticInsensitive]) {
                value[range].backgroundColor = Color.yellow.opacity(0.32)
            }
        }
        return Text(value)
    }
    let book: String?
    let compact: Bool
    let date: Date?
    @Environment(\.dynamicTypeSize) private var typeSize

    private var pinnedTitle: some View {
        HStack(alignment:.firstTextBaseline,spacing:5) {
            if note.pinned { NotePin() }
            marked(note.title.isEmpty ? "Untitled" : note.title)
        }
    }

    private var title: some View {
        pinnedTitle
            .font(.subheadline.weight(.medium)).lineLimit(typeSize.isAccessibilitySize ? nil : compact ? 1 : 2)
            .truncationMode(compact ? .middle : .tail)
    }

    @ViewBuilder private var badges: some View {
        if note.isConflict { Image(systemName:"exclamationmark.triangle").foregroundStyle(.orange) }
        else if note.readOnly { Image(systemName:"lock").foregroundStyle(.secondary) }
        else if !note.shareID.isEmpty { Image(systemName:"person.2").foregroundStyle(.secondary) }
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
        if theme == .classic { standardRow }
        else {
            HStack(alignment:.top,spacing:10) {
                if theme == .journal, !typeSize.isAccessibilitySize, let date {
                    VStack(spacing:0) {
                        Text(date,format:.dateTime.month(.abbreviated)).font(.caption.smallCaps())
                        Text(date,format:.dateTime.day()).font(.title2.bold())
                    }.foregroundStyle(theme.mark).frame(minWidth:42)
                    Rectangle().fill(theme.mark.opacity(0.38)).frame(width:1)
                }
                if theme == .terminal && !typeSize.isAccessibilitySize {
                    Text(">").bold().foregroundStyle(theme.mark).accessibilityHidden(true)
                }
                VStack(alignment:.leading,spacing:theme == .terminal ? 1 : 5) {
                    if theme == .blueprint || theme == .editorial { metadata }
                    pinnedTitle
                        .font(headline).italic(theme == .journal)
                        .lineLimit(typeSize.isAccessibilitySize ? nil : compact ? 1 : 2)
                    if !preview.isEmpty {
                        marked(preview).font(.footnote).foregroundStyle(.secondary)
                            .lineLimit(typeSize.isAccessibilitySize ? 3 : theme == .studio || theme == .editorial ? 2 : 1)
                    }
                    if theme != .blueprint && theme != .editorial { metadata }
                }
            }
            .padding(.vertical,compact ? 5 : theme == .terminal ? 4 : 12)
            .padding(.horizontal,theme == .studio ? 5 : 0)
            .frame(minHeight:44,alignment:.leading)
        }
    }

    private var headline: Font {
        switch theme {
        case .editorial: .system(.title2,design:.serif,weight:.bold)
        case .journal: .system(.headline,design:.serif)
        case .studio: .system(.headline,design:.rounded,weight:.bold)
        case .terminal: .system(.subheadline,design:.monospaced,weight:.medium)
        default: .headline
        }
    }

    private var metadata: some View {
        HStack(spacing:5) {
            badges
            if !compact, let book {
                Text(book).lineLimit(typeSize.isAccessibilitySize ? nil : 1).truncationMode(.middle)
                    .padding(.horizontal,theme == .studio ? 7 : 0)
                    .background(theme == .studio ? theme.mark.opacity(0.1) : .clear, in: Capsule())
            }
            Spacer(minLength:0)
            if theme != .journal || typeSize.isAccessibilitySize { dateLabel }
        }
        .font(theme == .blueprint ? .system(.caption,design:.monospaced) : .caption)
        .textCase(theme == .editorial ? .uppercase : nil)
        .foregroundStyle(theme.mark)
    }

    private var standardRow: some View {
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
                        AtMost(width: preview.isEmpty || typeSize.isAccessibilitySize ? .infinity : 108) {
                            Text(book).font(.caption.weight(.medium)).lineLimit(typeSize.isAccessibilitySize ? nil : 1).truncationMode(.middle)
                        }
                        if !preview.isEmpty { Text("·") }
                    }
                    if !preview.isEmpty { marked(preview).lineLimit(typeSize.isAccessibilitySize ? 3 : 1) }
                }.font(.footnote).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, compact ? 3 : 6)
        .frame(minHeight: compact ? 44 : 48, alignment: .leading)
    }
}

/// As wide as its content, up to a limit. A frame with a maximum width would always take the whole limit.
private struct AtMost: Layout {
    let width: CGFloat

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        guard let view = subviews.first else { return .zero }
        let room = min(width, proposal.width ?? .infinity, view.sizeThatFits(.unspecified).width)
        return view.sizeThatFits(.init(width: room, height: proposal.height))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        subviews.first?.place(at: bounds.origin, proposal: .init(bounds.size))
    }
}

enum NotebookTreeStyle: String, CaseIterable {
    case classic = "Classic"
    case minimal = "Minimalist"
    case premium = "Premium Library"
    case explorer = "Structured Explorer"
    case native = "Native Apple"
    case color = "Color-coded"

    var height: CGFloat {
        switch self {
        case .classic: 36
        case .explorer: 44
        case .minimal: 48
        case .native, .color: 50
        case .premium: 52
        }
    }

    func tint(family: Int, accent: Color) -> Color {
        switch self {
        case .classic, .explorer: return accent
        case .minimal: return .secondary
        case .premium: return .brown
        case .native: return Color(red:0.035,green:0.4,blue:0.796)
        case .color:
            let colors = [(0x6741bb,0xceb4ff),(0x08725d,0x75dfbe),(0x984e0a,0xffc083),
                          (0x275fa7,0x9accff),(0xa1325d,0xffacca),(0x465d76,0xbdd1eb)]
            let (day,night) = colors[family]
            return Color(uiColor: UIColor { traits in
                let rgb = traits.userInterfaceStyle == .dark ? night : day
                return UIColor(red:CGFloat(rgb >> 16)/255,green:CGFloat((rgb >> 8) & 255)/255,
                               blue:CGFloat(rgb & 255)/255,alpha:1)
            })
        }
    }
}

struct SidebarManager: View {
    @EnvironmentObject var store: LibraryStore
    let space: String
    let open: (LibraryScope) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
    @State private var issue = ""

    var body: some View {
        let catalog = LibraryCatalog(store:store,space:space)
        let parents = Set(catalog.books.compactMap(\.parentID))
        NavigationStack {
            List {
                if !issue.isEmpty { Text(issue).foregroundStyle(.red) }
                group("Tags",key:"labels."+space,items:catalog.tags,catalog:catalog,
                      name:{ $0.title },destination:LibraryScope.tag)
                books(nil,in:catalog)
                ForEach(catalog.books.filter { parents.contains($0.id) }) { parent in
                    books(parent,in:catalog)
                }
            }
            .searchable(text:$search,prompt:"Find notebook or tag")
            .navigationTitle("Organize sidebar")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement:.confirmationAction) { Button("Done") { dismiss() } }
                ToolbarItem(placement:.primaryAction) { EditButton().disabled(!search.isEmpty) }
            }
        }
    }
    func books(_ parent:LibraryNotebook?,in catalog:LibraryCatalog) -> some View {
        var path = [String](), current = parent, seen = Set<String>()
        while let book = current, seen.insert(book.id).inserted {
            path.insert(book.title,at:0)
            current = book.parentID.flatMap { catalog.byID[$0] }
        }
        let label = path.isEmpty ? "Notebooks" : path.joined(separator:" › ")
        return group(label,key:"tree."+(parent?.id ?? space),
                     items:catalog.books.filter { $0.parentID == parent?.id },
                     catalog:catalog,name:{ $0.title },destination:LibraryScope.notebook)
    }
    func group<T:Identifiable>(_ label:String,key:String,items:[T],catalog:LibraryCatalog,
                                name:@escaping (T)->String,destination:@escaping (String)->LibraryScope) -> some View where T.ID == String {
        let rows = catalog.ordered(items,key:key).filter { search.isEmpty || name($0).localizedStandardContains(search) }
        return Section(label) {
            ForEach(rows) { item in
                HStack {
                    Button(name(item)) { open(destination(item.id)) }
                    Spacer()
                    Button(catalog.shown(item.id) ? "Hide" : "Show") {
                        save("muted."+item.id,catalog.shown(item.id) ? "1" : nil)
                    }
                }.buttonStyle(.borderless)
                    .moveDisabled(catalog.byID[item.id]?.isPersonalInbox == true)
            }.onMove { indexes,offset in
                let fixed = rows.prefix { catalog.byID[$0.id]?.isPersonalInbox == true }.count
                guard search.isEmpty, offset >= fixed, indexes.allSatisfy({ $0 >= fixed }) else { return }
                var ids = rows.map(\.id)
                ids.move(fromOffsets:indexes,toOffset:offset)
                let visible = Set(ids)
                var previous = Set<String>(), next = ids.makeIterator()
                var merged = catalog.sidebar[key,default:""].split(separator:",").map(String.init)
                    .filter { JoplinWire.validID($0) && previous.insert($0).inserted }
                    .map { visible.contains($0) ? next.next() ?? $0 : $0 }
                while let id = next.next() { merged.append(id) }
                save(key,merged.joined(separator:","))
            }
        }
    }
    func save(_ key:String,_ value:String?) {
        do { try store.setOrganization(key,value); issue = "" }
        catch { issue = error.localizedDescription }
    }
}

struct BatchTagManager: View {
    @EnvironmentObject var store: LibraryStore
    @Environment(\.dismiss) private var dismiss
    let space: String
    @State private var selected = Set<String>()
    @State private var old = ""
    @State private var name = ""
    @State private var mode = "Add"
    @State private var issue = ""
    @State private var confirm = false
    @State private var confirmedIDs = Set<String>()
    @State private var confirmedTitle: String?
    @State private var receipt = ""
    private func path(_ note:LibraryNote, _ catalog:LibraryCatalog) -> String {
        guard let book = catalog.byID[note.notebookID] else { return "Unavailable" }
        var names = [book.title], seen = Set([book.id]), parent = book.parentID
        while let id = parent, seen.insert(id).inserted, let next = catalog.byID[id] {
            names.insert(next.title,at:0)
            parent = next.parentID
        }
        names.insert(store.spaces.first { $0.id == (book.spaceID ?? "personal") }?.title ?? "Personal",at:0)
        return names.joined(separator:" › ")
    }
    private func actionTitle(_ title:String) -> String {
        let tag = confirmedTitle ?? ""
        switch mode {
        case "Delete": return "Delete “\(tag)”"
        case "Rename": return "Rename “\(tag)” to “\(title)”"
        case "Remove": return "Remove “\(tag)”"
        default: return "Add “\(title)”"
        }
    }
    var body: some View {
        let catalog = LibraryCatalog(store:store,space:space)
        let bulk = mode == "Rename" || mode == "Delete"
        let adding = mode == "Add" || mode == "Rename"
        let notes = (bulk ? store.visibleNotes : catalog.active).filter { $0.deletedAt == 0 && !$0.readOnly && !$0.isConflict && (mode == "Add" || $0.tagIDs.contains(old)) }
        let targets = notes.filter { bulk || selected.contains($0.id) }
        let title = name.trimmingCharacters(in:.whitespacesAndNewlines)
        NavigationStack {
            List {
                Picker("Action",selection:$mode) {
                    ForEach(["Add","Remove","Rename","Delete"],id:\.self) { Text($0) }
                }
                if mode != "Add" {
                    Picker("Existing tag",selection:$old) {
                        Text("Choose").tag("")
                        ForEach(catalog.tags) { Text($0.title).tag($0.id) }
                    }
                }
                if adding { TextField("New tag",text:$name) }
                if !issue.isEmpty { Text(issue).foregroundStyle(.red) }
                if !receipt.isEmpty { Text(receipt).font(.callout) }
                Section(bulk ? "Affected notes across all spaces" : "Writable notes in this space") {
                    ForEach(notes) { note in
                        Button {
                            if !selected.insert(note.id).inserted { selected.remove(note.id) }
                        } label: {
                            VStack(alignment:.leading) {
                                Label(note.title.isEmpty ? "Untitled" : note.title,systemImage:bulk || selected.contains(note.id) ? "checkmark.circle.fill" : "circle")
                                Text(path(note,catalog)).font(.caption).foregroundStyle(.secondary)
                            }
                        }.disabled(bulk)
                    }
                }
            }
            .onChange(of:mode) { selected.removeAll(); receipt = ""; issue = "" }
            .onChange(of:old) { selected.removeAll(); receipt = ""; issue = "" }
            .onChange(of:name) { receipt = ""; issue = "" }
            .navigationTitle("Manage tags")
            .toolbar {
                ToolbarItem(placement:.cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement:.confirmationAction) {
                    Button(receipt.isEmpty ? "Apply" : "Retry remaining") {
                        confirmedIDs = Set(targets.map(\.id))
                        confirmedTitle = catalog.tags.first { $0.id == old }?.title
                        confirm = true
                    }.disabled(targets.isEmpty || (adding && title.isEmpty))
                }
            }
            .confirmationDialog("\(actionTitle(title)) on \(confirmedIDs.count) notes \(bulk ? "across all spaces" : "in this space")?",isPresented:$confirm,titleVisibility:.visible) {
                Button(actionTitle(title),role:mode == "Delete" ? .destructive : nil) {
                    do {
                        guard Set(targets.map(\.id)) == confirmedIDs,
                              mode == "Add" || (confirmedTitle != nil && catalog.tags.first(where: { $0.id == old })?.title == confirmedTitle)
                        else { throw LibraryError.stale }
                        if bulk {
                            guard let confirmedTitle else { throw LibraryError.stale }
                            try store.manageTag(id:old,expectedTitle:confirmedTitle,replacement:adding ? title : nil,expectedIDs:confirmedIDs)
                            dismiss()
                            return
                        }
                        var completed = [String]()
                        for (index,note) in targets.enumerated() {
                            var tags = store.tagSnapshot(noteID:note.id)
                            let expected = tags
                            if mode != "Add" { tags[old] = nil }
                            do {
                                try store.setTags(noteID:note.id,titles:Array(tags.values)+(adding ? [title] : []),expectedTags:expected)
                                completed.append(note.title.isEmpty ? "Untitled" : note.title)
                                selected.remove(note.id)
                            } catch {
                                let untouched = targets.count-index-1
                                receipt = "Completed \(completed.count) · Failed 1 · Untouched \(untouched)\n" + completed.joined(separator:", ")
                                issue = "Failed on \(note.title) — " + error.localizedDescription + " Remaining notes stay selected."
                                return
                            }
                        }
                        dismiss()
                    } catch { issue = error.localizedDescription }
                }
            }
        }
    }
}
