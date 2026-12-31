import Foundation

enum LibraryScope: Hashable {
    case all, tasks, quick, shelf, shared, templates, trash
    case notebook(String), tag(String)

    var isShelf: Bool { self == .shelf || self == .shared }
}

struct LibraryQuery {
    enum Filter: String, CaseIterable {
        case attachment = "has:attachment", task = "is:task", conflict = "is:conflict", pending = "is:pending"
        case uncategorized = "is:uncategorized"
        case today = "is:today", untagged = "is:untagged", published = "is:published"
        case pinned = "is:pinned", starred = "is:starred"

        var label: String {
            switch self {
            case .uncategorized: "Inbox only"
            case .today: "Today"
            case .untagged: "Untagged"
            case .published: "Published"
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
            case .uncategorized: "tray"
            case .today: "calendar"
            case .untagged: "tag.slash"
            case .published: "globe"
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
                var start = body.index(hit.lowerBound, offsetBy:-12, limitedBy:body.startIndex) ?? body.startIndex
                let prefix = body[..<start].suffix(19)
                if let space = prefix.lastIndex(where: { $0.isWhitespace }) {
                    start = body.index(after: space)
                } else if prefix.count < 19 { start = body.startIndex }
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

// Notebook IDs are unique across spaces. Store only explicit disclosures,
// so loading new descendants during sync never expands the whole sidebar.
struct NotebookExpansion: RawRepresentable, Equatable {
    private(set) var ids: Set<String>

    init(rawValue: String = "") {
        ids = Set(rawValue.split(separator: ",").map(String.init))
    }

    var rawValue: String { ids.sorted().joined(separator: ",") }

    mutating func toggle(_ id: String, in library: LibraryCatalog) {
        if !ids.insert(id).inserted {
            // Reopening a closed branch reveals only its immediate children.
            ids = ids.filter { !library.nestedUnder($0, parent: id) }
        }
    }

    mutating func revealParent(_ parent: String?, in library: LibraryCatalog) {
        var next = parent, seen = Set<String>()
        while let id = next, seen.insert(id).inserted, let book = library.byID[id] {
            ids.insert(id)
            next = book.parentID
        }
    }
}

extension LibraryNotebook {
    var isPersonalInbox: Bool {
        parentID == nil && shareID.isEmpty && !locked && title == "Inbox"
    }
}

struct LibraryCatalog {
    private let spaceID: String
    let sidebar: [String:String]
    func ordered<T:Identifiable>(_ items:[T], key:String) -> [T] where T.ID == String {
        var ranks = [String:Int]()
        for (index,id) in sidebar[key,default:""].split(separator:",").enumerated() { ranks[String(id)] = index }
        if key == "tree."+spaceID {
            for book in books where book.isPersonalInbox { ranks[book.id] = -1 }
        }
        return items.sorted { ranks[$0.id,default:Int.max] < ranks[$1.id,default:Int.max] }
    }
    func shown(_ id:String) -> Bool { sidebar["muted."+id] != "1" }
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
        sidebar = appLocked ? [:] : store.sidebar
        spaceID = space
        manualOrders = appLocked ? [:] : store.manualOrders
        let templateFolders = store.templateNotebookIDs
        let safeBooks = appLocked ? [] : store.visibleNotebooks
        let sorted = safeBooks.sorted {
            if $0.isPersonalInbox != $1.isPersonalInbox { return $0.isPersonalInbox }
            return $0.title.localizedStandardCompare($1.title) == .orderedAscending
        }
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
        self.trash = readable.filter { $0.deletedAt > 0 && inSpace.contains($0.notebookID) }
        var count = [String: Int](), usedTags = Set<String>()
        for note in active {
            for id in note.notebookIDs.union([note.notebookID]) { count[id, default: 0] += 1 }
            usedTags.formUnion(note.tagIDs)
        }
        pendingIDs = appLocked ? [] : Set(store.data.pending.values.map(\.item.id))
        self.store = store
        self.counts = count
        self.tags = store.tags.filter { usedTags.contains($0.id) }.sorted {
            $0.title.localizedStandardCompare($1.title) == .orderedAscending
        }
        // Trash and template notes may have tags unused by any active note.
        self.tagNames = Dictionary(uniqueKeysWithValues: (appLocked ? [] : store.tags).map { ($0.id, $0.title) })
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
        let filters = parsed.filters
        let tags = parsed.words.filter { $0.lowercased().hasPrefix("tag:") }.map { String($0.dropFirst(4)).replacingOccurrences(of:"%20",with:" ") }
        let words = parsed.words.filter { !$0.lowercased().hasPrefix("tag:") }
        let folded = words.map(MobileNoteText.folded)
        var titles: [String]?, matches = [String:Bool]()
        func named(_ word: String) -> Bool {
            if let known = matches[word] { return known }
            let all = titles ?? store.data.items.values.filter { $0.type == 4 }.map(\.title)
            titles = all
            let found = all.contains { $0.localizedStandardContains(word) }
            matches[word] = found
            return found
        }
        return candidates.filter { note in
            if filters.contains(.uncategorized) {
                guard let home = byID[note.notebookID], home.title == "Inbox", home.parentID == nil,
                      home.shareID.isEmpty, note.notebookIDs.subtracting([home.id]).isEmpty else { return false }
            }
            if filters.contains(.today) && !Calendar.current.isDateInToday(Date(timeIntervalSince1970:Double(note.editedAt)/1000)) { return false }
            if filters.contains(.untagged) && !note.tagIDs.isEmpty { return false }
            if filters.contains(.published) && sidebar["published."+note.id] != "1" { return false }
            if !tags.allSatisfy({ name in note.tagIDs.contains { tagNames[$0]?.caseInsensitiveCompare(name) == .orderedSame } }) { return false }
            if filters.contains(.conflict) && !note.isConflict { return false }
            if filters.contains(.pending) && !pendingIDs.contains(note.id) { return false }
            if filters.contains(.pinned) && !note.pinned { return false }
            if filters.contains(.starred) && !note.shortcut { return false }
            if filters.contains(.task) && scope != .tasks && !MobileNoteText.hasToDo(note) { return false }
            let files = filters.contains(.attachment) ? filenames(note) : nil
            if files?.isEmpty == true { return false }
            if words.isEmpty { return true }
            let text = store.searchBody(note) {
                MobileNoteText.folded(note.title + "\n" + MobileNoteText.plain(note.body, markup: note.markupLanguage))
            }
            let missing = zip(words, folded).filter { word, folded in
                !MobileNoteText.contains(folded, in: text) && !note.tagIDs.contains {
                    tagNames[$0]?.range(of:word, options:[.diacriticInsensitive,.caseInsensitive], locale:.current) != nil
                }
            }.map(\.0)
            guard !missing.isEmpty else { return true }
            // Finding a file's name inside a note parses it. Check first that such a file exists.
            guard missing.allSatisfy(named) else { return false }
            let names = files ?? filenames(note)
            return missing.allSatisfy { word in names.contains { $0.localizedStandardContains(word) } }
        }.sorted { a, b in
            if a.pinned != b.pinned { return a.pinned }
            let left = manualRanks[a.id] ?? Int.max, right = manualRanks[b.id] ?? Int.max
            if left != right { return left < right }
            switch sorting.sort {
            case .title:
                let result = a.title.localizedStandardCompare(b.title)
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

    struct TreeRow {
        let book: LibraryNotebook
        let depth: Int
        let hasChildren: Bool
        let family: Int
        // One entry per visible indent. True if another sibling follows.
        let guides: [Bool]
    }

    func subnotebooks(in filter: LibraryScope) -> [LibraryNotebook] {
        guard case .notebook(let parent) = filter, books.contains(where: { $0.id == parent }) else { return [] }
        let children = books.filter { $0.parentID == parent && $0.id != parent && shown($0.id) }
        return ordered(children, key:"tree."+parent)
    }

    func rows(expanded: Set<String>) -> [TreeRow] {
        let ids = Set(books.map(\.id))
        let children = Dictionary(grouping: books) { book -> String in
            guard let parent = book.parentID, ids.contains(parent) else { return "" }
            return parent
        }
        var seen = Set<String>(), result: [TreeRow] = []
        func walk(_ parent: String, depth: Int, family: Int, lines: [Bool]) {
            let siblings = ordered((children[parent] ?? []).filter { shown($0.id) }, key:"tree."+(parent.isEmpty ? spaceID : parent))
            for (index,book) in siblings.enumerated() where seen.insert(book.id).inserted {
                let hasChildren = children[book.id]?.contains(where:{ shown($0.id) }) == true
                let tone = depth == 0 ? (Int(book.id.prefix(3),radix:16) ?? 0) % 6 : family
                let guides = depth == 0 ? [] : Array(lines.suffix(3)) + [index < siblings.count-1]
                result.append(TreeRow(book:book,depth:depth,hasChildren:hasChildren,family:tone,guides:guides))
                if hasChildren && expanded.contains(book.id) {
                    walk(book.id,depth:depth+1,family:tone,lines:guides)
                }
            }
        }
        walk("",depth:0,family:0,lines:[])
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
        }.sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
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

enum MobileNoteText {
    private static let hidden = try! NSRegularExpression(pattern: #"(?is)<(script|style|head)\b[^>]*>.*?</\1\s*>"#)
    private static let links = try! NSRegularExpression(pattern: #"!?(?:\[([^\]]*)\])\([^)]*\)"#)
    private static let markdownPhoto = try! NSRegularExpression(pattern: #"!\[(?:\\.|[^\]\\])*\]\((?:\\.|[^)\\])*\)"#)
    private static let markdownPrefix = try! NSRegularExpression(pattern: #"(?m)^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|>\s?|\d+\.\s+)"#)
    private static let entities = try! NSRegularExpression(pattern: #"&(#(?:x[\da-fA-F]+|\d+)|amp|lt|gt|quot|apos|nbsp);"#)
    private static let entityText = ["amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'", "nbsp": " "]

    struct TaskRow: Identifiable, Equatable {
        let id: Int, title: String, marker: NSRange
        let replacement: String
        var native: Bool { id == -1 }
    }
    private static let markdownTask = try! NSRegularExpression(
        pattern: #"^(?:[ \t]*>[ \t]?)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(\[[ xX]\])(?=[ \t]|$)"#)
    private static let fence = try! NSRegularExpression(pattern: #"^(?:[ \t]*>[ \t]?)*[ \t]*([~\x60]{3,})(.*)$"#)
    private static let literal = try! NSRegularExpression(pattern: #"(?s)<!--.*?(?:-->|$)|(\x60+)[^\n]*?\1"#)

    // Return offsets in the original UTF-16 source. Never search/replace task labels.
    @MainActor static func pending(_ note: LibraryNote) -> [TaskRow] {
        checklistMarkers(note, includeCompleted: false)
    }

    @MainActor static func checklistMarkers(_ note: LibraryNote, includeCompleted: Bool) -> [TaskRow] {
        var rows: [TaskRow] = []
        if note.nativeTask {
            rows.append(TaskRow(id: -1, title: note.title.isEmpty ? "Complete to-do" : note.title,
                                marker: NSRange(location: 0, length: 0), replacement: ""))
        }
        let text = note.body as NSString
        let full = NSRange(location: 0, length: text.length)
        guard note.body.contains("<") || (note.markupLanguage == 1 && (includeCompleted || note.body.contains("[ ]"))) else { return rows }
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
                var checkedAttribute: NSRange?
                for attr in NoteReferences.attributes.matches(in:raw,range:NSRange(location:tag.range.length,length:source.length-tag.range.length)) {
                    let key = source.substring(with:attr.range(at:1)).lowercased()
                    if key == "checked" { checkedAttribute = attr.range }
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
                    if includeCompleted && flag == "true" {
                        replacement = ranges["data-checked"].map { source.replacingCharacters(in:$0,with:"false") }
                            ?? source.replacingCharacters(in:NSRange(location:tag.range.length,length:0),with:" data-checked=\"false\"")
                    } else if includeCompleted, kind == "checked", let r = ranges["data-list"] {
                        replacement = source.replacingCharacters(in:r,with:"unchecked")
                    } else if includeCompleted, classes.contains("checked"), let r = ranges["class"],
                              lists.last?.task == true || classes.contains("task-list-item") || attrs["data-type"] == "taskitem" {
                        let other = source.substring(with:r).split(whereSeparator: \.isWhitespace).filter { $0.lowercased() != "checked" }
                        replacement = source.replacingCharacters(in:r,with:other.joined(separator:" "))
                    } else if flag == "false" {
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
                    if includeCompleted, let checkedAttribute {
                        record(match.range,source.replacingCharacters(in:checkedAttribute,with:""))
                    } else if attrs["checked"] == nil {
                        record(match.range,source.replacingCharacters(in:NSRange(location:tag.range.length,length:0),with:" checked"))
                    }
                }
            }
            if !hidden.isEmpty { excluded.insert(integersIn:cursor..<text.length) }
            while !items.isEmpty { finishItem() }
        }
        for range in markdownMarkers where !excluded.contains(range.location) {
            if text.substring(with:range) == "[ ]" { record(range,"[x]") }
            else if includeCompleted { record(range,"[ ]") }
        }
        return rows.sorted { $0.id < $1.id }
    }
    @MainActor static func hasToDo(_ note: LibraryNote) -> Bool {
        note.nativeTask || (mayHaveTasks(note.body) && !pending(note).isEmpty)
    }

    /// Every open task spells out one of these. Skip parsing the other notes.
    private static let taskWords = ["check", "data-list", "task", "[ ]"].map { Array($0.utf8) }
    private static let hiddenWords = ["<script", "<style", "<head"].map { Array($0.utf8) }
    static func mayHaveTasks(_ body: String) -> Bool { mentions(taskWords, in: body) }

    /// Setting one bit lowercases ASCII letters. Other bytes may match too
    /// often, never too rarely, and the full parser decides afterwards.
    private static func mentions(_ words: [[UInt8]], in body: String) -> Bool {
        var body = body
        return body.withUTF8 { text in
            var starts = [Bool](repeating: false, count: 256)
            for word in words { starts[Int(word[0] | 0x20)] = true }
            return starts.withUnsafeBufferPointer { starts in
                for i in 0..<text.count where starts[Int(text[i] | 0x20)] {
                    for word in words where i + word.count <= text.count {
                        if word.indices.allSatisfy({ text[i + $0] | 0x20 == word[$0] | 0x20 }) { return true }
                    }
                }
                return false
            }
        }
    }

    /// Search ignores case and accents. Fold once, then compare plain bytes.
    static func folded(_ text: String) -> String {
        var value = text.folding(options:[.caseInsensitive,.diacriticInsensitive], locale:.current)
        value.makeContiguousUTF8()
        return value
    }
    static func contains(_ word: String, in text: String) -> Bool {
        var word = word, text = text
        return text.withUTF8 { text in
            word.withUTF8 { word in
                guard let start = text.baseAddress, let first = word.baseAddress else { return false }
                return memmem(start, text.count, first, word.count) != nil
            }
        }
    }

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

    static func plain(_ value: String, markup: Int) -> String {
        func replace(_ expr: NSRegularExpression, _ s: String, with replacement: String) -> String {
            expr.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: replacement)
        }
        // Most notes have no such element. The pattern would scan each tag.
        let hides = mentions(hiddenWords, in: value)
        var text = hides ? replace(hidden, value, with: "") : value
        text = withoutTags(text)
        if markup == 1 {
            text = replace(markdownPrefix, replace(links, text, with: "$1"), with: "")
            for mark in ["**", "__", "`", "~~"] { text = text.replacingOccurrences(of: mark, with: "") }
        }
        return collapsed(decodeEntities(text))
    }

    /// Replaces each comment and complete tag with a space. A quoted value can
    /// contain an angle bracket. An unfinished tag stays visible as text.
    static func withoutTags(_ value: String) -> String {
        var value = value
        return value.withUTF8 { text in
            let count = text.count
            func end(_ start: Int) -> Int? {
                var i = start + 1
                if i + 2 < count, text[i] == 0x21, text[i + 1] == 0x2D, text[i + 2] == 0x2D {
                    i += 3
                    while i + 2 < count {
                        if text[i] == 0x2D, text[i + 1] == 0x2D, text[i + 2] == 0x3E { return i + 3 }
                        i += 1
                    }
                    return count
                }
                if i < count, text[i] == 0x2F { i += 1 }
                guard i < count, (0x61...0x7A).contains(text[i] | 0x20) else { return nil }
                while i < count {
                    let byte = text[i]
                    i += 1
                    if byte == 0x3E { return i }
                    if byte == 0x3C { return nil }
                    if byte == 0x22 || byte == 0x27 {
                        while i < count, text[i] != byte { i += 1 }
                        guard i < count else { return nil }
                        i += 1
                    }
                }
                return nil
            }
            var output = [UInt8]()
            output.reserveCapacity(count)
            var i = 0
            while i < count {
                if text[i] == 0x3C, let next = end(i) { output.append(0x20); i = next }
                else { output.append(text[i]); i += 1 }
            }
            return String(decoding: output, as: UTF8.self)
        }
    }

    private static func collapsed(_ text: String) -> String {
        var output = String.UnicodeScalarView(), gap = false
        for scalar in text.unicodeScalars {
            if scalar.isASCII ? scalar.value == 0x20 || (0x09...0x0D).contains(scalar.value) : scalar.properties.isWhitespace {
                gap = !output.isEmpty
            } else {
                if gap { output.append(" "); gap = false }
                output.append(scalar)
            }
        }
        return String(output)
    }

    private static func decodeEntities(_ text: String) -> String {
        guard text.utf8.contains(0x26) else { return text }
        let raw = text as NSString
        let decoded = NSMutableString(string: text)
        for match in entities.matches(in: text, range: NSRange(location: 0, length: raw.length)).reversed() {
            let key = raw.substring(with: match.range(at: 1))
            let code = key.hasPrefix("#x") ? UInt32(key.dropFirst(2), radix: 16) : UInt32(key.dropFirst(), radix: 10)
            if let replacement = entityText[key] ?? code.flatMap(Unicode.Scalar.init).map(String.init) {
                decoded.replaceCharacters(in: match.range, with: replacement)
            }
        }
        return decoded as String
    }

    private static func widgetColor(_ value: String) -> Int? {
        if value.hasPrefix("#") {
            let digits = value.dropFirst()
            if digits.count == 3 { return Int(digits.map { "\($0)\($0)" }.joined(), radix:16) }
            if digits.count == 6 { return Int(digits,radix:16) }
        }
        if (value.hasPrefix("rgb(") || value.hasPrefix("rgba(")), value.hasSuffix(")") {
            let parts = value.drop(while: { $0 != "(" }).dropFirst().dropLast().split(separator:",")
                .map { $0.trimmingCharacters(in:.whitespaces) }
            guard parts.count == 3 || (parts.count == 4 && Double(parts[3]) == 1) else { return nil }
            let rgb = parts.prefix(3).compactMap { UInt8($0) }
            if rgb.count == 3 { return rgb.reduce(0) { $0 * 256 + Int($1) } }
        }
        return ["red":0xff0000,"orange":0xffa500,"yellow":0xffff00,"green":0x008000,"blue":0x0000ff,
                "purple":0x800080,"pink":0xffc0cb,"black":0,"white":0xffffff,"gray":0x808080][value]
    }

    private static func widgetStyle(_ tag: String, _ attrs: [String:String], parent: WidgetStyle,
                                    intent: inout InlinePresentationIntent) -> WidgetStyle {
        var style = parent
        switch tag {
        case "h1","h2","h3","h4","h5","h6":
            style.heading = Int(tag.dropFirst())
            intent.insert(.stronglyEmphasized)
        case "summary","th","strong","b": intent.insert(.stronglyEmphasized)
        case "em","i": intent.insert(.emphasized)
        case "del","strike","s": intent.insert(.strikethrough)
        case "p": style.paragraph = true
        case "blockquote": style.quote = true
        case "pre": style.codeBlock = true; intent.insert(.code)
        case "code","kbd","tt": intent.insert(.code)
        case "u","ins": style.underline = true
        case "mark": style.highlight = 0xffdf84
        case "font": style.ink = attrs["color"].flatMap(widgetColor) ?? style.ink
        case "a" where attrs["href"] != nil || attrs["data-lon-href"] != nil:
            style.link = true
            style.underline = true
        default: break
        }
        for property in (attrs["style"] ?? "").split(separator:";") {
            let pair = property.split(separator:":",maxSplits:1).map { $0.trimmingCharacters(in:.whitespaces) }
            guard pair.count == 2 else { continue }
            let value = pair[1]
            switch pair[0] {
            case "color": style.ink = widgetColor(value) ?? style.ink
            case "background","background-color": style.highlight = widgetColor(value) ?? style.highlight
            case "font-weight":
                if value == "bold" || (Int(value) ?? 0) >= 600 { intent.insert(.stronglyEmphasized) }
            case "font-style" where value == "italic": intent.insert(.emphasized)
            case "text-decoration","text-decoration-line":
                if value.contains("underline") { style.underline = true }
                if value.contains("line-through") { intent.insert(.strikethrough) }
            case "text-align" where ["left","right","center","start","end"].contains(value): style.alignment = value
            case "font-size":
                let unit = String(value.suffix(2))
                if let amount = Double(value.dropLast(2)), amount.isFinite, amount > 0,
                   let factor = ["em":1.0,"px":1.0/16,"pt":1.0/12][unit] {
                    style.scale = min(2,max(0.75,amount * factor))
                }
            case "font-family":
                if ["monospace","menlo","courier","consolas"].contains(where:value.contains) { style.face = "mono" }
                else if !value.contains("sans-serif") && ["serif","georgia","times"].contains(where:value.contains) { style.face = "serif" }
            default: break
            }
        }
        return style
    }

    // Use the editor's local Markdown parser, then project only visible text and
    // inline styles. No web view, external resources or link targets in snapshots.
    @MainActor static func widgetPreview(_ note: LibraryNote) -> AttributedString {
        var completed: [Int] = []
        return widgetPreview(note, completed: &completed)
    }

    @MainActor static func widgetPreview(_ note: LibraryNote, completed: inout [Int]) -> AttributedString {
        var tasks: [Int] = []
        return widgetPreview(note, completed: &completed, tasks: &tasks)
    }

    @MainActor static func widgetPreview(_ note: LibraryNote, completed: inout [Int], tasks: inout [Int]) -> AttributedString {
        var spans = [WidgetSpan]()
        return widgetPreview(note, completed: &completed, tasks: &tasks, spans: &spans)
    }

    @MainActor static func widgetPreview(_ note: LibraryNote, completed: inout [Int], tasks: inout [Int],
                                         spans: inout [WidgetSpan]) -> AttributedString {
        spans = []
        completed = []
        tasks = []
        var line = 0
        // Supply enough text for a full large widget at smaller Dynamic Type sizes.
        let limit = 720
        var input = String(note.body.prefix(8192))
        // A large embedded image can cross the input limit. Never treat its
        // partial tag (including encoded bytes) as visible text.
        if input.utf8.count < note.body.utf8.count, let open = input.lastIndex(of: "<"),
           !input[open...].contains(">") {
            let image = input[open...].lowercased().hasPrefix("<img ")
            input.replaceSubrange(open..., with: image ? "<img>" : "")
        }
        let html: String
        if note.markupLanguage == 1 {
            guard let value = NoteReferences.renderMarkdown?.call(withArguments: [input]), value.isString,
                  let rendered = value.toString() else {
                return AttributedString(String(plain(input, markup: 1).prefix(limit)))
            }
            html = rendered
        } else {
            html = input
        }
        let source = html as NSString
        var output = AttributedString()
        var remaining = limit
        var styles: [(tag:String, intent:InlinePresentationIntent, style:WidgetStyle)] = []
        var ignored: [String] = []
        var lists: [(number: Int?, task: Bool, checked: String?)] = []
        var marker = "", separator = ""
        var hasImage = false
        let headings = ["h1","h2","h3","h4","h5","h6","summary","th"]
        let blocks = ["p","div","section","article","br","hr","li","ul","ol","tr","pre","blockquote","details"]
        func append(_ text: String) {
            guard remaining > 0 else { return }
            let prefix = output.characters.isEmpty ? "" : separator
            if prefix == "\n" { line += 1 }
            if marker == "☑ " || marker == "☐ " {
                if !tasks.isEmpty && tasks.last == line { tasks.removeLast() }
                if prefix == "\n" || output.characters.isEmpty { tasks.append(line) }
            }
            if marker == "☑ " { completed.append(line) }
            let piece = String((prefix + marker + text).prefix(remaining))
            // Whitespace generated between elements must not inherit the next
            // element's underline, highlight or other inline decoration.
            let skip = min(piece.count,prefix.count)
            var part = AttributedString(String(piece.dropFirst(skip)))
            let intent = styles.last?.intent ?? []
            var style = styles.last?.style ?? WidgetStyle()
            if lists.count > 1 { style.indent = min(4, lists.count - 1) }
            if style != WidgetStyle(), piece.count > skip {
                spans.append(WidgetSpan(start:limit - remaining + skip, count:piece.count - skip, style:style))
            }
            if !intent.isEmpty { part.inlinePresentationIntent = intent }
            if skip > 0 { output.append(AttributedString(String(piece.prefix(skip)))) }
            output.append(part)
            remaining -= piece.count
            separator = ""
            marker = ""
        }
        func emit(_ range: NSRange) {
            guard ignored.isEmpty, range.length > 0 else { return }
            let raw = source.substring(with: range)
            if styles.last?.style.codeBlock == true {
                let lines = decodeEntities(raw).split(omittingEmptySubsequences:false, whereSeparator: \.isNewline)
                for (i, row) in lines.enumerated() {
                    if i > 0 { separator = "\n" }
                    if !row.isEmpty { append(String(row).replacingOccurrences(of:"\t",with:"    ")) }
                    else if i > 0 && i < lines.count - 1 { append(" ") }
                    if remaining == 0 { break }
                }
                return
            }
            let preserveLines = note.markupLanguage == 1
            for (i, line) in raw.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline).enumerated() {
                if i > 0 && preserveLines { separator = "\n" }
                else if (i > 0 || line.first?.isWhitespace == true) && separator.isEmpty { separator = " " }
                let text = plain(String(line), markup: 2)
                if !text.isEmpty { append(text) }
                if line.last?.isWhitespace == true && separator.isEmpty { separator = " " }
                if remaining == 0 { break }
            }
        }
        var cursor = 0
        for token in NoteReferences.tokens.matches(in: html, range: NSRange(location: 0, length: source.length)) {
            emit(NSRange(location: cursor, length: token.range.location - cursor))
            if remaining == 0 { return output }
            cursor = NSMaxRange(token.range)
            let raw = source.substring(with: token.range)
            let element = raw as NSString
            guard let tag = NoteReferences.tag.firstMatch(in: raw, range: NSRange(location: 0, length: element.length)) else { continue }
            let name = element.substring(with: tag.range(at: 2)).lowercased()
            let closing = element.substring(with: tag.range(at: 1)) == "/"
            if NoteReferences.hidden.contains(name) && name != "pre" && name != "code" {
                if closing, let i = ignored.lastIndex(of: name) { ignored.removeSubrange(i...) }
                else if !closing && !raw.hasSuffix("/>") { ignored.append(name) }
                continue
            }
            guard ignored.isEmpty else { continue }
            if name == "br", !closing, separator == "\n", marker.isEmpty, !output.characters.isEmpty {
                append(" ")
            }
            if blocks.contains(name) || (headings.contains(name) && name != "th") { separator = "\n" }
            if closing {
                if let i = styles.lastIndex(where: { $0.tag == name }) { styles.removeSubrange(i...) }
                if name == "ul" || name == "ol" { _ = lists.popLast() }
                if name == "li" { marker = "" }
                if name == "td" || name == "th" { separator = "  │  " }
                continue
            }
            var attrs: [String:String] = [:]
            if raw.contains("=") || name == "input" {
                for attr in NoteReferences.attributes.matches(in: raw, range: NSRange(location: 0, length: element.length)) {
                    let key = element.substring(with: attr.range(at: 1)).lowercased()
                    let value = (2...4).map { attr.range(at: $0) }.first { $0.location != NSNotFound }
                    attrs[key] = value.map { element.substring(with: $0).lowercased() } ?? ""
                }
            }
            if !["br","hr","input","img","meta","link","source","wbr","col","area","embed"].contains(name),
               !raw.hasSuffix("/>") {
                var intent = styles.last?.intent ?? []
                let style = widgetStyle(name, attrs, parent:styles.last?.style ?? WidgetStyle(), intent:&intent)
                styles.append((name,intent,style))
            }
            switch name {
            case "ul","ol":
                lists.append((name == "ol" ? Int(attrs["start"] ?? "") ?? 1 : nil,
                              attrs["class"]?.contains("joplin-checklist") == true || attrs["data-is-checklist"] == "1", attrs["data-checked"]))
            case "li":
                let classes = (attrs["class"] ?? "").split(separator: " ")
                if let number = lists.last?.number {
                    marker = "\(number). "
                    lists[lists.count - 1].number = number &+ 1
                } else { marker = "• " }
                let checked = attrs["data-checked"] ?? lists.last?.checked
                if checked != nil || ["checked","unchecked"].contains(attrs["data-list"] ?? "")
                    || lists.last?.task == true || classes.contains("task-list-item") || attrs["data-type"] == "taskitem" {
                    marker = checked == "true" || attrs["data-list"] == "checked" || classes.contains("checked") ? "☑ " : "☐ "
                }
            case "input" where attrs["type"] == "checkbox": marker = attrs["checked"] == nil ? "☐ " : "☑ "
            case "hr" where marker.isEmpty: append("────────"); separator = "\n"
            case "img": hasImage = true
            default: break
            }
        }
        emit(NSRange(location: cursor, length: source.length - cursor))
        return output.characters.isEmpty && hasImage ? AttributedString("Image attachment") : output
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
