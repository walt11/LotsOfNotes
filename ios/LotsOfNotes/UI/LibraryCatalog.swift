import Foundation

enum LibraryScope: Hashable {
    case all, tasks, quick, shelf, shared, templates, trash
    case notebook(String), tag(String)

    var isShelf: Bool { self == .shelf || self == .shared }
}

struct LibraryQuery {
    enum Filter: String, CaseIterable {
        case attachment = "has:attachment", task = "is:task", conflict = "is:conflict", pending = "is:pending"
        case pinned = "is:pinned", starred = "is:starred"

        var label: String {
            switch self {
            case .attachment: "Attachments"
            case .task: "Open tasks"
            case .conflict: "Conflicts"
            case .pending: "Waiting to upload"
            case .pinned: "Pinned"
            case .starred: "Quick Access"
            }
        }

        var icon: String {
            switch self {
            case .attachment: "paperclip"
            case .task: "checklist"
            case .conflict: "doc.on.doc"
            case .pending: "arrow.up.circle"
            case .pinned: "pin"
            case .starred: "star"
            }
        }
    }
    let words: [String]
    let filters: Set<Filter>
    init(_ text: String) {
        let tokens = text.split(whereSeparator: \.isWhitespace)
        filters = Set(tokens.compactMap { Filter(rawValue:$0.lowercased()) })
        words = tokens.filter { Filter(rawValue:$0.lowercased()) == nil }.map(String.init)
    }

    func toggling(_ key: Filter) -> String {
        let next = filters.symmetricDifference([key])
        return (words + Filter.allCases.filter(next.contains).map(\.rawValue)).joined(separator: " ")
    }

    func excerpt(in note: LibraryNote, tags: [String], filenames: @autoclosure () -> [String] = []) -> String {
        guard !words.isEmpty else { return "" }
        let body = MobileNoteText.plain(note.body, markup: note.markupLanguage)
        let options: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive]
        for word in words {
            if let hit = body.range(of:word, options:options, locale:.current) {
                let start = body.index(hit.lowerBound, offsetBy:-12, limitedBy:body.startIndex) ?? body.startIndex
                let visible = body[start...].prefix(140)
                return (start == body.startIndex ? "" : "…") + String(visible)
            }
        }
        if let file = filenames().first(where: { name in words.contains { name.localizedStandardContains($0) } }) {
            return "File · " + file
        }
        let matching = tags.filter { tag in words.contains { tag.localizedStandardContains($0) } }
        return matching.map { "#" + $0 }.joined(separator: "  ")
    }
}

extension LibraryAppLink {
    struct Destination {
        let space: String
        let scope: LibraryScope
        let note: LibraryNote?
    }

    @MainActor func requiresUnlock(in store: LibraryStore) -> Bool {
        guard !store.applicationLocked, !store.isUnlocked, store.hasProtectedItems,
              store.data.items[id]?.type == (kind == .note ? 1 : 2) else { return false }
        return kind == .note ? store.isProtected(noteID: id) : store.isProtected(notebookID: id)
    }

    /// Resolve against the full readable library, independently of the current search or space.
    @MainActor func destination(in store: LibraryStore) -> Destination? {
        let note: LibraryNote?
        switch kind {
        case .note:
            guard store.canRead(noteID: id), let value = store.note(id: id) else { return nil }
            note = value
        case .notebook:
            note = nil
        }
        let notebookID = note?.notebookID ?? id
        guard store.canRead(notebookID: notebookID),
              let book = store.visibleNotebooks.first(where: { $0.id == notebookID }),
              note != nil || book.deletedAt == 0 else { return nil }
        var scope = LibraryScope.notebook(book.id)
        if let note {
            if note.deletedAt > 0 { scope = .trash }
            else if store.templates.contains(where: { $0.id == note.id }) { scope = .templates }
        }
        return Destination(space: book.spaceID ?? "personal", scope: scope, note: note)
    }
}

extension LibraryStore {
    /// Disambiguate matching display titles using only visible parent names.
    func noteLocation(_ target: LibraryNote) -> String {
        var cursor: String? = target.notebookID
        var seen = Set<String>(), parts = [String]()
        var space = "Personal"
        while let id = cursor, seen.insert(id).inserted,
              let book = visibleNotebooks.first(where: { $0.id == id }) {
            if let name = spaces.first(where: { $0.id == book.spaceID })?.title { space = name }
            parts.append(book.title)
            cursor = book.parentID
        }
        return ([space] + parts.reversed()).joined(separator:" › ")
    }
}

struct LibraryCatalog {
    private let spaceID: String
    private let tree: LibraryNotebookTree?
    let books: [LibraryNotebook]
    let allLiveBooks: [LibraryNotebook]
    let trashedBooks: [LibraryNotebook]
    let active: [LibraryNote]
    let templates: [LibraryNote]
    let trash: [LibraryNote]
    let tags: [LibraryTag]
    let counts: [String: Int]
    private let pendingIDs: Set<String>
    private let store: LibraryStore
    let manualOrders: [String: [String]]
    let byID: [String: LibraryNotebook]
    let tagNames: [String: String]

    @MainActor init(store: LibraryStore, space: String, appLocked: Bool = false) {
        spaceID = space
        tree = appLocked ? nil : store.notebookTrees[space]
        manualOrders = appLocked ? [:] : store.manualOrders
        let templateFolders = store.templateNotebookIDs
        let safeBooks = appLocked ? [] : store.visibleNotebooks
        let sorted = safeBooks.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
        self.byID = Dictionary(uniqueKeysWithValues: safeBooks.map { ($0.id, $0) })
        self.allLiveBooks = sorted.filter { $0.deletedAt == 0 && !templateFolders.contains($0.id) }
        let spaceBooks = sorted.filter { ($0.spaceID ?? "personal") == space }
        self.books = spaceBooks.filter { $0.deletedAt == 0 && !templateFolders.contains($0.id) }
        self.trashedBooks = spaceBooks.filter { $0.deletedAt > 0 }
        let inSpace = Set(spaceBooks.map(\.id))
        let readable = appLocked ? [] : store.visibleNotes.filter { note in
            templateFolders.contains(note.notebookID) || inSpace.contains(note.notebookID) || !note.notebookIDs.isDisjoint(with: inSpace)
        }
        let templateIDs = Set(store.templates.map(\.id))
        self.active = readable.filter { $0.deletedAt == 0 && !templateIDs.contains($0.id) }
        self.templates = readable.filter { $0.deletedAt == 0 && templateIDs.contains($0.id) }
        // A note can be restored in any space where it appeared. Only the
        // primary notebook's space can permanently remove it via Empty Trash.
        self.trash = readable.filter {
            $0.deletedAt > 0 && (inSpace.contains($0.notebookID) || !$0.notebookIDs.isDisjoint(with: inSpace))
        }
        var count = [String: Int](), usedTags = Set<String>()
        for note in active {
            for id in note.notebookIDs.union([note.notebookID]) { count[id, default: 0] += 1 }
            usedTags.formUnion(note.tagIDs)
        }
        // A tag edit queues a link (including a link deletion), not a note edit.
        pendingIDs = appLocked ? [] : Set(store.data.pending.values.compactMap { change -> String? in
            switch change.item.type {
            case 1: return change.item.id
            case 6: return change.item.fields["note_id"]
            default: return nil
            }
        })
        self.store = store
        self.counts = count
        self.tags = store.tags.filter { usedTags.contains($0.id) }.sorted {
            $0.title.localizedStandardCompare($1.title) == .orderedAscending
        }
        // Trash and template notes may have tags unused by any active note.
        self.tagNames = Dictionary(uniqueKeysWithValues: (appLocked ? [] : store.tags).map { ($0.id, $0.title) })
    }

    func inOtherTrash(_ note: LibraryNote) -> Bool {
        (byID[note.notebookID]?.spaceID ?? "personal") != spaceID
    }

    var canEmptyTrash: Bool {
        !trashedBooks.isEmpty || trash.contains { !inOtherTrash($0) }
    }

    func title(_ scope: LibraryScope) -> String {
        switch scope {
        case .all: return "All Notes"
        case .tasks: return "To-do"
        case .quick: return "Quick Access"
        case .shelf: return "Notebooks"
        case .shared: return "Shared Notebooks"
        case .templates: return "Templates"
        case .trash: return "Trash"
        case .notebook(let id): return byID[id]?.title ?? "Notebook"
        case .tag(let id): return tagNames[id].map { "#" + $0 } ?? "Tag"
        }
    }

    /// Resolve against readable notebooks in this space. An additional
    /// membership must never switch spaces or disclose a hidden parent.
    @MainActor func revealTarget(noteID: String, scope: LibraryScope) -> String? {
        guard let tree, scope != .trash, scope != .templates, store.canRead(noteID: noteID),
              let note = store.note(id: noteID), note.deletedAt == 0 else { return nil }
        func available(_ id: String) -> Bool {
            tree.byID[id] != nil && store.canRead(notebookID: id)
        }
        if case .notebook(let id) = scope, id == note.notebookID || note.notebookIDs.contains(id),
           available(id) { return id }
        if available(note.notebookID) { return note.notebookID }
        return books.first { note.notebookIDs.contains($0.id) && store.canRead(notebookID: $0.id) }?.id
    }

    @MainActor func filenames(_ note: LibraryNote) -> [String] {
        guard let item = store.data.items[note.id], store.canRead(noteID:note.id),
              item.body.contains(":/") || item.body.localizedCaseInsensitiveContains("data-resource-id") ||
                (item.fields["markup_language"] != "2" && item.body.contains("&#")) else { return [] }
        return store.resourceIDs(in:item).compactMap {
            store.resource(id:$0,noteID:note.id)?.title
        }.sorted()
    }

    func sortKey(_ scope: LibraryScope) -> String? {
        switch scope {
        case .notebook(let id): LibraryPreferences.notebookSortKey(id)
        case .tag(let id): "tag:" + spaceID + ":" + id
        default: nil
        }
    }

    @MainActor func notes(_ scope: LibraryScope, query: String, preferences: LibraryPreferences) -> [LibraryNote] {
        let candidates: [LibraryNote]
        switch scope {
        case .shelf, .shared: return []
        case .all: candidates = active
        case .quick: candidates = active.filter(\.shortcut)
        case .tasks: candidates = active.filter(MobileNoteText.hasToDo)
        case .templates: candidates = templates
        case .trash: candidates = trash
        case .tag(let id): candidates = active.filter { $0.tagIDs.contains(id) }
        case .notebook(let id): candidates = active.filter { $0.notebookID == id || $0.notebookIDs.contains(id) }
        }
        let key = sortKey(scope)
        let sorting = preferences.sortRule(for:key)
        var manualRanks: [String: Int] = [:]
        // Standard sorts on this device never erase the synced arrangement.
        if case .notebook(let id) = scope, let key, preferences.listSorts?[key] == nil {
            for (index, noteID) in (manualOrders[id] ?? []).enumerated() { manualRanks[noteID] = index }
        }
        let parsed = LibraryQuery(query)
        let filters = parsed.filters, words = parsed.words
        // A title sort compares each row many times. Derive each first line
        // only once and keep the cache local to this visible snapshot.
        var names: [String: String] = [:]
        func name(_ note: LibraryNote) -> String {
            if !note.title.isEmpty { return note.title }
            if let cached = names[note.id] { return cached }
            let value = MobileNoteText.title(note)
            names[note.id] = value
            return value
        }
        return candidates.filter { note in
            if filters.contains(.conflict) && !note.isConflict { return false }
            if filters.contains(.pending) && !pendingIDs.contains(note.id) { return false }
            if filters.contains(.pinned) && !note.pinned { return false }
            if filters.contains(.starred) && !note.shortcut { return false }
            if filters.contains(.task) && scope != .tasks && !MobileNoteText.hasToDo(note) { return false }
            let files = filters.contains(.attachment) ? filenames(note) : nil
            if files?.isEmpty == true { return false }
            if words.isEmpty { return true }
            let searchable = ([name(note), MobileNoteText.plain(note.body, markup: note.markupLanguage)] +
                note.tagIDs.compactMap { tagNames[$0] }).joined(separator: " ")
            let missing = words.filter { searchable.range(of:$0, options:[.diacriticInsensitive,.caseInsensitive], locale:.current) == nil }
            guard !missing.isEmpty else { return true }
            let names = files ?? filenames(note)
            return missing.allSatisfy { word in names.contains { $0.localizedStandardContains(word) } }
        }.sorted { a, b in
            if scope == .trash, inOtherTrash(a) != inOtherTrash(b) { return !inOtherTrash(a) }
            if a.pinned != b.pinned { return a.pinned }
            let left = manualRanks[a.id] ?? Int.max, right = manualRanks[b.id] ?? Int.max
            if left != right { return left < right }
            switch sorting.sort {
            case .title:
                let result = name(a).localizedStandardCompare(name(b))
                if result != .orderedSame { return sorting.descending ? result == .orderedDescending : result == .orderedAscending }
            case .created:
                if a.createdAt != b.createdAt { return sorting.descending ? a.createdAt > b.createdAt : a.createdAt < b.createdAt }
            case .updated:
                if a.editedAt != b.editedAt { return sorting.descending ? a.editedAt > b.editedAt : a.editedAt < b.editedAt }
            }
            return a.id < b.id
        }
    }

    // The first result is a default only when the user has not opened a note.
    // Saving an edit can remove the active document from the filtered results.
    static func selection(_ preferred: String?, in notes: [LibraryNote]) -> LibraryNote? {
        guard let preferred else { return notes.first }
        return notes.first { $0.id == preferred }
    }

    @MainActor func detail(_ preferred: String?, scope: LibraryScope, results: [LibraryNote]) -> LibraryNote? {
        guard let preferred = preferred ?? results.first?.id, store.canRead(noteID:preferred),
              let live = store.note(id:preferred), (live.deletedAt > 0) == (scope == .trash) else { return nil }
        let candidates: [LibraryNote]
        switch scope {
        case .trash: candidates = trash
        case .templates: candidates = templates
        case .shared, .shelf: return nil
        default: candidates = active
        }
        return candidates.contains(where:{ $0.id == preferred }) ? live : nil
    }

    // Scope values travel inside the same organization record as the Mac client.
    func searchScope(_ scope: LibraryScope) throws -> String? {
        switch scope {
        case .all: return nil
        case .tasks: return "tasks"
        case .quick: return "quick"
        case .templates: return "templates"
        case .trash: return "trash"
        case .notebook(let id):
            guard books.contains(where:{ $0.id == id }) else { throw LibraryError.unavailable }
            return "book:" + id
        case .tag(let id):
            guard let name = tagNames[id] else { throw LibraryError.unavailable }
            return "tag:" + name
        case .shelf, .shared: throw LibraryError.unavailable
        }
    }

    func savedScope(_ value: String?) -> LibraryScope? {
        switch value {
        case nil, "", "all": return .all
        case "tasks": return .tasks
        case "quick": return .quick
        case "templates": return .templates
        case "trash": return .trash
        case let value? where value.hasPrefix("book:"):
            let id = String(value.dropFirst(5))
            return books.contains(where:{ $0.id == id }) ? .notebook(id) : nil
        case let value? where value.hasPrefix("tag:"):
            return tags.first(where:{ $0.title == String(value.dropFirst(4)) }).map { .tag($0.id) }
        default: return nil
        }
    }

    func visibleParentID(of id: String) -> String? { tree?.parentID(of: id) }

    func ancestorIDs(of id: String) -> Set<String> {
        var ancestors = Set<String>(), cursor = id
        while let parent = visibleParentID(of: cursor), parent != id, ancestors.insert(parent).inserted {
            cursor = parent
        }
        return ancestors
    }

    func siblings(of id: String, manual: Bool = false) -> [LibraryNotebook] {
        guard let tree, tree.byID[id] != nil else { return [] }
        return tree.children(of: tree.parentID(of: id), manual: manual)
    }

    @MainActor func arrangeNotebooks(parentID: String?, orderedIDs: [String]) throws {
        guard let tree else { throw LibraryBatchError.changed }
        try store.arrangeNotebooks(in: tree, parentID: parentID, orderedIDs: orderedIDs)
    }

    func rows(collapsed: Set<String>, query: String = "", manual: Bool = false)
        -> [(book: LibraryNotebook, depth: Int, hasChildren: Bool)] {
        guard let tree else { return [] }
        let words = query.split(whereSeparator: \.isWhitespace).map(String.init)
        var included = Set<String>()
        if !words.isEmpty {
            // Reveal only matching paths without changing the user's collapsed state.
            for book in books where words.allSatisfy({ book.title.localizedStandardContains($0) }) {
                var cursor: String? = book.id
                while let id = cursor, included.insert(id).inserted { cursor = tree.parentID(of: id) }
            }
        }
        func children(_ parent: String?) -> [LibraryNotebook] {
            let siblings = tree.children(of: parent, manual: manual)
            return words.isEmpty ? siblings : siblings.filter { included.contains($0.id) }
        }
        var stack = children(nil).reversed().map { ($0, 0) }
        var result: [(LibraryNotebook, Int, Bool)] = []
        while let (book, depth) = stack.popLast() {
            let nested = children(book.id)
            result.append((book, depth, !nested.isEmpty))
            if !words.isEmpty || !collapsed.contains(book.id) {
                for child in nested.reversed() { stack.append((child, depth + 1)) }
            }
        }
        return result
    }

    /// A blocked notebook can still contain ordinary writable notes. Never
    /// move a protected or hidden item out from under its protecting parent.
    @MainActor func movableNotes(from root:String) -> [LibraryNote] {
        guard byID[root] != nil else { return [] }
        let templates = store.templateNotebookIDs
        return store.visibleNotes.filter { note in
            note.deletedAt == 0 && !note.isConflict && !note.readOnly && !note.locked &&
            !store.isProtected(noteID:note.id) && !templates.contains(note.notebookID) &&
            nestedUnder(note.notebookID,parent:root) && (try? store.writableNote(note.id)) != nil
        }.sorted { MobileNoteText.title($0).localizedStandardCompare(MobileNoteText.title($1)) == .orderedAscending }
    }

    @MainActor func moveEligibleNote(_ note: LibraryNote, from root:String, to book: LibraryNotebook) throws {
        guard movableNotes(from:root).contains(note), !book.locked, !book.readOnly,
              store.visibleNotebooks.contains(book), book.deletedAt == 0, !nestedUnder(book.id,parent:root),
              note.shareID == book.shareID, !store.templateNotebookIDs.contains(book.id) else { throw LibraryError.stale }
        try store.moveNote(id:note.id,to:book.id)
    }

    func nestedUnder(_ id: String, parent: String) -> Bool {
        var current: String? = id, seen = Set<String>()
        while let value = current, seen.insert(value).inserted {
            if value == parent { return true }
            current = byID[value]?.parentID
        }
        return false
    }
}

extension MobileNoteText {
    private static let markdownPhoto = try! NSRegularExpression(pattern: #"!\[(?:\\.|[^\]\\])*\]\((?:\\.|[^)\\])*\)"#)

    struct TaskRow: Identifiable, Equatable {
        let id: Int, title: String, marker: NSRange
        let replacement: String
        var native: Bool { id == -1 }
    }
    private static let markdownTask = try! NSRegularExpression(
        pattern: #"^(?:[ \t]*>[ \t]?)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(\[ \])(?=[ \t]|$)"#)
    private static let fence = try! NSRegularExpression(pattern: #"^(?:[ \t]*>[ \t]?)*[ \t]*([~\x60]{3,})(.*)$"#)
    private static let literal = try! NSRegularExpression(pattern: #"(?s)<!--.*?(?:-->|$)|(\x60+)[^\n]*?\1"#)

    // Return offsets in the original UTF-16 source. Never search/replace task labels.
    @MainActor static func pending(_ note: LibraryNote) -> [TaskRow] {
        var rows: [TaskRow] = []
        if note.nativeTask {
            rows.append(TaskRow(id: -1, title: note.title.isEmpty ? "Complete to-do" : note.title,
                                marker: NSRange(location: 0, length: 0), replacement: ""))
        }
        let text = note.body as NSString
        let full = NSRange(location: 0, length: text.length)
        guard note.body.contains("<") || (note.markupLanguage == 1 && note.body.contains("[ ]")) else { return rows }
        func record(_ range: NSRange, _ value: String) {
            let start = NSMaxRange(range)
            let tail = text.substring(with: NSRange(location:start, length:min(800,text.length-start)))
            let end = tail.range(of:#"(?i)</(?:li|p|div)>|<(?:br|ul|ol|li)\b|\r|\n"#,options:.regularExpression)?.lowerBound ?? tail.endIndex
            let label = plain(String(tail[..<end]),markup:note.markupLanguage)
            rows.append(TaskRow(id:range.location,title:label.isEmpty ? "Open task" : label,marker:range,replacement:value))
        }
        var markdownMarkers: [NSRange] = []
        var excluded = IndexSet()
        if note.markupLanguage == 1 {
            var start = 0, openFence: String?
            var listIndents: [Int] = []
            while start < text.length {
                let line = text.lineRange(for: NSRange(location:start,length:0))
                defer { start = NSMaxRange(line) }
                let value = text.substring(with: line).trimmingCharacters(in:.newlines)
                let range = NSRange(value.startIndex...,in:value)
                let bounds = line.location..<NSMaxRange(line)
                let indentation = value.prefix(while: { $0 == " " || $0 == "\t" }).reduce(0) { $0 + ($1 == "\t" ? 4 : 1) }
                if openFence == nil && !value.trimmingCharacters(in:.whitespaces).isEmpty {
                    while let last = listIndents.last, last > indentation { listIndents.removeLast() }
                    if indentation >= (listIndents.last ?? 0) + 4 {
                        excluded.insert(integersIn: bounds)
                        continue
                    }
                    if let prefix = value.range(of: #"^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+"#, options:.regularExpression) {
                        listIndents.append(value.distance(from:value.startIndex,to:prefix.upperBound))
                    }
                }
                let match = fence.firstMatch(in:value,range:range)
                if let active = openFence {
                    excluded.insert(integersIn: bounds)
                    if let match, (value as NSString).substring(with:match.range(at:1)).hasPrefix(active),
                       (value as NSString).substring(with:match.range(at:2)).trimmingCharacters(in:.whitespaces).isEmpty { openFence = nil }
                } else if let match {
                    openFence = (value as NSString).substring(with:match.range(at:1))
                    excluded.insert(integersIn: bounds)
                } else if let match = markdownTask.firstMatch(in:value,range:range) {
                    let marker = match.range(at:1)
                    markdownMarkers.append(NSRange(location:start+marker.location,length:marker.length))
                }
            }
            for match in literal.matches(in:note.body,range:full) {
                excluded.insert(integersIn: match.range.location..<NSMaxRange(match.range))
            }
        }
        if note.body.contains("<") {
            var hidden: [String] = [], lists: [(task:Bool, checked:String?)] = []
            // Use the editor's explicit checkbox in preference to a class on the same list item.
            var items: [(depth:Int, marker:NSRange?, replacement:String)] = []
            func finishItem() {
                if let item = items.popLast(), let marker = item.marker { record(marker,item.replacement) }
            }
            var cursor = 0
            for match in NoteReferences.tokens.matches(in:note.body,range:full) {
                let offset = match.range.location
                if !hidden.isEmpty { excluded.insert(integersIn:cursor..<offset) }
                cursor = NSMaxRange(match.range)
                if excluded.contains(offset) { continue }
                excluded.insert(integersIn:offset..<cursor)
                let raw = text.substring(with:match.range)
                let source = raw as NSString
                guard let tag = NoteReferences.tag.firstMatch(in:raw,range:NSRange(location:0,length:source.length)) else { continue }
                let name = source.substring(with:tag.range(at:2)).lowercased()
                let closing = source.substring(with:tag.range(at:1)) == "/"
                if NoteReferences.hidden.contains(name) || name == "head" {
                    if closing, let i = hidden.lastIndex(of:name) { hidden.removeSubrange(i...) }
                    else if !closing && !raw.hasSuffix("/>") { hidden.append(name) }
                    continue
                }
                guard hidden.isEmpty else { continue }
                if closing {
                    if name == "li" && items.last?.depth == lists.count { finishItem() }
                    if name == "ul" || name == "ol" {
                        if items.last?.depth == lists.count { finishItem() }
                        _ = lists.popLast()
                    }
                    continue
                }
                guard ["ul","ol","li","input"].contains(name) else { continue }
                var attrs = [String:String](), ranges = [String:NSRange]()
                for attr in NoteReferences.attributes.matches(in:raw,range:NSRange(location:tag.range.length,length:source.length-tag.range.length)) {
                    let key = source.substring(with:attr.range(at:1)).lowercased()
                    if let v = (2...4).map({attr.range(at:$0)}).first(where:{$0.location != NSNotFound}) {
                        attrs[key] = source.substring(with:v).lowercased()
                        ranges[key] = v
                    } else { attrs[key] = "" }
                }
                let classes = Set((attrs["class"] ?? "").split(whereSeparator:\.isWhitespace))
                if name == "ul" || name == "ol" {
                    lists.append((classes.contains("joplin-checklist") || attrs["data-is-checklist"] == "1",attrs["data-checked"]))
                } else if name == "li" {
                    if items.last?.depth == lists.count { finishItem() }
                    let flag = attrs["data-checked"] ?? lists.last?.checked
                    let kind = attrs["data-list"]
                    var replacement: String?
                    if flag == "false" {
                        replacement = ranges["data-checked"].map { source.replacingCharacters(in:$0,with:"true") } ?? source.replacingCharacters(in:NSRange(location:tag.range.length,length:0),with:" data-checked=\"true\"")
                    } else if flag != "true", kind == "unchecked", let r = ranges["data-list"] {
                        replacement = source.replacingCharacters(in:r,with:"checked")
                    } else if flag != "true", kind != "checked", !classes.contains("checked"),
                              lists.last?.task == true || classes.contains("task-list-item") || attrs["data-type"] == "taskitem" {
                        if let r = ranges["class"] {
                            replacement = source.replacingCharacters(in:r,with:"checked " + source.substring(with:r))
                        } else { replacement = source.replacingCharacters(in:NSRange(location:tag.range.length,length:0),with:" class=\"checked\"") }
                    }
                    items.append((lists.count, replacement == nil ? nil : match.range, replacement ?? ""))
                } else if attrs["type"] == "checkbox" {
                    if !items.isEmpty && items.last?.depth == lists.count { items[items.count-1].marker = nil }
                    if attrs["checked"] == nil {
                        record(match.range,source.replacingCharacters(in:NSRange(location:tag.range.length,length:0),with:" checked"))
                    }
                }
            }
            if !hidden.isEmpty { excluded.insert(integersIn:cursor..<text.length) }
            while !items.isEmpty { finishItem() }
        }
        for range in markdownMarkers where !excluded.contains(range.location) { record(range,"[x]") }
        return rows.sorted { $0.id < $1.id }
    }
    @MainActor static func hasToDo(_ note: LibraryNote) -> Bool { !pending(note).isEmpty }

    @MainActor static func complete(_ task: TaskRow, in note: LibraryNote, store: LibraryStore) throws {
        guard let current = store.note(id:note.id), current.updatedAt == note.updatedAt,
              current.body == note.body, pending(current).contains(task) else { throw LibraryError.stale }
        guard !current.readOnly, current.deletedAt == 0 else { throw LibraryError.readOnly }
        if task.native {
            var row = try store.writableNote(note.id)
            row.fields["todo_completed"] = String(LibraryStore.now())
            try store.transaction { state in store.enqueue(row,in:&state) }
        } else {
            let body = (note.body as NSString).replacingCharacters(in:task.marker,with:task.replacement)
            try store.saveNote(id:note.id,title:current.title,body:body,expectedUpdatedAt:note.updatedAt)
        }
    }

    /// List text below the title, without repeating a title the note starts with.
    static func rowPreview(_ note: LibraryNote) -> String {
        let text = preview(note), heading = title(note)
        guard text.count >= heading.count, text.lowercased().hasPrefix(heading.lowercased()) else { return text }
        let rest = text.dropFirst(heading.count)
        guard rest.first?.isLetter != true, rest.first?.isNumber != true else { return text }
        return rest.trimmingCharacters(in:.whitespaces)
    }

    /// Marks search words the same way the search finds them.
    static func marked(_ text: String, words: [String]) -> AttributedString {
        var result = AttributedString(text)
        for word in words where !word.isEmpty {
            var from = text.startIndex
            while from < text.endIndex,
                  let hit = text.range(of:word, options:[.caseInsensitive,.diacriticInsensitive], range:from..<text.endIndex, locale:.current) {
                if let start = AttributedString.Index(hit.lowerBound, within:result),
                   let end = AttributedString.Index(hit.upperBound, within:result) {
                    result[start..<end].inlinePresentationIntent = .stronglyEmphasized
                }
                from = hit.upperBound > from ? hit.upperBound : text.index(after:from)
            }
        }
        return result
    }

    static func preview(_ note: LibraryNote) -> String {
        var source = note.body
        if note.markupLanguage == 1 && source.contains("![") {
            source = markdownPhoto.stringByReplacingMatches(in:source,range:NSRange(source.startIndex...,in:source),withTemplate:" ")
        }
        let text = plain(source, markup: note.markupLanguage)
        if text.isEmpty && (source != note.body || note.body.range(of:"<img", options:.caseInsensitive) != nil) { return "Image attachment" }
        return String(text.prefix(220))
    }
}
