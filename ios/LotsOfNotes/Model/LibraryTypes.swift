import Foundation

struct LibraryNote: Identifiable, Equatable {
  var id, title, body, notebookID, shareID: String
  // updatedAt is the sync revision. Moving a note through Trash advances that
  // revision but should not change the last edit shown to the user.
  var createdAt, updatedAt, editedAt, deletedAt: Int64
  var markupLanguage: Int
  var tagIDs: Set<String>
  var notebookIDs: Set<String>
  var pinned, shortcut, locked, readOnly, isConflict: Bool
  var nativeTask = false
}

/// Shared, read-only labels for library rows, note pickers and merge headings.
enum MobileNoteText {
    private static let hidden = try! NSRegularExpression(pattern: #"(?is)<(script|style|head)\b[^>]*>.*?</\1\s*>"#)
    private static let inlineTags = try! NSRegularExpression(
        pattern: #"(?is)</?(?:a|abbr|b|bdi|bdo|cite|code|del|em|font|i|ins|kbd|mark|q|s|samp|small|span|strike|strong|sub|sup|time|u|var|wbr)\b(?:[^<>\"\x27]|\"[^\"]*\"|\x27[^\x27]*\x27)*>"#)
    private static let tags = try! NSRegularExpression(pattern: #"(?is)<!--.*?(?:-->|$)|</?[a-z][\w:-]*(?:[^<>\"\x27]|\"[^\"]*\"|\x27[^\x27]*\x27)*>"#)
    private static let links = try! NSRegularExpression(pattern: #"!?(?:\[([^\]]*)\])\([^)]*\)"#)
    private static let markdownPrefix = try! NSRegularExpression(pattern: #"(?m)^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|>\s?|\d+\.\s+)"#)
    private static let entities = try! NSRegularExpression(pattern: #"&(#(?:x[\da-fA-F]+|\d+)|amp|lt|gt|quot|apos|nbsp);"#)
    private static let entityText = ["amp": "&", "lt": "<", "gt": ">", "quot": "\"", "apos": "'", "nbsp": " "]

    static func plain(_ value: String, markup: Int) -> String {
        func replace(_ expr: NSRegularExpression, _ s: String, with replacement: String) -> String {
            expr.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: replacement)
        }
        var text = replace(hidden, value, with: "")
        // Inline styles can divide a single word into multiple text runs.
        // Keep block boundaries as spaces so adjacent paragraphs stay separate.
        text = replace(inlineTags, text, with: "")
        text = replace(tags, text, with: " ")
        if markup == 1 {
            text = replace(markdownPrefix, replace(links, text, with: "$1"), with: "")
            for mark in ["**", "__", "`", "~~"] { text = text.replacingOccurrences(of: mark, with: "") }
        }
        let raw = text as NSString
        let decoded = NSMutableString(string: text)
        for match in entities.matches(in: text, range: NSRange(location: 0, length: raw.length)).reversed() {
            let key = raw.substring(with: match.range(at: 1))
            let code = key.hasPrefix("#x") ? UInt32(key.dropFirst(2), radix: 16) : UInt32(key.dropFirst(), radix: 10)
            if let replacement = entityText[key] ?? code.flatMap(Unicode.Scalar.init).map(String.init) {
                decoded.replaceCharacters(in: match.range, with: replacement)
            }
        }
        return (decoded as String).split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }

    private static let lineEnd = try! NSRegularExpression(
        pattern: #"(?i)</?(?:p|div|ul|ol|li|h[1-6]|pre|blockquote|table|tr|summary)\b[^>]*>|<br\b[^>]*>"#)

    /// The title, or the first line of text for a note without one.
    static func title(_ note: LibraryNote) -> String {
        title(note.title, body: note.body, markup: note.markupLanguage)
    }

    static func title(_ stored: String, body: String, markup: Int) -> String {
        guard stored.isEmpty else { return stored }
        let start = String(body.prefix(4000))
        let lines = lineEnd.stringByReplacingMatches(in:start, range:NSRange(start.startIndex...,in:start), withTemplate:"\n")
        for line in lines.split(whereSeparator:\.isNewline) {
            // A cut-off tag at the end of the sample is not text.
            let text = plain(String(line), markup:markup)
            if !text.isEmpty && !text.hasPrefix("<") { return String(text.prefix(120)) }
        }
        return "Untitled"
    }
}

struct LibraryNotebook: Identifiable, Equatable {
  var id, title, shareID: String
  var parentID, spaceID: String?
  var deletedAt: Int64
  var shortcut, locked, readOnly: Bool
}

struct LibraryTag: Identifiable, Equatable { var id, title: String }
struct LibrarySpace: Identifiable, Equatable { var id, title: String }
struct LibraryResource: Identifiable, Equatable {
  var id, title, mime: String
  var size: Int64
}

struct LibraryRevision: Codable, Identifiable, Equatable {
  var id, noteID, title, body: String
  var markupLanguage: Int
  var updatedAt: Int64
  var preserve: Bool?
  var createdAt: Int64 { updatedAt }
}

enum LibrarySort: String, Codable, CaseIterable { case updated, created, title }
struct LibrarySortRule: Codable, Equatable {
  var sort: LibrarySort
  var descending: Bool
}

struct LibraryPreferences: Codable, Equatable {
  var sort: LibrarySort = .updated
  var descending = true
  var showPreview = true
  // Missing on older databases. Stable IDs keep overrides through a rename.
  private(set) var listSorts: [String:LibrarySortRule]? = nil

  func sortRule(for key: String?) -> LibrarySortRule {
    key.flatMap { listSorts?[$0] } ?? LibrarySortRule(sort:sort,descending:descending)
  }
  mutating func changeSort(for key: String?, field: LibrarySort? = nil, descending: Bool? = nil) {
    var rule = sortRule(for:key)
    if let field, field != rule.sort {
      rule.sort = field
      rule.descending = field != .title
    }
    if let descending { rule.descending = descending }
    if let key {
      if listSorts == nil { listSorts = [:] }
      listSorts?[key] = rule
    } else {
      sort = rule.sort
      self.descending = rule.descending
    }
  }
  mutating func resetSort(for key: String) {
    listSorts?.removeValue(forKey:key)
    if listSorts?.isEmpty == true { listSorts = nil }
  }
  static func notebookSortKey(_ id:String) -> String { "book:" + id }
}

struct LibrarySyncChange: Codable, Identifiable, Sendable, Equatable {
  let token: String
  var item: JoplinSyncItem
  var deleted: Bool
  var baseUpdatedAt: Int64
  // The acknowledged content before this edit. A missing digest on an older
  // pending row must never be taken as evidence that two versions match.
  var baseDigest: String? = nil
  // Only fields the notebook editor can change. They let a rebase distinguish
  // disjoint changes from two writers changing the same field.
  var baseFolder: [String:String]? = nil
  var id: String { token }
}

enum LibraryError: LocalizedError {
  case batchBusy
  case trashBlocked(String)
  case unavailable, readOnly, stale, invalidName, invalidID, cycle, scope, noLocalFile, destination,
    damaged, newerVersion
  case disk(String), trashChanged, trashContents
  var errorDescription: String? {
    switch self {
    case .batchBusy: return "A group of notes is being saved. Try again when it finishes."
    case .trashBlocked(let details): return details
    case .unavailable: return "This item is unavailable or locked."
    case .readOnly: return "This notebook is read-only."
    case .trashChanged: return "Trash changed. Review its contents before deleting."
    case .trashContents: return "A notebook contains protected items or items outside this Trash view. Unlock protected items or restore the notebook first."
    case .stale:
      return "This note changed since you opened it. Reopen the current version before saving."
    case .invalidName: return "Enter a single-line name between 1 and 128 characters."
    case .invalidID: return "This item has an invalid identifier."
    case .cycle: return "A notebook cannot contain one of its ancestors."
    case .scope: return "These notebooks have different sharing permissions."
    case .noLocalFile: return "Download the attachment before copying it between notebook shares."
    case .destination: return "Choose an available destination notebook."
    case .damaged: return "The local library could not be read."
    case .newerVersion: return "Update Lots of Notes to open this library."
    case .disk(let details): return "The local library could not be saved. " + details
    }
  }
}

extension JoplinSyncItem {
  var editableFolderFields: [String:String]? {
    guard type == 2 else { return nil }
    return ["title":title, "parent_id":libraryParent, "share_id":libraryShare,
            "deleted_time":String(libraryDeleted)]
  }
  var libraryUpdated: Int64 { Int64(fields["updated_time"] ?? "") ?? 0 }
  var libraryEdited: Int64 {
    guard let time = Int64(fields["user_updated_time"] ?? ""), time > 0 else { return libraryUpdated }
    return time
  }
  var libraryDeleted: Int64 { Int64(fields["deleted_time"] ?? "") ?? 0 }
  var libraryParent: String { fields["parent_id"] ?? "" }
  var libraryShare: String { fields["share_id"] ?? "" }
  var hiddenByEncryption: Bool { fields["encryption_applied"] == "1" || fields["is_locked"] == "1" }
}

struct LibrarySourceDraft: Codable, Equatable {
  var body: String
  var baseUpdatedAt: Int64
  var shareID: String = ""
  var baseDigest: String? = nil
}

// A merge is local until the exact result and its file dependencies have
// been acknowledged. Store fingerprints, never extra copies of note bodies.
struct LibraryPendingMerge: Codable, Equatable {
  var draftID, currentID: String
  var draftDigest, currentDigest, mergedDigest: String
  var files: [String:String]
}

struct LibrarySettings: Codable, Equatable {
  var pendingMerges: [String:LibraryPendingMerge]?
  var sourceDrafts: [String: LibrarySourceDraft]?
  var clientID = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
  var preferences = LibraryPreferences()
  var cursors: [String: String] = [:]
  var pinned: Set<String> = []
  var shortcuts: Set<String> = []
  var locks: Set<String> = []
  var offlineBooks: Set<String>?
  var changedFields: [String:Set<String>]?
  var stagedFiles: [String: String]?
  var ownedShares: Set<String>?
  var shareAccess: [String: Bool]?
  var captures: Set<String> = []
}
struct LibraryState {
  var databaseVersion: Int64 = 0
  var items: [String: JoplinSyncItem] = [:]
  var pending: [String: LibrarySyncChange] = [:]
  var history: [String: LibraryRevision] = [:]
  var baseline: [String: Int64] = [:]
  var settings = LibrarySettings()
}
