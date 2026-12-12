import Foundation

/// Same per-client, timestamped user_data catalog used by the Mac client.
struct LibraryOrganization {
  static let namespace = "net.lotsofnotes.organization.v1"
  var spaces: [String: String] = [:]
  var placements: [String: String] = [:]
  var memberships: [String: [String: String]] = [:]
  var orders: [String: [String]] = [:]
  var flags = [String:Bool]()
  var searches = [String:LibrarySearch]()
  var times: [String: Int64] = [:]
  static func metadata(_ item: JoplinSyncItem) -> [String: Any] {
    guard let text = item.fields["user_data"], let bytes = text.data(using: .utf8),
      let dictionary = try? JSONSerialization.jsonObject(with: bytes) as? [String: Any]
    else { return [:] }
    return dictionary
  }
  static func entries(_ item: JoplinSyncItem) -> [String: [String: Any]] {
    metadata(item)[namespace] as? [String: [String: Any]] ?? [:]
  }
  static func isCatalog(_ item: JoplinSyncItem) -> Bool {
    let marker = entries(item)["catalog"]
    return item.type == 2 && item.libraryParent.isEmpty && item.libraryShare.isEmpty
      && item.fields["is_shared"] != "1" && !item.hiddenByEncryption && item.libraryDeleted == 0
      && marker?["v"] as? Int == 1 && marker?["d"] as? Int != 1
  }
  init(_ state: LibraryState) {
    for item in state.items.values.sorted(by: { $0.id < $1.id }) where Self.isCatalog(item) {
      for (key, entry) in Self.entries(item) {
        guard let time = entry["t"] as? Int64, time > times[key, default: -1] else { continue }
        times[key] = time
        let parts = key.split(separator: ".").map(String.init)
        let value = entry["d"] as? Int == 1 ? nil : entry["v"] as? String
        if parts.count == 2 && ["pin","star"].contains(parts[0]) { flags[key] = value == "1" }
        if parts.count == 2 && parts[0] == "search" {
          searches[parts[1]] = value.flatMap { try? JSONDecoder().decode(LibrarySearch.self,from:Data($0.utf8)) }
        }
        if parts.count == 2 && parts[0] == "space" { spaces[parts[1]] = value }
        if parts.count == 2 && parts[0] == "order", JoplinWire.validID(parts[1]) {
          if let value {
            var seen = Set<String>()
            orders[parts[1]] = value.split(separator: ",").map(String.init).filter {
              JoplinWire.validID($0) && seen.insert($0).inserted
            }
          } else {
            orders[parts[1]] = nil
          }
        }
        if parts.count == 2 && parts[0] == "place" { placements[parts[1]] = value }
        if parts.count == 3 && parts[0] == "member" {
          memberships[parts[1], default: [:]][parts[2]] = value
        }
      }
    }
  }
}

extension LibraryStore {
  func setOrganization(_ key: String, _ value: String?) throws {
    try transaction { try setOrganization(key, value, in: &$0) }
  }
  func setOrganization(_ key: String, _ value: String?, in state: inout LibraryState) throws {
    let org = LibraryOrganization(state)
    let client = state.settings.clientID
    if let old = data.items.values.first(where: {
      LibraryOrganization.isCatalog($0)
        && LibraryOrganization.entries($0)["client"]?["v"] as? String == client
    }) {
      _ = try writableNotebook(old.id)
    }
    var row =
      state.items.values.first(where: {
        LibraryOrganization.isCatalog($0)
          && LibraryOrganization.entries($0)["client"]?["v"] as? String == client
      }) ?? Self.newRow(2, title: "Lots of Notes Organization · " + client.prefix(8))
    let previous = org.times[key, default: 0]
    guard previous < Int64.max else { throw LibraryError.damaged }
    let now = max(Self.now(), previous + 1)
    var metadata = LibraryOrganization.metadata(row)
    var entries = LibraryOrganization.entries(row)
    if entries.isEmpty {
      entries = ["client": ["v": client, "t": now], "catalog": ["v": 1, "t": now]]
    }
    if let value {
      entries[key] = ["v": value, "t": now]
    } else {
      entries[key] = ["d": 1, "v": 0, "t": now]
    }
    metadata[LibraryOrganization.namespace] = entries
    row.fields["user_data"] = String(
      decoding: try JSONSerialization.data(withJSONObject: metadata), as: UTF8.self)
    enqueue(row, in: &state)
  }
  @discardableResult func createSpace(title: String) throws -> LibrarySpace {
    guard !applicationLocked else { throw LibraryError.unavailable }
    let name = try Self.name(title)
    guard !spaces.contains(where: { $0.title.caseInsensitiveCompare(name) == .orderedSame }) else {
      throw LibraryError.invalidName
    }
    let id = Self.id()
    try setOrganization("space." + id, name)
    return .init(id: id, title: name)
  }
  func assignNotebook(id: String, spaceID: String?) throws {
    guard canRead(notebookID: id), spaceID == nil || spaces.contains(where: { $0.id == spaceID })
    else { throw LibraryError.unavailable }
    try setOrganization("place." + id, spaceID ?? "personal")
  }
  func setMembership(noteID: String, notebookID: String, included: Bool) throws {
    let source = try writableNote(noteID)
    guard canRead(notebookID: notebookID),
      let destination = notebooks.first(where: { $0.id == notebookID && $0.deletedAt == 0 }),
      let book = notebooks.first(where: { $0.id == source.libraryParent }),
      source.libraryParent != notebookID
    else { throw LibraryError.destination }
    guard book.shareID == destination.shareID && source.libraryShare == book.shareID else {
      throw LibraryError.scope
    }
    try setOrganization("member." + noteID + "." + notebookID, included ? book.shareID : nil)
  }
  static func isTemplates(_ item: JoplinSyncItem) -> Bool {
    guard item.type == 2, item.libraryDeleted == 0, item.libraryShare.isEmpty,
      !item.hiddenByEncryption
    else { return false }
    let app =
      LibraryOrganization.metadata(item)["net.lotsofnotes.mac-desktop"] as? [String: [String: Any]]
    return app?["templateCatalog"]?["v"] as? Int == 1 && app?["templateCatalog"]?["d"] as? Int != 1
  }
}

enum SavedSearchError: LocalizedError {
  case name, query, changed
  var errorDescription: String? {
    switch self {
    case .name: return "A saved search in this space already uses that name."
    case .query: return "This search is already saved for this location."
    case .changed: return "This search changed or is unavailable. Reopen Quick Access and try again."
    }
  }
}
struct LibrarySearch:Codable,Identifiable,Equatable {
  let id, spaceId, name, query:String
  // Older clients stored only a space and searched All Notes.
  var scope: String? = nil
}
extension LibraryStore {
  func saveSearch(space:String, query:String, scope:String? = nil, name:String? = nil) throws {
    let text = query.trimmingCharacters(in:.whitespacesAndNewlines)
    guard !applicationLocked, spaces.contains(where: { $0.id == space }), !text.isEmpty else {
      throw SavedSearchError.changed
    }
    if searches.contains(where: { $0.spaceId == space && ($0.scope ?? "") == (scope ?? "") &&
        $0.query.caseInsensitiveCompare(text) == .orderedSame }) { throw SavedSearchError.query }
    let item = LibrarySearch(id:Self.id(),spaceId:space,name:try Self.name(name ?? text),query:text,scope:scope)
    try writeSearch(item)
  }
  func renameSearch(_ item:LibrarySearch, to name:String) throws {
    guard !applicationLocked, searches.contains(item) else { throw SavedSearchError.changed }
    let title = try Self.name(name)
    if item.name == title { return }
    try writeSearch(.init(id:item.id,spaceId:item.spaceId,name:title,query:item.query,scope:item.scope))
  }
  func removeSearch(_ item: LibrarySearch) throws {
    guard !applicationLocked, searches.contains(item) else { throw SavedSearchError.changed }
    try setOrganization("search."+item.id,nil)
  }
  private func writeSearch(_ item:LibrarySearch) throws {
    if searches.contains(where: { $0.id != item.id && $0.spaceId == item.spaceId &&
        $0.name.caseInsensitiveCompare(item.name) == .orderedSame }) { throw SavedSearchError.name }
    try setOrganization("search."+item.id,String(decoding:try JSONEncoder().encode(item),as:UTF8.self))
  }
}
