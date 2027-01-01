import Foundation

struct LibraryNote: Identifiable, Equatable {
  var id, title, body, notebookID, shareID: String
  var createdAt, updatedAt, deletedAt: Int64
  var markupLanguage: Int
  var tagIDs: Set<String>
  var notebookIDs: Set<String>
  var pinned, shortcut, locked, readOnly, isConflict: Bool
  var nativeTask = false
  // updatedAt remains the revision used for optimistic writes and sync.
  var userEditedAt: Int64?
  var editedAt: Int64 { userEditedAt ?? updatedAt }

  // A sync receipt can advance the clock between opening the crop sheet
  // and saving it. Never carry a snapshot across a move or access change.
  func sameEditorContent(as other: LibraryNote?) -> Bool {
    guard let other else { return false }
    return id == other.id && notebookID == other.notebookID && shareID == other.shareID
      && readOnly == other.readOnly && locked == other.locked && deletedAt == other.deletedAt
      && isConflict == other.isConflict && markupLanguage == other.markupLanguage
      && title.utf8.elementsEqual(other.title.utf8) && body.utf8.elementsEqual(other.body.utf8)
  }

  func matchesWidgetScope(_ scope:String, protectedBook:(String)->Bool) -> Bool {
    switch scope {
    case "all": return true
    case "pinned": return pinned
    case "starred": return shortcut
    default:
      if scope.hasPrefix("tag.") { return tagIDs.contains(String(scope.dropFirst(4))) }
      guard scope.hasPrefix("book.") else { return false }
      let id = String(scope.dropFirst(5))
      return !protectedBook(id) && (notebookID == id || notebookIDs.contains(id))
    }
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
  var baseNote: NoteMergeBase? = nil
  var baseFields: NoteFieldBase? = nil
  // Local to this exact outbox revision. A later edit gets a fresh token.
  var retriesPaused: Bool? = nil
  // A PUT may have committed even if the app never received its reply.
  var attemptedUpload: Bool? = nil
  var id: String { token }
}

enum LibraryError: LocalizedError {
  case trashBlocked(String), moveBlocked(String)
  case unavailable, readOnly, stale, invalidName, invalidID, cycle, scope, noLocalFile, destination,
    damaged, newerVersion
  case disk(String), trashChanged, trashContents
  var errorDescription: String? {
    switch self {
    case .trashBlocked(let details), .moveBlocked(let details): return details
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
    case .newerVersion: return "Update LotsOfNotes to open this library."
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
  var libraryUserEdited: Int64? {
    guard let time = Int64(fields["user_updated_time"] ?? ""), time > 0 else { return nil }
    return time
  }
  var libraryUpdated: Int64 { Int64(fields["updated_time"] ?? "") ?? 0 }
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
  // These IDs belong to the same commit as the cursor. Nil means an
  // incremental pass, an empty set still means a full scan is in progress.
  var rescanRemaining: Set<String>?
  var healthLog: [NoteActivity]?
  var lastCompleteSync: Date?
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
struct NoteActivity: Codable, Equatable {
  let time: Int64
  let action: String
}
struct LibraryState {
  var activity: [String:[NoteActivity]] = [:]
  mutating func record(_ id:String, _ action:String) {
    let now = Int64(Date().timeIntervalSince1970 * 1000)
    var events = activity[id] ?? []
    // A burst of typing is one save session, not one entry per character.
    if action == "Saved locally", let first=events.first, first.action == action,
       now >= first.time, now - first.time < 60_000 { events.removeFirst() }
    events.insert(NoteActivity(time:now,action:action),at:0)
    activity[id] = Array(events.prefix(40))
  }
  var databaseVersion: Int64 = 0
  var items: [String: JoplinSyncItem] = [:]
  var pending: [String: LibrarySyncChange] = [:]
  var history: [String: LibraryRevision] = [:]
  var baseline: [String: Int64] = [:]
  var settings = LibrarySettings()
}
