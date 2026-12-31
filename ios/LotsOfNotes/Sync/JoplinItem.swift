import CryptoKit
import Foundation

/// A Joplin item before wire encoding. Timestamps use Unix milliseconds in the store.
struct JoplinSyncItem: Codable, Equatable, Sendable {
  var id: String
  var type: Int
  var title: String
  var body: String
  var fields: [String: String]

  // The wire reader normalizes CRLF and decodes empty dates as zero.
  // Acknowledgement and conflict detection must use the same representation.
  private var wireBody: String {
    body.contains("\r\n") ? body.replacingOccurrences(of: "\r\n", with: "\n") : body
  }
  private static func wireValue(_ key: String, _ value: String) -> String {
    JoplinWire.dates.contains(key) && value.isEmpty ? "0" : value
  }

  // Joplin Server rewrites number fields when it saves an edit: a blank becomes
  // 0 or 0.00000000 and a missing field appears with its default. Compare the
  // numbers, or a successful upload looks like a competing change.
  private static let numbers: Set<String> = JoplinWire.dates.union([
    "deleted_time", "is_conflict", "is_shared", "is_read_only", "is_locked", "is_todo", "todo_due",
    "todo_completed", "order", "latitude", "longitude", "altitude", "size",
    "encryption_applied", "encryption_blob_encrypted", "blob_updated_time",
    "ocr_status", "ocr_driver_id",
  ])
  /// Blank for every spelling of a field's default value.
  static func comparable(_ key: String, _ value: String) -> String {
    if key == "markup_language" { return value.isEmpty ? "1" : value }
    guard numbers.contains(key), !value.isEmpty else { return value }
    guard value.contains(".") else { return value == "0" ? "" : value }
    var short = value[...]
    while short.last == "0" { short.removeLast() }
    if short.last == "." { short.removeLast() }
    return short == "0" || short == "-0" ? "" : String(short)
  }

  // A version is the acknowledged item, not just its millisecond clock. Hash the
  // decoded content, so a fresh encryption nonce or a local role update is benign.
  // Prefix every component with its byte length to avoid delimiter ambiguity.
  var syncDigest: String { Self.current + digest(legacy: false) }
  private static let current = "2:"
  /// Compares a saved digest, including one an earlier build stored for an edit
  /// that was still waiting when the app was updated.
  func hasDigest(_ saved: String?) -> Bool {
    guard let saved else { return false }
    return saved == (saved.hasPrefix(Self.current) ? syncDigest : digest(legacy: true))
  }
  fileprivate func digest(like saved: Data) -> Data {
    Data((saved.starts(with: Data(Self.current.utf8)) ? syncDigest : digest(legacy: true)).utf8)
  }
  private func digest(legacy: Bool) -> String {
    var hash = SHA256()
    func append(_ text: String) {
      var size = UInt64(text.utf8.count).bigEndian
      withUnsafeBytes(of: &size) { hash.update(bufferPointer: $0) }
      hash.update(data: Data(text.utf8))
    }
    append("lon-item-v1")
    append(id)
    append(String(type))
    append(title)
    append(wireBody)
    for key in fields.keys.sorted() where key != "is_read_only" {
      let raw = fields[key] ?? ""
      let value = legacy ? Self.wireValue(key, raw) : Self.comparable(key, raw)
      if !legacy && value.isEmpty { continue }
      append(key)
      append(value)
    }
    return Data(hash.finalize()).base64EncodedString()
  }

  // A server can add fields. Check everything we actually sent, including
  // updated_time, except for the locally derived share permission.
  func matchesRemote(_ remote: JoplinSyncItem) -> Bool {
    id == remote.id && type == remote.type && title == remote.title && wireBody == remote.wireBody &&
      fields.allSatisfy { key, value in
        if key == "is_read_only" { return true }
        return Self.comparable(key, remote.fields[key] ?? "") == Self.comparable(key, value)
      }
  }
}

struct NoteMergeBase: Codable, Sendable, Equatable {
  let title, body, metadata: Data
  init?(_ item:JoplinSyncItem) { self.init(item, like:nil) }
  /// Uses the digest format of `saved`, which an earlier build may have stored.
  private init?(_ item:JoplinSyncItem, like saved:Data?) {
    guard item.type == 1, item.libraryDeleted == 0,
      (item.fields["share_id"] ?? "").isEmpty, item.fields["is_conflict"] != "1",
      item.fields["is_read_only"] != "1", item.fields["encryption_applied"] != "1" else { return nil }
    title = Data(SHA256.hash(data:Data(item.title.utf8)))
    body = Data(SHA256.hash(data:Data(item.body.utf8)))
    var comparable = item
    comparable.title = ""
    comparable.body = ""
    comparable.fields.removeValue(forKey:"updated_time")
    comparable.fields.removeValue(forKey:"user_updated_time")
    metadata = saved.map { comparable.digest(like:$0) } ?? Data(comparable.syncDigest.utf8)
  }
  // A refreshed attachment index belongs to the server's copy of the
  // same body. Ignore it only when the base title, body and every other
  // non-clock field match. Keep strict digests for conditional writes.
  func advancing(local:JoplinSyncItem, over server:JoplinSyncItem) -> JoplinSyncItem? {
    guard let lhs = NoteMergeBase(local,like:metadata), lhs.metadata == metadata else { return nil }
    var comparable = server
    comparable.fields["extracted_resource_ids"] = local.fields["extracted_resource_ids"]
    guard NoteMergeBase(comparable,like:metadata) == self else { return nil }
    var result = server
    result.title = local.title
    result.body = local.body
    return result
  }

  func merge(local:JoplinSyncItem, server:JoplinSyncItem) -> JoplinSyncItem? {
    guard let lhs = NoteMergeBase(local,like:metadata), let rhs = NoteMergeBase(server,like:metadata),
      metadata == lhs.metadata, metadata == rhs.metadata else { return nil }
    var merged = server
    if lhs.title != title, rhs.title == title, lhs.body == body, rhs.body != body {
      merged.title = local.title
    } else if lhs.body != body, rhs.body == body, lhs.title == title, rhs.title != title {
      merged.body = local.body
    } else { return nil }
    return merged
  }
}

// The last acknowledged note, by field. Moving a note, or sending it to Trash,
// says nothing about its text. Comparing fields against this base separates a
// competing edit from a server that only refreshed a clock or an index.
struct NoteFieldBase: Codable, Sendable, Equatable {
  let title, body: Data
  let fields: [String:String]

  private static let ignored: Set<String> = ["updated_time", "user_updated_time", "sync_time",
    "extracted_resource_ids", "is_read_only"]
  // Access and encryption are never merged. A difference needs a review.
  private static let boundary: Set<String> = ["share_id", "is_locked", "is_conflict",
    "encryption_applied", "encryption_cipher_text"]
  private static func value(_ key:String, _ fields:[String:String]) -> String {
    let value = JoplinSyncItem.comparable(key, fields[key] ?? "")
    // Two devices never pick the same instant. Only being in Trash matters.
    if key == "deleted_time", !value.isEmpty { return "trash" }
    return value
  }
  private static func hash(_ item:JoplinSyncItem) -> (title:Data, body:Data) {
    let text = value("markup_language",item.fields) + "\n" +
      item.body.replacingOccurrences(of:"\r\n",with:"\n")
    return (Data(SHA256.hash(data:Data(item.title.utf8))), Data(SHA256.hash(data:Data(text.utf8))))
  }

  init?(_ item:JoplinSyncItem) {
    guard item.type == 1, item.fields["encryption_applied"] != "1", item.fields["is_conflict"] != "1" else { return nil }
    (title,body) = Self.hash(item)
    fields = item.fields.filter { !Self.ignored.contains($0.key) }
  }
  /// True when the note has no writing beyond the acknowledged version.
  func hasSameText(as item:JoplinSyncItem) -> Bool { Self.hash(item) == (title,body) }
  func matches(_ item:JoplinSyncItem) -> Bool {
    hasSameText(as:item) && Set(fields.keys).union(item.fields.keys).allSatisfy {
      Self.ignored.contains($0) || Self.value($0,fields) == Self.value($0,item.fields)
    }
  }

  /// Applies local changes to the server version. Nil means both sides changed
  /// something that only the person who wrote it can reconcile.
  func merge(local:JoplinSyncItem, server:JoplinSyncItem) -> JoplinSyncItem? {
    guard local.id == server.id, local.type == 1, server.type == 1 else { return nil }
    let mine = Self.hash(local), theirs = Self.hash(server)
    let writing = mine != (title,body), rewritten = theirs != (title,body)
    var result = server
    if mine.title != title, mine.title != theirs.title {
      guard theirs.title == title else { return nil }
      result.title = local.title
    }
    if mine.body != body, mine.body != theirs.body {
      guard theirs.body == body else { return nil }
      result.body = local.body
      result.fields["markup_language"] = local.fields["markup_language"] ?? "1"
    }
    for key in Set(fields.keys).union(local.fields.keys).union(server.fields.keys)
        where !Self.ignored.contains(key) && key != "markup_language" {
      let before = Self.value(key,fields), ours = Self.value(key,local.fields), other = Self.value(key,server.fields)
      if Self.boundary.contains(key) {
        guard ours == before, other == before else { return nil }
        continue
      }
      if key == "deleted_time" {
        // Never hide writing in Trash that the other device could not see.
        if ours != before, other.isEmpty, !ours.isEmpty, rewritten { return nil }
        if other != before, !other.isEmpty, ours.isEmpty, writing { return nil }
        if !ours.isEmpty, !other.isEmpty { continue }
      }
      if ours == before || ours == other { continue }
      // Two different destinations. The note can only be in one place and
      // nothing written is lost by leaving it where the server has it.
      if other != before, key == "parent_id" { continue }
      guard other == before else { return nil }
      result.fields[key] = local.fields[key] ?? "0"
    }
    return result
  }
}

enum JoplinDeltaMutation: Sendable {
  case upsert(JoplinSyncItem)
  case remove(String)
}

@MainActor protocol JoplinSyncStore: AnyObject {
  var syncIssues: Int { get }
  var waitingCount: Int { get }
  var hasRunnableUploads: Bool { get }
  func isCurrent(_ change: LibrarySyncChange) -> Bool
  func acknowledgedSyncItemIDs() -> Set<String>
  func hasAcknowledgedItem(_ id: String) -> Bool
  func applySyncPage(_ updates: [JoplinDeltaMutation], cursor: String?, account: String) throws
  func pendingSyncItems() -> [LibrarySyncChange]
  func markUploadAttempt(_ change: LibrarySyncChange) throws
  func reconcileAttempt(_ remote: JoplinSyncItem, for change: LibrarySyncChange) throws -> LibrarySyncChange
  func acknowledgeSync(token: String) throws
  func applyRemote(_ item: JoplinSyncItem) throws
  func applyConcurrentRemote(_ item: JoplinSyncItem) throws
  func applyRemoteDeletion(id: String, type: Int) throws
  func syncCursor(for account: String) -> String?
  func setSyncCursor(_ cursor: String?, for account: String) throws
  func syncResourceURL(id: String) -> URL?
  func storeDownloadedResource(_ remote: JoplinSyncItem, source: URL) throws
  func applySharePermissions(_ writable: [String: Bool], owned: Set<String>) throws
  func uncachedSharedCopySources(notebookID: String, destinationShareID: String) throws -> [String]
  func applySharedNotebook(id: String, shareID: String) throws
  func shareTransitionItems(notebookID: String) throws -> [JoplinSyncItem]
  func canFetchResource(id: String) -> Bool
  func heldSyncItemIDs() -> Set<String>
  func eraseLibrary() throws
  func repairNotebookLoops() throws
}

extension JoplinSyncStore {
  func repairNotebookLoops() throws {}
  func markUploadAttempt(_ change: LibrarySyncChange) throws {}
  func reconcileAttempt(_ remote: JoplinSyncItem, for change: LibrarySyncChange) throws -> LibrarySyncChange { change }
  func heldSyncItemIDs() -> Set<String> { [] }
  func applyConcurrentRemote(_ item: JoplinSyncItem) throws { try applyRemote(item) }
  var syncIssues: Int { 0 }
  var waitingCount: Int { pendingSyncItems().count }
  var hasRunnableUploads: Bool { waitingCount > 0 }
  func isCurrent(_ change: LibrarySyncChange) -> Bool { pendingSyncItems().contains { $0.token == change.token } }
  func acknowledgedSyncItemIDs() -> Set<String> { [] }
  func hasAcknowledgedItem(_ id: String) -> Bool { acknowledgedSyncItemIDs().contains(id) }
  func uncachedSharedCopySources(notebookID: String, destinationShareID: String) throws -> [String]
  { [] }
  func applySyncPage(_ updates: [JoplinDeltaMutation], cursor: String?, account: String) throws {
    for update in updates {
      switch update {
      case .upsert(let item): try applyRemote(item)
      case .remove(let id): try applyRemoteDeletion(id: id, type: 0)
      }
    }
    if let cursor { try setSyncCursor(cursor, for: account) }
  }
}

enum JoplinFault: LocalizedError {
  case message(String)
  // Only item-local failures may be isolated from unrelated edits.
  case item(String)
  case waitingForWifi
  case http(Int, String)
  case uploadRejected(Int, String)
  var errorDescription: String? {
    switch self {
    case .message(let text), .item(let text): return text
    case .waitingForWifi: return "Waiting for Wi-Fi"
    case .uploadRejected(let status, let reason):
      return "Upload rejected (HTTP \(status)). " + reason
    case .http(let status, let code):
      if code.hasPrefix("retry:") { return "Joplin Server requested a pause (HTTP \(status))." }
      if code == "LoginDenied" { return "Joplin Server refused sign-in. Check your email, password and account access." }
      switch status {
      case 401: return "Your server session expired. Connect again."
      case 403: return "Joplin Server denied this request (HTTP 403). Check access to the requested resource or share."
      case 404: return "The requested item is no longer on this server."
      default: return "Joplin Server returned HTTP \(status)" + (code.isEmpty ? "." : " (\(code)).")
      }
    }
  }
}

enum JoplinWire {
  static let supported = [1, 2, 4, 5, 6]
  static let dates: Set<String> = [
    "created_time", "updated_time", "user_created_time", "user_updated_time", "sync_time",
  ]
  static func validID(_ value: String) -> Bool {
    value.utf8.count == 32
      && value.utf8.allSatisfy {
        (48...57).contains($0) || (97...102).contains($0) || (65...70).contains($0)
      }
  }
  static func escape(_ value: String) -> String {
    value.replacingOccurrences(of: "\\n", with: "\\\\n").replacingOccurrences(
      of: "\\r", with: "\\\\r"
    )
    .replacingOccurrences(of: "\n", with: "\\n").replacingOccurrences(of: "\r", with: "\\r")
  }
  static func unescape(_ value: String) -> String {
    // Order matches BaseItem.unserialize_format, including literal backslash-n.
    value.replacingOccurrences(of: "\\n", with: "\n").replacingOccurrences(of: "\\r", with: "\r")
      .replacingOccurrences(of: "\\\n", with: "\\n").replacingOccurrences(of: "\\\r", with: "\\r")
  }
  static func formatter() -> ISO8601DateFormatter {
    let date = ISO8601DateFormatter()
    date.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return date
  }
  static func parse(_ bytes: Data, expectedID: String) throws -> JoplinSyncItem {
    guard let source = String(data: bytes, encoding: .utf8) else {
      throw JoplinFault.item("A server note has an unsupported text encoding.")
    }
    var lines = source.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
    var fields: [String: String] = [:]
    let date = formatter()
    while let last = lines.popLast() {
      if last.trimmingCharacters(in: .whitespaces).isEmpty { break }
      guard let split = last.firstIndex(of: ":") else {
        throw JoplinFault.item("The server returned an invalid Joplin item.")
      }
      let key = String(last[..<split]).trimmingCharacters(in: .whitespaces)
      let value = String(last[last.index(after: split)...]).trimmingCharacters(in: .whitespaces)
      if dates.contains(key) {
        if value.isEmpty {
          fields[key] = "0"
        } else if let parsed = date.date(from: value) {
          fields[key] = String(Int64((parsed.timeIntervalSince1970 * 1000).rounded()))
        } else {
          throw JoplinFault.item("A server item has an invalid date.")
        }
      } else {
        fields[key] = unescape(value)
      }
    }
    guard let id = fields.removeValue(forKey: "id"), validID(id), id == expectedID,
      let type = Int(fields.removeValue(forKey: "type_") ?? "")
    else {
      throw JoplinFault.item("A server item does not match its Joplin identifier.")
    }
    let title = lines.first ?? ""
    return JoplinSyncItem(
      id: id, type: type, title: title,
      body: type == 1 ? lines.dropFirst(2).joined(separator: "\n") : "", fields: fields)
  }
  static func encode(_ item: JoplinSyncItem) throws -> Data {
    guard validID(item.id), supported.contains(item.type),
      !item.title.contains(where: { $0.isNewline })
    else {
      throw JoplinFault.item("A local item cannot be represented in the Joplin sync format.")
    }
    var fields = item.fields
    ["id", "type_", "title", "body", "is_read_only"].forEach { fields.removeValue(forKey: $0) }
    let date = formatter()
    var props = ["id: " + item.id]
    for key in fields.keys.sorted() {
      guard !key.isEmpty,
        key.utf8.allSatisfy({ (97...122).contains($0) || (48...57).contains($0) || $0 == 95 })
      else {
        throw JoplinFault.item("A local item contains an invalid Joplin field.")
      }
      var value = fields[key] ?? ""
      if dates.contains(key) {
        guard let ms = Int64(value.isEmpty ? "0" : value) else {
          throw JoplinFault.item("A local note has an invalid timestamp.")
        }
        value = ms == 0 ? "" : date.string(from: Date(timeIntervalSince1970: Double(ms) / 1000))
      }
      props.append(key + ": " + escape(value))
    }
    props.append("type_: " + String(item.type))
    var sections = [String]()
    if item.type != 6 && fields["encryption_applied"] != "1" { sections.append(item.title) }
    if item.type == 1 && !item.body.isEmpty { sections.append(item.body) }
    sections.append(props.joined(separator: "\n"))
    return Data(sections.joined(separator: "\n\n").utf8)
  }
}
