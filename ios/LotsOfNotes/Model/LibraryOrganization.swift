import Foundation

/// Same per-client, timestamped user_data catalog used by the Mac client.
struct LibraryOrganization {
  static let namespace = "net.lotsofnotes.organization.v1"
  var spaces: [String: String] = [:]
  var placements: [String: String] = [:]
  var memberships: [String: [String: String]] = [:]
  var orders: [String: [String]] = [:]
  var treeOrders: [String: [String]] = [:]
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
  static func treeKey(spaceID: String, parentID: String?) -> String {
    "tree." + spaceID + "." + (parentID ?? "root")
  }
  private static func orderedIDs(_ value: String?) -> [String]? {
    guard let value else { return nil }
    var seen = Set<String>()
    return value.split(separator: ",").map(String.init).filter {
      JoplinWire.validID($0) && seen.insert($0).inserted
    }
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
          orders[parts[1]] = Self.orderedIDs(value)
        }
        if parts.count == 3 && parts[0] == "tree",
          parts[1] == "personal" || JoplinWire.validID(parts[1]),
          parts[2] == "root" || JoplinWire.validID(parts[2])
        {
          treeOrders[key] = Self.orderedIDs(value)
        }
        if parts.count == 2 && parts[0] == "place" { placements[parts[1]] = value }
        if parts.count == 3 && parts[0] == "member" {
          memberships[parts[1], default: [:]][parts[2]] = value
        }
      }
    }
  }
}

/// A notebook whose parent is in another space appears at the root here.
/// Only visible siblings are exposed, even when the synced order includes
/// hidden notebooks or items still arriving from another device.
struct LibraryNotebookTree {
  let spaceID: String
  let byID: [String: LibraryNotebook]
  private let groups: [String?: [LibraryNotebook]]
  private var arranged: [String?: [LibraryNotebook]] = [:]

  init(spaceID: String, books: [LibraryNotebook], orders: [String: [String]]) {
    self.spaceID = spaceID
    let index = Dictionary(uniqueKeysWithValues: books.map { ($0.id, $0) })
    byID = index
    groups = Dictionary(grouping: books) { book in
      book.parentID.flatMap { index[$0]?.id }
    }.mapValues { siblings in
      siblings.sorted {
        let order = $0.title.localizedStandardCompare($1.title)
        return order == .orderedSame ? $0.id < $1.id : order == .orderedAscending
      }
    }
    for (parent, siblings) in groups {
      let key = LibraryOrganization.treeKey(spaceID: spaceID, parentID: parent)
      guard let ids = orders[key] else { continue }
      let visible = Dictionary(uniqueKeysWithValues: siblings.map { ($0.id, $0) })
      let ranked = ids.compactMap { visible[$0] }
      let known = Set(ranked.map(\.id))
      arranged[parent] = ranked + siblings.filter { !known.contains($0.id) }
    }
  }

  func parentID(of id: String) -> String? {
    byID[id]?.parentID.flatMap { byID[$0]?.id }
  }
  func children(of parentID: String?, manual: Bool) -> [LibraryNotebook] {
    if manual, let ordered = arranged[parentID] { return ordered }
    return groups[parentID] ?? []
  }
}

extension LibraryStore {
  func arrangeNotebooks(in snapshot: LibraryNotebookTree, parentID: String?, orderedIDs: [String]) throws {
    guard !applicationLocked, let current = notebookTrees[snapshot.spaceID],
      parentID.flatMap({ current.byID[$0] }) == parentID.flatMap({ snapshot.byID[$0] })
    else { throw LibraryBatchError.changed }
    let siblings = current.children(of: parentID, manual: true)
    let visible = Set(siblings.map(\.id))
    guard !siblings.isEmpty, siblings == snapshot.children(of: parentID, manual: true),
      orderedIDs.count == visible.count, Set(orderedIDs) == visible
    else { throw LibraryBatchError.changed }
    guard orderedIDs != siblings.map(\.id) else { return }
    // Do not copy private positions from an inaccessible device catalog.
    guard !data.items.values.contains(where: {
      $0.type == 2 && LibraryOrganization.isCatalog($0) && !canRead(notebookID: $0.id)
    }) else { throw LibraryError.unavailable }
    // Only the private catalog changes. A shared or read-only notebook's
    // actual parent, permissions and content remain untouched.
    let key = LibraryOrganization.treeKey(spaceID: current.spaceID, parentID: parentID)
    let raw = LibraryOrganization(data).treeOrders[key] ?? []
    var requested = orderedIDs.makeIterator()
    var merged = raw.compactMap { visible.contains($0) ? requested.next() : $0 }
    while let id = requested.next() { merged.append(id) }
    try setOrganization(key, merged.joined(separator: ","))
  }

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
