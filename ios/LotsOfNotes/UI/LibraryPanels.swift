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

private struct HomeButtonSurface: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 26.0, *) { content.glassEffect(.regular.interactive(), in: Circle()) }
        else { content.background(.regularMaterial, in: Circle()) }
    }
}

extension LibraryView {
    @ViewBuilder func sidebar(_ library: LibraryCatalog) -> some View {
        if arrangingNotebooks && manualNotebookOrder && !privacy.appLocked && notebookRevealID == nil {
            notebookArrangement(library)
                .onDisappear { arrangingNotebooks = false }
                .onChange(of: space) { _, _ in arrangingNotebooks = false }
        } else {
            ScrollViewReader { proxy in
                sidebarContent(library)
                    .background {
                        GeometryReader { geometry in
                            Color.clear.onChange(of: geometry.size.width, initial: true) { _, width in
                                if width > 0 { notebookSidebarWidth = width }
                            }
                        }
                    }
                    .onChange(of: !compact || path.isEmpty ? notebookRevealID : nil, initial: true) { _, id in
                        guard let id else { return }
                        proxy.scrollTo("tree." + id, anchor: .center)
                        notebookRevealID = nil
                    }
            }
        }
    }

    private func sidebarContent(_ library: LibraryCatalog) -> some View {
        List {
            Group {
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
                            Label { Text(book.title).lineLimit(1) } icon: { bookCover(book, width: 20) }
                                .padding(.leading, 15)
                                .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading).contentShape(Rectangle())
                        }.buttonStyle(.plain).librarySidebarRow()
                            .contextMenu { bookActions(book, library) }
                    }
                    ForEach(library.active.filter(\.shortcut).sorted {
                        MobileNoteText.title($0).localizedStandardCompare(MobileNoteText.title($1)) == .orderedAscending
                    }.prefix(6)) { note in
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
                notebookTree(library)
                sidebarLink("Shared Notebooks", "person.2", .shared).librarySidebarRow()
            }
            Section {
                Button { showTags.toggle() } label: {
                    HStack {
                        Label { Text("Tags") } icon: { Image(systemName: "number").foregroundStyle(libraryAccent) }; Spacer()
                        Image(systemName: showTags ? "chevron.down" : "chevron.right").font(.caption2)
                    }.frame(minHeight: 36).contentShape(Rectangle()).themedText()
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
            }.themedRows()
        }
        .themedSurface(.rail)
        .listStyle(.plain)
        .scrollDismissesKeyboard(.interactively)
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
        // Not a .bottomBar toolbar: adding one to the stack's root while it is
        // being revealed leaves the lower rows unable to receive touches.
        .safeAreaInset(edge: .bottom, spacing: 0) { if compact && !notebookFilterFocused { homeBar } }
    }

    private var homeBar: some View {
        HStack {
            homeButton("Search all notes", "magnifyingglass") { searchEverything() }
                .accessibilityIdentifier("library.home.search")
            Spacer()
            homeButton("New note", "square.and.pencil") { choose(.all); newNote() }
                .accessibilityIdentifier("library.home.newNote").keyboardShortcut("n", modifiers: .command)
        }
        .padding(.horizontal, 28).padding(.vertical, 6)
    }

    private func homeButton(_ title: LocalizedStringKey, _ icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.title3).foregroundStyle(libraryAccent)
                .frame(width: 48, height: 48).contentShape(Circle())
                .modifier(HomeButtonSurface())
        }
        .buttonStyle(.plain).accessibilityLabel(title)
    }

    private func disclosure(_ expanded: Binding<Bool>, label: String) -> some View {
        Button { expanded.wrappedValue.toggle() } label: {
            Image(systemName: expanded.wrappedValue ? "chevron.down" : "chevron.right").font(.caption2.weight(.semibold)).frame(width: 44, height: 44).contentShape(Rectangle())
        }.buttonStyle(.borderless).foregroundStyle(.secondary)
            .accessibilityLabel((expanded.wrappedValue ? "Collapse " : "Expand ") + label)
    }
    @ViewBuilder private func notebookTree(_ library: LibraryCatalog) -> some View {
        HStack(spacing: 0) {
            disclosure($showBooks, label: "Notebooks")
            Button { choose(.shelf) } label: {
                HStack(spacing: 6) {
                    if notebookSidebarWidth >= 240 {
                        Image(systemName: "books.vertical").foregroundStyle(libraryAccent)
                    }
                    Text("Notebooks").fontWeight(.semibold).multilineTextAlignment(.leading)
                }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle()).themedText()
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("library.scope.shelf")
            .accessibilityAddTraits(scope == .shelf ? .isSelected : [])
            // A narrow iPad sidebar keeps this in the options menu to leave room for the title.
            if notebookSidebarWidth >= 280 {
                Button { toggleNotebookFilter() } label: { treeIcon("magnifyingglass", active: filteringNotebooks) }
                    .buttonStyle(.borderless)
                    .accessibilityLabel(filteringNotebooks ? "Close notebook filter" : "Filter notebooks")
                    .accessibilityIdentifier("library.filterNotebooks")
            }
            Button { sheet = .newBook(nil) } label: { treeIcon("plus") }
                .buttonStyle(.borderless).accessibilityLabel("New notebook")
            notebookOptions(library)
        }
        .librarySidebarRow(leading: 0)
        .listRowBackground(selectionColor(.shelf))
        if showBooks {
            let term = notebookFilter.trimmingCharacters(in: .whitespacesAndNewlines)
            let collapsed = collapsedBooks
            let manual = manualNotebookOrder
            let rows = library.rows(collapsed: collapsed, query: term, manual: manual)
            if filteringNotebooks { notebookFilterField }
            if !term.isEmpty && rows.isEmpty {
                Text("No matching notebooks").font(.footnote).foregroundStyle(.secondary)
                    .frame(minHeight: 44).librarySidebarRow()
            }
            ForEach(notebookBranches(rows, library), id: \.book.id) { row in
                notebookRow(row, library, collapsed: collapsed.contains(row.book.id), term: term)
                    .id("tree." + row.book.id)
            }
        }
    }

    private func treeIcon(_ name: String, active: Bool = false) -> some View {
        Image(systemName: name).fontWeight(active ? .bold : .regular)
            .frame(width: notebookSidebarWidth >= 280 ? 44 : 36, height: 44).contentShape(Rectangle())
    }

    private func toggleNotebookFilter() {
        if filteringNotebooks { closeNotebookFilter() } else {
            showBooks = true
            filteringNotebooks = true
        }
    }

    private var notebookFilterField: some View {
        HStack(spacing: 0) {
            TextField("Filter notebooks", text: $notebookFilter)
                .autocorrectionDisabled().textInputAutocapitalization(.never)
                .focused($notebookFilterFocused)
                .submitLabel(.search).frame(minHeight: 44)
                .accessibilityIdentifier("library.notebookFilter")
                // Only opening the field should raise the keyboard, not returning to the Library.
                .onAppear { if notebookFilter.isEmpty { notebookFilterFocused = true } }
            Button { closeNotebookFilter() } label: {
                Image(systemName: "xmark").font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                    .frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .buttonStyle(.borderless).accessibilityLabel("Close notebook filter")
            .accessibilityIdentifier("library.clearNotebookFilter")
        }
        .overlay(alignment: .bottom) {
            Rectangle().fill(notebookFilterFocused ? libraryAccent : Color(uiColor: .separator))
                .frame(height: 1).padding(.bottom, 5).padding(.trailing, 14)
        }
        .listRowInsets(EdgeInsets(top: 0, leading: 44, bottom: 0, trailing: 0)).listRowSeparator(.hidden)
    }

    private func notebookOptions(_ library: LibraryCatalog) -> some View {
        let filtering = !notebookFilter.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        return Menu {
            if notebookSidebarWidth < 280 {
                Button(filteringNotebooks ? "Close notebook filter" : "Filter notebooks", systemImage: "magnifyingglass") { toggleNotebookFilter() }
                Divider()
            }
            Picker("Notebook order", selection: Binding(get: { manualNotebookOrder }, set: { manualNotebookOrder = $0 })) {
                Text("Alphabetical").tag(false)
                Text("Manual order").tag(true)
            }.pickerStyle(.inline)
            // Arranging is what manual order is for, so this turns it on.
            Button("Arrange…", systemImage: "line.3.horizontal") {
                manualNotebookOrder = true
                arrangingNotebooks = true
            }.disabled(filtering || !hasNotebookSiblings(library))
                .accessibilityIdentifier("library.arrangeNotebooks")
            Toggle("Show note counts", isOn: $showNotebookCounts)
            Divider()
            Button("Expand all", systemImage: "chevron.down.2") {
                collapsedBooks.subtract(library.books.map(\.id))
            }.disabled(filtering || library.books.isEmpty)
            Button("Collapse all", systemImage: "chevron.up.2") {
                collapsedBooks.formUnion(library.books.compactMap { library.visibleParentID(of: $0.id) })
            }.disabled(filtering || library.books.isEmpty)
        } label: { treeIcon("ellipsis") }
            .buttonStyle(.borderless).accessibilityLabel("Notebook options")
            .accessibilityIdentifier("library.notebookOptions")
    }

    private struct NotebookBranch {
        let book: LibraryNotebook
        let depth: Int
        let overflow: Bool
        let hasChildren: Bool
        let continuing: Set<Int>
    }

    /// Only draw guides for ancestors which have a later sibling in the visible tree.
    private func notebookBranches(_ rows: [(book: LibraryNotebook, depth: Int, hasChildren: Bool)],
                                  _ library: LibraryCatalog) -> [NotebookBranch] {
        // Keep at least 100 points for names after the 44-point disclosure,
        // 25-point cover, spacing and trailing inset. Cap guide storage too.
        let maxDepth = max(0, Int((notebookSidebarWidth - 44 - 25 - 7 - 8 - 100) / 14))
        var last: [String?: String] = [:]
        for row in rows { last[library.visibleParentID(of: row.book.id)] = row.book.id }
        var continuing = Set<Int>()
        return rows.map { row in
            let depth = min(row.depth, maxDepth)
            continuing = continuing.filter { $0 < depth }
            if last[library.visibleParentID(of: row.book.id)] != row.book.id { continuing.insert(depth) }
            return NotebookBranch(book: row.book, depth: depth, overflow: depth < row.depth,
                                  hasChildren: row.hasChildren, continuing: continuing)
        }
    }

    private func notebookRow(_ row: NotebookBranch, _ library: LibraryCatalog, collapsed: Bool, term: String) -> some View {
        let book = row.book
        let depth = row.depth
        let selected = (!compact && scope == .notebook(book.id)) || isRevealedNotebook(book.id)
        return HStack(spacing: 0) {
            if row.hasChildren && term.isEmpty {
                Button {
                    if !collapsedBooks.insert(book.id).inserted { collapsedBooks.remove(book.id) }
                } label: {
                    Image(systemName: collapsed ? "chevron.forward" : "chevron.down")
                        .font(.footnote.weight(.semibold)).foregroundStyle(.secondary)
                        .frame(width: 44, height: 44).contentShape(Rectangle()).themedText()
                }
                .buttonStyle(.borderless)
                .accessibilityLabel((collapsed ? "Expand " : "Collapse ") + book.title)
            } else {
                Color.clear.frame(width: 44, height: 1).accessibilityHidden(true)
            }
            sidebarNotebook(book, library, term: term, overflow: row.overflow, selected: selected).themedText()
        }
        .padding(.leading, CGFloat(depth) * 14)
        .background {
            if depth > 0 {
                Canvas { context, size in
                    var guides = Path()
                    for level in 1...depth {
                        let x = CGFloat(level - 1) * 14 + 22
                        let continues = row.continuing.contains(level)
                        if continues || level == depth {
                            guides.move(to: CGPoint(x: x, y: 0))
                            guides.addLine(to: CGPoint(x: x, y: continues ? size.height : size.height / 2))
                        }
                        if level == depth {
                            guides.move(to: CGPoint(x: x, y: size.height / 2))
                            guides.addLine(to: CGPoint(x: x + (row.hasChildren && term.isEmpty ? 7 : 25), y: size.height / 2))
                        }
                    }
                    context.stroke(guides, with: .color(.secondary.opacity(0.5)), lineWidth: 1)
                }.flipsForRightToLeftLayoutDirection(true).allowsHitTesting(false)
            }
        }
        .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 8))
        .listRowSeparator(.hidden)
        .contextMenu { bookActions(book, library) }
        .swipeActions(edge: .trailing, allowsFullSwipe: false) { deleteNotebookButton(book) }
        .listRowBackground(selectionBackground(selected))
    }

    private func sidebarNotebook(_ book: LibraryNotebook, _ library: LibraryCatalog,
                                 term: String, overflow: Bool, selected: Bool) -> some View {
        let count = library.counts[book.id, default: 0]
        let progress = offlineProgress[book.id]
        let path = bookPath(book, library)
        let label = [path, book.title, showNotebookCounts ? noteCount(count) : nil, book.shareID.isEmpty ? nil : "Shared",
                     book.readOnly ? "Read only" : nil, progress?.label].compactMap { $0 }.joined(separator: ", ")
        let name = Text(MobileNoteText.marked(book.title, words: term.split(whereSeparator: \.isWhitespace).map(String.init)))
            .lineLimit(typeSize.isAccessibilitySize ? nil : 2)
            .multilineTextAlignment(.leading)
            .frame(minWidth: 100, maxWidth: .infinity, alignment: .leading)
        let badges = HStack(spacing: 5) {
            if let progress {
                Image(systemName: progress.complete ? "checkmark.icloud" : progress.running ? "icloud.and.arrow.down" : "exclamationmark.icloud")
            }
            if !book.shareID.isEmpty { Image(systemName: "person.2") }
            if showNotebookCounts { Text(count, format: .number).monospacedDigit() }
        }.font(.caption).foregroundStyle(.secondary)
        return Button {
            notebookFilterFocused = false
            choose(.notebook(book.id), fromTree: true)
        } label: {
            HStack(spacing: 7) {
                bookCover(book, width: 20)
                VStack(alignment: .leading, spacing: 2) {
                    if overflow {
                        Text(path).font(.caption).foregroundStyle(.secondary).lineLimit(2)
                            .truncationMode(.head).multilineTextAlignment(.leading)
                    }
                    if showNotebookCounts || progress != nil || !book.shareID.isEmpty {
                        ViewThatFits(in: .horizontal) {
                            HStack(spacing: 5) { name; badges.fixedSize() }
                            VStack(alignment: .leading, spacing: 2) { name; badges }
                        }
                    } else { name }
                }.padding(.vertical, 4)
            }.frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).contentShape(Rectangle())
        }
        .buttonStyle(.plain).accessibilityLabel(label)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityIdentifier("library.book." + book.id)
    }

    private func hasNotebookSiblings(_ library: LibraryCatalog) -> Bool {
        var parents = Set<String?>()
        return library.books.contains { !parents.insert(library.visibleParentID(of: $0.id)).inserted }
    }

    private struct NotebookGroup: Identifiable {
        let id: String?
        let books: [LibraryNotebook]
    }

    private func notebookGroups(_ library: LibraryCatalog) -> [NotebookGroup] {
        var seen = Set<String?>()
        return library.rows(collapsed: [], manual: true).compactMap { row in
            let parent = library.visibleParentID(of: row.book.id)
            guard seen.insert(parent).inserted else { return nil }
            let books = library.siblings(of: row.book.id, manual: true)
            return books.count > 1 ? NotebookGroup(id: parent, books: books) : nil
        }
    }

    // Keep each drag inside a single sibling list. Reparenting always requires
    // the separate Move notebook action and its destination checks.
    private func notebookArrangement(_ library: LibraryCatalog) -> some View {
        let groups = notebookGroups(library)
        return List {
            Group {
            Text("Drag the handles to change the order within each group. Subnotebooks stay with their parent.")
                .font(.footnote).foregroundStyle(.secondary)
            ForEach(groups) { group in
                Section {
                    ForEach(Array(group.books.enumerated()), id: \.element.id) { index, book in
                        HStack(spacing: 8) {
                            bookCover(book, width: 20)
                            Text(book.title).lineLimit(typeSize.isAccessibilitySize ? nil : 2)
                        }
                        .frame(minHeight: 44)
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("library.arrangeBook." + book.id)
                        .accessibilityActions {
                            if index > 0 {
                                Button("Move up") { moveBooks(group, in: library, from: [index], to: index - 1) }
                            }
                            if index + 1 < group.books.count {
                                Button("Move down") { moveBooks(group, in: library, from: [index], to: index + 2) }
                            }
                        }
                    }
                    .onMove { from, to in moveBooks(group, in: library, from: from, to: to) }
                } header: {
                    if let id = group.id, let parent = library.byID[id] {
                        Text(bookPath(parent, library) + " › " + parent.title)
                    } else { Text("Top level") }
                }
            }
            }.themedRows()
        }
        .themedSurface(.rail)
        .listStyle(.plain)
        .environment(\.editMode, .constant(.active))
        .navigationTitle("Arrange notebooks").navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button("Done") { arrangingNotebooks = false }.accessibilityIdentifier("library.arrangeBooksDone")
            }
        }
        .onChange(of: groups.isEmpty, initial: true) { _, empty in
            if empty { arrangingNotebooks = false }
        }
    }

    private func moveBooks(_ group: NotebookGroup, in library: LibraryCatalog, from: IndexSet, to: Int) {
        guard arrangingNotebooks, manualNotebookOrder, !privacy.appLocked, !from.isEmpty,
              from.allSatisfy(group.books.indices.contains), (0...group.books.count).contains(to) else { return }
        let original = group.books.map(\.id)
        var ordered = original
        ordered.move(fromOffsets: from, toOffset: to)
        guard ordered != original else { return }
        run { try library.arrangeNotebooks(parentID: group.id, orderedIDs: ordered) }
    }

    private func selectionColor(_ filter: LibraryScope) -> some View {
        selectionBackground(!compact && scope == filter)
    }

    private func selectionBackground(_ selected: Bool, note: Bool = false) -> some View {
        LibraryRowSurface(accent: accent, tint: libraryAccent, selected: selected, note: note,
                          compact: !store.preferences.showPreview).allowsHitTesting(false)
    }
    private func sidebarLink(_ title: String, _ icon: String, _ filter: LibraryScope, _ count: Int? = nil,
                             color: Color? = nil) -> some View {
        Button { choose(filter) } label: {
            HStack {
                Label {
                    Text(title).lineLimit(1)
                        .fontDesign(accent == "Indigo" ? .monospaced : MobileTheme.named(accent)?.design)
                } icon: {
                    Image(systemName: icon).foregroundStyle(color ?? libraryAccent)
                        .symbolVariant(accent == "Rose" || accent == "Teal" ? .fill : .none)
                }
                Spacer(minLength: 3)
                if let count {
                    Text("\(count)").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                        .padding(.horizontal, accent == "Teal" ? 8 : 0)
                        .padding(.vertical, accent == "Teal" ? 3 : 0)
                        .background(accent == "Teal" ? libraryAccent.opacity(0.09) : .clear, in: Capsule())
                }
            }.frame(minHeight: 36).themedText().contentShape(Rectangle())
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
                            }.frame(maxWidth: .infinity, alignment: .top).themedText()
                        }.buttonStyle(.plain).accessibilityElement(children: .combine)
                            .contextMenu { bookActions(book, library) }
                    }
                }.padding(.horizontal, 12).padding(.vertical, 10)
            }
        }
        .themedSurface(.list)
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
    func displayTitle(_ note: LibraryNote) -> String { (note.isConflict ? "Local conflict · " : (note.shareID.isEmpty ? "" : "Shared · ")) + MobileNoteText.title(note) }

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
        // Automatic search starts hidden above Keepsake's cards, which are not a List.
        .searchable(text:binding,isPresented:Binding(get:{ filter == scope && isSearching }, set:{ value in
            if scope == filter { isSearching = value }
        }),placement:.navigationBarDrawer(displayMode:accent == "Rose" ? .always : .automatic),prompt:Text("Search " + library.title(filter) + " · " + spaceTitle))
        .safeAreaInset(edge:.top,spacing:0) {
            if !search.isEmpty { filterChips(filter,library,query:search) }
        }
        .safeAreaInset(edge:.bottom,spacing:0) {
            if filter == scope, picked != nil { selectionBar(filter,notes,library) }
        }
        .navigationTitle(library.title(filter)).navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(compact && filter == scope && picked != nil)
        .toolbar {
            if filter == scope, picked != nil { selectionToolbar(notes) }
            else { listToolbar(filter,library) }
        }
    }

    private func keepsakeHeader(_ title: String) -> some View {
        Text(title).font(.headline).foregroundStyle(themedSecondary)
            .padding(.leading, 6).accessibilityAddTraits(.isHeader)
    }

    // Use a lazy gallery only for note collections. Tasks and mixed results
    // need their native sections. Large type keeps the single-column list.
    private func keepsakeCards(_ notes: [LibraryNote], _ filter: LibraryScope,
                               _ library: LibraryCatalog, _ highlighted: String?) -> some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 156), spacing: 8)], spacing: 10) {
            ForEach(notes) { note in
                noteButton(note, filter, library, highlighted, card: true)
                    .contextMenu { if picked == nil { noteActions(note, library) } }
            }
        }
    }

    @ViewBuilder
    private func results(_ filter: LibraryScope,_ library:LibraryCatalog,_ notes:[LibraryNote],search:String) -> some View {
        let highlighted = LibraryCatalog.selection(selectedID, in:notes)?.id
        let local = filter == .trash ? notes.filter { !library.inOtherTrash($0) } : notes
        let elsewhere = filter == .trash ? notes.filter(library.inOtherTrash) : []
        let pinned = local.filter(\.pinned), regular = local.filter { !$0.pinned }
        let showShortcuts = filter == .quick && search.isEmpty
        let shortcuts = showShortcuts ? library.books.filter(\.shortcut) : []
        let searches = showShortcuts ? store.searches.filter { $0.spaceId == space } : []
        let hasLinks = !shortcuts.isEmpty || !searches.isEmpty
        if accent == "Rose", !typeSize.isAccessibilitySize, !hasLinks, !notes.isEmpty,
           filter != .tasks, filter != .trash, filter != .templates {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if !pinned.isEmpty {
                        keepsakeHeader("Pinned")
                        keepsakeCards(pinned, filter, library, highlighted)
                    }
                    if !regular.isEmpty {
                        if !pinned.isEmpty { keepsakeHeader("Notes") }
                        keepsakeCards(regular, filter, library, highlighted)
                    }
                }.padding(10)
            }
            .themedSurface(.list)
            .scrollBounceBehavior(.always, axes: .vertical)
            .refreshable { await synchronize() }
        } else {
            List {
                if accent == "Olive", !notes.isEmpty, search.isEmpty {
                    VStack(spacing: 6) {
                        Text(spaceTitle).font(.system(.title, design: .serif).bold())
                            .multilineTextAlignment(.center)
                        Divider()
                        HStack {
                            Text(library.title(filter)).lineLimit(1)
                            Spacer()
                            Text(notes.count.formatted()).monospacedDigit()
                        }.font(.caption.smallCaps())
                        Divider()
                    }
                    .themedText()
                    .listRowSeparator(.hidden).listRowBackground(Color.clear)
                }
                Group {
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
                if !elsewhere.isEmpty {
                    Section {
                        noteRows(elsewhere, filter, library, highlighted)
                    } header: {
                        Text("Trash in other spaces")
                    } footer: {
                        Text("You can restore these notes here. Emptying Trash in \(spaceTitle) won’t delete them.")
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
                }.themedRows()
            }
            .themedSurface(.list)
            .listStyle(.plain)
            .listRowSpacing(0)
            .listSectionSpacing(4)
            .environment(\.defaultMinListRowHeight, 40)
            .scrollBounceBehavior(.always, axes: .vertical)
            .refreshable { await synchronize() }
        }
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

    @ToolbarContentBuilder private func selectionToolbar(_ notes:[LibraryNote]) -> some ToolbarContent {
        let all = Set(notes.map(\.id))
        let count = picked?.intersection(all).count ?? 0
        ToolbarItem(placement:.topBarLeading) {
            Button(count == all.count ? "Deselect all" : "Select all") { picked = count == all.count ? [] : all }
        }
        ToolbarItem(placement:.principal) {
            Text(count == 0 ? "Select notes" : "\(count) selected").font(.subheadline.weight(.semibold))
        }
        ToolbarItem(placement:.confirmationAction) {
            Button("Done") { picked = nil }.accessibilityIdentifier("library.selectDone")
        }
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
                .disabled(!query.isEmpty || !library.canEmptyTrash)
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
                Text(library.title(filter))
                    .font(accent == "Olive" ? .system(.headline, design: .serif).bold() : .subheadline.weight(.semibold))
                    .fontDesign(accent == "Indigo" ? .monospaced : MobileTheme.named(accent)?.design)
                    .textCase(accent == "Indigo" ? .uppercase : nil)
                    .foregroundStyle(.primary)
                HStack(spacing:3) {
                    Image(systemName:attention ? "exclamationmark.icloud" : "icloud")
                    Text(status)
                }.font(.caption2).foregroundStyle(attention ? libraryAccent : themedSecondary)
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

    private func noteButton(_ note: LibraryNote, _ filter:LibraryScope, _ library:LibraryCatalog, _ highlighted:String?, card: Bool = false) -> some View {
        let words = LibraryQuery(query).words
        let chosen = picked.map { $0.contains(note.id) }
        let match = LibraryQuery(query).excerpt(in:note,tags:note.tagIDs.compactMap { library.tagNames[$0] },filenames:library.filenames(note))
        let preview = !match.isEmpty ? match : store.preferences.showPreview ? MobileNoteText.rowPreview(note) : ""
        let notebook = library.byID[note.notebookID]
        let fullPath = notebook.map { bookPath($0,library) + " › " + $0.title }
        let subtitle = !match.isEmpty || filter == .notebook(note.notebookID) ? nil : notebook?.title
        let created = store.preferences.sortRule(for:library.sortKey(filter)).sort == .created
        let time = created ? note.createdAt : note.editedAt
        let date: Date? = time > 0 ? Date(timeIntervalSince1970:Double(time)/1000) : nil
        let stamp = date.map { (created ? "Created " : "Edited ") + $0.formatted(date:.abbreviated,time:.shortened) }
        let labels: [String] = [displayTitle(note), note.pinned ? "Pinned" : "", note.shortcut ? "Starred" : "", preview,
                                fullPath ?? "", stamp ?? "", note.readOnly ? "Read only" : ""]
        let selected = chosen ?? (!compact && highlighted == note.id)
        return Button {
            if chosen == nil { show(note) }
            else if picked?.insert(note.id).inserted == false { picked?.remove(note.id) }
        } label: {
            MobileNoteRow(accent:accent,card:card,note:note,preview:preview,words:words,chosen:chosen,book:subtitle,compact:!store.preferences.showPreview && match.isEmpty,date:date)
                .padding(.horizontal, card ? 5 : 0)
                .frame(maxWidth:.infinity, minHeight:card ? (store.preferences.showPreview ? 154 : 98) : nil,
                       alignment:card ? .topLeading : .leading)
                .background {
                    if card { selectionBackground(selected, note: true).padding(.horizontal, -6) }
                }
                .themedText().contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityLabel(labels.filter { !$0.isEmpty }.joined(separator:", "))
        .accessibilityIdentifier("library.note." + note.id)
        .listRowInsets(EdgeInsets(top:0,leading:16,bottom:0,trailing:14))
        .listRowSeparator(.hidden)
        .listRowBackground(selectionBackground(selected, note: true))
        .id(note.id)
        .onAppear { visibleRows.ids.insert(note.id) }
        .onDisappear { visibleRows.ids.remove(note.id) }
    }

    private func noteRows(_ notes: [LibraryNote], _ filter: LibraryScope, _ library: LibraryCatalog, _ highlighted: String?) -> some View {
        ForEach(notes) { note in
            noteButton(note, filter, library, highlighted)
            .contextMenu { if picked == nil { noteActions(note, library) } }
            .swipeActions(edge: .leading, allowsFullSwipe: false) {
                if picked != nil { EmptyView() }
                else if filter == .templates {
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
                if picked == nil && canManageTrash(note) {
                    if filter == .trash {
                        if library.byID[note.notebookID]?.deletedAt == 0 {
                            Button("Restore") { restoreNotes([note.id]) }.tint(.green)
                        }
                    } else {
                        Button(role: .destructive) { trash([note]) } label: { Label("Trash", systemImage: "trash") }
                    }
                }
            }
        }
    }
}

private struct DashedRule: Shape {
    func path(in rect: CGRect) -> Path {
        Path { $0.move(to: CGPoint(x: rect.minX, y: rect.midY)); $0.addLine(to: CGPoint(x: rect.maxX, y: rect.midY)) }
    }
}

private struct MobileNoteRow: View {
    let accent: String
    let card: Bool
    let note: LibraryNote
    let preview: String
    let words: [String]
    /// Nil unless the list is selecting notes.
    let chosen: Bool?
    let book: String?
    let compact: Bool
    let date: Date?
    @Environment(\.dynamicTypeSize) private var typeSize

    private var titleFont: Font {
        switch accent {
        case "Teal": return .headline.weight(.bold)
        case "Indigo": return .subheadline.weight(.semibold)
        case "Rose": return .system(.headline, design: .serif).italic()
        case "Olive": return .system(.title3, design: .serif).bold()
        case "Mocha": return .system(.headline, design: .serif)
        default: return .subheadline.weight(.medium)
        }
    }

    private var breathingRoom: CGFloat {
        switch accent {
        case "Teal": return 10
        case "Indigo": return 4
        case "Rose": return 16
        case "Olive": return 13
        case "Mocha": return 12
        default: return 6
        }
    }

    private var title: some View {
        Text(MobileNoteText.marked(MobileNoteText.title(note),words:words))
            // The list's own design would replace the one in titleFont, and rounded has no italic.
            .font(titleFont).fontDesign(accent == "Rose" ? .serif : MobileTheme.named(accent)?.design).lineLimit(typeSize.isAccessibilitySize ? nil : card || (accent == "Olive" && !compact) ? 2 : 1)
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

    // One run of text, so the preview starts right after the notebook name at
    // any width or type size. A long name gives way before the preview does.
    private var details: Text {
        let text = Text(MobileNoteText.marked(preview,words:words))
        guard let book else { return text }
        let limit = preview.isEmpty || typeSize.isAccessibilitySize ? 80 : 20
        let name = book.count > limit ? book.prefix(limit - 1).trimmingCharacters(in:.whitespaces) + "…" : book
        let label = Text(name).fontWeight(.medium)
        return preview.isEmpty ? label : label + Text(" · ") + text
    }

    var body: some View {
        HStack(spacing:12) {
            if accent == "Mocha", !compact, !typeSize.isAccessibilitySize, chosen == nil, let date {
                VStack(spacing: 0) {
                    Text(date, format: .dateTime.month(.abbreviated)).font(.caption2).textCase(.uppercase)
                    Text(date, format: .dateTime.day()).font(.title2.weight(.medium))
                    if !Calendar.current.isDate(date, equalTo: .now, toGranularity: .year) {
                        Text(date, format: .dateTime.year()).font(.caption2)
                    }
                }.frame(minWidth: 38).foregroundStyle(.secondary).accessibilityHidden(true)
            }
            if let chosen {
                Image(systemName:chosen ? "checkmark.circle.fill" : "circle").font(.title3)
                    .foregroundStyle(chosen ? Color.accentColor : .secondary)
            }
            VStack(alignment:.leading,spacing: compact ? 2 : accent == "Rose" ? 6 : 2) {
                if !compact && accent == "Mocha" {
                    title
                } else if card || (!compact && (accent == "Rose" || accent == "Teal")) {
                    HStack(spacing: 6) {
                        dateLabel
                        badges
                    }
                    .font(.caption.bold())
                    .foregroundStyle(.secondary)
                    title
                } else if typeSize.isAccessibilitySize {
                    title
                    HStack { badges; dateLabel }.font(.caption).foregroundStyle(.secondary)
                } else {
                    HStack(spacing:6) {
                        title
                        Spacer(minLength:2)
                        badges
                        dateLabel.fontDesign(accent == "Indigo" ? .monospaced : MobileTheme.named(accent)?.design).foregroundStyle(.secondary).fixedSize().layoutPriority(1)
                    }.font(.caption)
                }
                if !compact || typeSize.isAccessibilitySize {
                    if accent == "Indigo" && !typeSize.isAccessibilitySize {
                        HStack(spacing: 8) {
                            if let book {
                                Text(book).font(.system(.caption, design: .monospaced))
                                    .lineLimit(1).frame(maxWidth: 100, alignment: .leading)
                                if !preview.isEmpty { Divider().frame(height: 14) }
                            }
                            Text(MobileNoteText.marked(preview, words: words)).lineLimit(1).font(.footnote)
                        }.foregroundStyle(.secondary)
                    } else if book != nil || !preview.isEmpty {
                        details.lineLimit(card || typeSize.isAccessibilitySize ? 3 : ["Olive", "Rose"].contains(accent) ? 2 : 1).font(.footnote).foregroundStyle(.secondary)
                    }
                }
                if accent == "Mocha" && !compact {
                    HStack(spacing: 6) {
                        if let date, !typeSize.isAccessibilitySize, chosen == nil {
                            Text(date, style: .time)
                        } else {
                            dateLabel
                        }
                        badges
                    }
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.top, 6)
                    .overlay(alignment: .top) {
                        DashedRule().stroke(.secondary.opacity(0.4), style: StrokeStyle(lineWidth: 1, dash: [3, 3]))
                            .frame(height: 1)
                    }
                    .padding(.top, 4)
                }
            }
        }
        .padding(.leading, accent == "Teal" ? 15 : accent == "Mocha" ? 9 : accent == "Rose" ? 7 : 0)
        .padding(.trailing, accent == "Rose" || accent == "Mocha" ? 8 : 0)
        .padding(.vertical, compact ? 3 : breathingRoom)
        .frame(minHeight: compact ? 44 : 48, alignment: .leading)
    }
}
