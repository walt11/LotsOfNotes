import Combine
import Foundation

@MainActor final class LibraryStore: ObservableObject {
  let directory: URL
  let resourceDirectory: URL
  private let database: LibraryDatabase
  @Published private(set) var batchActivity: String?
  private var batchWrite: Task<Void, Error>?
  func waitForBatchWrite() async {
    while let write = batchWrite { _ = await write.result }
  }
  var data: LibraryState
  var issued: Set<String> = []
  private(set) var cachePolicyVersion: UInt64 = 0
  var inTransactionFiles: Set<URL>?
  var referenceCache: [String: (body: String, language: String?, ids: Set<String>)] = [:]
  var picks: [String: (note: String, version: Int64)] = [:]
  var attachmentViewers: [UUID: String] = [:]
  // Only new, open drafts can be removed automatically. Copying an app
  // link claims the draft even if no other note links back to it yet.
  private var openDrafts: [String: LibraryNote] = [:]
  func trackDraft(id: String) { openDrafts[id] = note(id: id) }
  func keepDraft(id: String) { openDrafts.removeValue(forKey: id) }
  @discardableResult func discardUntouched(id: String) throws -> Bool {
    guard let initial = openDrafts.removeValue(forKey: id) else { return false }
    return try discardUntouched(initial)
  }
  @Published private(set) var searches:[LibrarySearch] = []
  @Published private(set) var manualOrders: [String: [String]] = [:]
  private(set) var notebookTrees: [String: LibraryNotebookTree] = [:]
  @Published private(set) var notes: [LibraryNote] = []
  private var visibleByID: [String: LibraryNote] = [:]
  @Published private(set) var notebooks: [LibraryNotebook] = []
  @Published private(set) var tags: [LibraryTag] = []
  @Published private(set) var spaces: [LibrarySpace] = []
  @Published private(set) var preferences = LibraryPreferences()
  private(set) var applicationLocked = false
  @Published private(set) var isUnlocked = false
  @Published private(set) var changeSequence = 0
  var visibleNotes: [LibraryNote] { notes }
  var visibleNotebooks: [LibraryNotebook] { notebooks }
  var hasProtectedItems: Bool { !data.settings.locks.isEmpty }
  var templateNotebookIDs: Set<String> {
    Set(notebooks.filter { data.items[$0.id].map(Self.isTemplates) == true }.map(\.id))
  }
  func isDirectlyLocked(id: String) -> Bool { data.settings.locks.contains(id) }
  func setApplicationLocked(_ value: Bool) {
    guard applicationLocked != value else { return }
    applicationLocked = value
    if value {
      picks.removeAll()
      referenceCache.removeAll()
    }
    refresh()
  }
  var templates: [LibraryNote] {
    notes.filter { $0.deletedAt == 0 && data.items[$0.notebookID].map(Self.isTemplates) == true }
  }
  static func openDefault() throws -> LibraryStore {
    let base = try FileManager.default.url(
      for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
    return try LibraryStore(
      directory: base.appendingPathComponent("LotsOfNotes", isDirectory: true))
  }
  init(directory: URL) throws {
    self.directory = directory
    resourceDirectory = directory.appendingPathComponent("resources", isDirectory: true)
    try FileManager.default.createDirectory(
      at: resourceDirectory, withIntermediateDirectories: true)
    #if os(iOS)
      try FileManager.default.setAttributes(
        [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
        ofItemAtPath: directory.path)
      try FileManager.default.setAttributes(
        [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
        ofItemAtPath: resourceDirectory.path)
    #endif
    database = try LibraryDatabase(url: directory.appendingPathComponent("library.sqlite3"))
    data = try database.load()
    refresh()
  }
  nonisolated static func id() -> String {
    UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
  }
  static func now() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }
  static func name(_ text: String) throws -> String {
    let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !value.contains(where: { $0.isNewline }), (1...128).contains(value.count) else { throw LibraryError.invalidName }
    return value
  }
  static func newRow(
    _ type: Int, title: String = "", body: String = "", fields: [String: String] = [:],
    id: String = id()
  ) -> JoplinSyncItem {
    let time = String(now())
    var attrs = [
      "created_time": time, "updated_time": time, "user_created_time": time,
      "user_updated_time": time, "encryption_applied": "0",
    ]
    attrs.merge(fields) { _, new in new }
    return .init(id: id, type: type, title: title.components(separatedBy: .newlines).joined(separator: " "), body: body, fields: attrs)
  }
  func transaction(
    local: Bool = true, project: Bool = true, changedBody: String? = nil,
    scope: LibraryDatabase.CommitScope = .full, _ update: (inout LibraryState) throws -> Void
  ) throws {
    guard batchWrite == nil else { throw LibraryError.batchBusy }
    var next = data
    inTransactionFiles = []
    defer { inTransactionFiles = nil }
    do {
      try update(&next)
      if case .full = scope { Self.finishConfirmedMerges(in:&next) }
      try database.commit(from: data, to: next, scope: scope)
    } catch {
      // Nothing in the committed snapshot refers to these new blob versions.
      // Keep original cached versions intact on an unsuccessful import or edit.
      if case LibraryError.stale = error {
        data = try database.load()
        cachePolicyVersion &+= 1
        refresh()
      }
      for url in inTransactionFiles ?? [] {
        let id = String(url.lastPathComponent.prefix(32))
        if data.items[id].flatMap(blobPath) != url { try? FileManager.default.removeItem(at: url) }
      }
      throw error
    }
    publish(next, local: local, project: project, changedBody: changedBody, scope: scope)
  }

  // Large selections can spend hundreds of milliseconds encoding and writing
  // SQLite records. Only this worker owns the connection while it commits.
  // Keep the previous projection visible until the entire batch is durable.
  func commitSelection(_ rows: [JoplinSyncItem], activity: String, background: Bool) async throws {
    guard !rows.isEmpty else { return }
    guard batchWrite == nil else { throw LibraryError.batchBusy }
    guard background, rows.count >= 250 else {
      return try transaction { enqueueBatch(rows, in: &$0) }
    }
    batchActivity = activity
    let old = data
    var next = old
    enqueueBatch(rows, in: &next)
    Self.finishConfirmedMerges(in: &next)
    let write = Task { @MainActor [database, next] in
      defer { batchWrite = nil; batchActivity = nil }
      do {
        try await Task.detached(priority: .userInitiated) {
          try database.commit(from: old, to: next)
        }.value
      } catch LibraryError.stale {
        data = try database.load()
        cachePolicyVersion &+= 1
        refresh()
        throw LibraryError.stale
      }
      publish(next, local: true, project: true, changedBody: nil, scope: .full)
    }
    batchWrite = write
    try await write.value
  }

  private func publish(_ next: LibraryState, local: Bool, project: Bool, changedBody: String?,
                       scope: LibraryDatabase.CommitScope) {
    data = next
    issued.formIntersection(next.pending.keys)
    if !project {
      // Acknowledgements skip rebuilding the note list, but the pending filter
      // and sync counter still need to refresh when an upload completes.
      if case .acknowledge = scope { objectWillChange.send() }
      return
    }
    cachePolicyVersion &+= 1
    if let id = changedBody, let row = data.items[id],
      let index = notes.firstIndex(where: { $0.id == id })
    {
      var projection = notes
      var updated = projection.remove(at: index)
      updated.title = row.title
      updated.body = row.body
      updated.updatedAt = row.libraryUpdated
      updated.editedAt = row.libraryEdited
      updated.markupLanguage = Int(row.fields["markup_language"] ?? "") ?? 1
      let target = projection.firstIndex {
        $0.editedAt < updated.editedAt
          || ($0.editedAt == updated.editedAt && $0.id > updated.id)
      }
      projection.insert(updated, at: target ?? projection.count)
      visibleByID[id] = updated
      notes = projection
    } else {
      refresh()
    }
    if local { changeSequence &+= 1 }
  }
  /// Returns this device to an empty, unlinked library. Display choices and the
  /// IDs of shared items already imported are kept.
  func eraseLibrary() throws {
    try transaction(local: false) { state in
      var settings = LibrarySettings()
      settings.preferences.sort = state.settings.preferences.sort
      settings.preferences.descending = state.settings.preferences.descending
      settings.preferences.showPreview = state.settings.preferences.showPreview
      settings.captures = state.settings.captures
      state.items = [:]
      state.pending = [:]
      state.history = [:]
      state.baseline = [:]
      state.settings = settings
    }
    issued.removeAll()
    picks.removeAll()
    referenceCache.removeAll()
    attachmentViewers.removeAll()
    openDrafts.removeAll()
    for file in try FileManager.default.contentsOfDirectory(
      at: resourceDirectory, includingPropertiesForKeys: nil)
    { try FileManager.default.removeItem(at: file) }
    try database.compact()
  }
  /// Each row in a selection has a distinct ID. Index the original queue once
  /// instead of rescanning it after every insertion.
  func enqueueBatch(_ rows: [JoplinSyncItem], in next: inout LibraryState, deleted: Bool = false) {
    guard rows.count > 1 else {
      if let row = rows.first { enqueue(row, in: &next, deleted: deleted) }
      return
    }
    let pending = Dictionary(grouping: next.pending.values, by: { $0.item.id })
    for row in rows {
      enqueue(row, in: &next, deleted: deleted, previous: pending[row.id] ?? [])
    }
  }
  /// Keep the sent token until acknowledged. An edit arriving during an upload
  /// has a separate token and cannot be cleared by the earlier response.
  func enqueue(
    _ value: JoplinSyncItem, in next: inout LibraryState, deleted: Bool = false, touch: Bool = true,
    previous: [LibrarySyncChange]? = nil
  ) {
    var item = value
    let prior = next.items[item.id]
    let baseline = next.baseline[item.id]
    let changes = previous ?? next.pending.values.filter { $0.item.id == item.id }
    let priorChange = changes.first
    let baseDigest: String?
    if let priorChange { baseDigest = priorChange.baseDigest }
    else if let prior, prior.libraryUpdated == baseline { baseDigest = prior.syncDigest }
    else { baseDigest = nil }
    if touch {
      let updated = max(Self.now(), (prior?.libraryUpdated ?? 0) + 1)
      item.fields["updated_time"] = String(updated)
      if let prior, item.type == 1, prior.libraryDeleted != item.libraryDeleted {
        item.fields["user_updated_time"] = String(prior.libraryEdited)
      } else {
        item.fields["user_updated_time"] = String(updated)
      }
    }
    if deleted { next.items.removeValue(forKey: item.id) }
    else {
      Self.retainProtection(onMove:item, in:&next)
      next.items[item.id] = item
    }
    if item.fields["is_conflict"] == "1" { return }
    for change in changes where !issued.contains(change.token) {
      next.pending.removeValue(forKey: change.token)
    }
    if deleted && baseline == nil && !changes.contains(where: { issued.contains($0.token) })
    {
      return
    }
    var change = LibrarySyncChange(
      token: Self.id(), item: item, deleted: deleted, baseUpdatedAt: baseline ?? 0, baseDigest: baseDigest)
    if let priorChange { change.baseFolder = priorChange.baseFolder }
    else if baseDigest != nil { change.baseFolder = prior?.editableFolderFields }
    next.pending[change.token] = change
  }
  static func ancestors(_ id: String, in state: LibraryState) -> [JoplinSyncItem]? {
    var current = id
    var result: [JoplinSyncItem] = []
    var seen = Set<String>()
    while !current.isEmpty {
      guard seen.insert(current).inserted, let row = state.items[current], row.type == 2 else {
        return nil
      }
      result.append(row)
      current = row.libraryParent
    }
    return result
  }
  // Device protection belongs to the data even when another client moves it.
  // Promote an inherited lock only if the new path no longer provides it.
  static func retainProtection(onMove row: JoplinSyncItem, in state: inout LibraryState) {
    guard !state.settings.locks.isEmpty, [1,2].contains(row.type),
      let old = state.items[row.id], old.libraryParent != row.libraryParent,
      !state.settings.locks.contains(row.id),
      ancestors(old.libraryParent, in: state)?.contains(where: { state.settings.locks.contains($0.id) }) == true,
      ancestors(row.libraryParent, in: state)?.contains(where: { state.settings.locks.contains($0.id) }) != true
    else { return }
    state.settings.locks.insert(row.id)
  }
  func isProtected(notebookID: String) -> Bool {
    Self.ancestors(notebookID, in: data)?.contains(where: { data.settings.locks.contains($0.id) })
      ?? true
  }
  func isProtected(noteID: String) -> Bool {
    guard let row = data.items[noteID], row.type == 1 else { return true }
    return data.settings.locks.contains(noteID) || isProtected(notebookID: row.libraryParent)
  }
  func canRead(notebookID: String) -> Bool {
    guard !applicationLocked, let chain = Self.ancestors(notebookID, in: data), !chain.isEmpty
    else { return false }
    let scopes = Set(chain.map(\.libraryShare).filter { !$0.isEmpty })
    guard scopes.count <= 1 else { return false }
    return !chain.contains {
      $0.hiddenByEncryption
        || (!$0.libraryShare.isEmpty && data.settings.shareAccess?[$0.libraryShare] == nil)
        || (!isUnlocked && data.settings.locks.contains($0.id))
    }
  }
  func canRead(noteID: String) -> Bool {
    guard let row = data.items[noteID], row.type == 1, !row.hiddenByEncryption else { return false }
    guard canRead(notebookID: row.libraryParent),
      let folders = Self.ancestors(row.libraryParent, in: data)
    else { return false }
    let scope = folders.first(where: { !$0.libraryShare.isEmpty })?.libraryShare ?? ""
    return row.libraryShare == scope && (scope.isEmpty || data.settings.shareAccess?[scope] != nil)
      && (isUnlocked || !data.settings.locks.contains(row.id))
  }
  func writableNotebook(_ id: String, trash: Bool = false) throws -> JoplinSyncItem {
    guard canRead(notebookID: id), var row = data.items[id],
      let chain = Self.ancestors(id, in: data),
      trash || !chain.contains(where: { $0.libraryDeleted != 0 })
    else { throw LibraryError.unavailable }
    guard
      !chain.contains(where: {
        $0.fields["is_read_only"] == "1"
          || (!$0.libraryShare.isEmpty && data.settings.shareAccess?[$0.libraryShare] != true)
      })
    else { throw LibraryError.readOnly }
    if row.libraryShare.isEmpty, let ancestor = chain.first(where: { !$0.libraryShare.isEmpty }) {
      row.fields["share_id"] = ancestor.libraryShare
    }
    return row
  }
  func writableNote(_ id: String, trash: Bool = false) throws -> JoplinSyncItem {
    guard canRead(noteID: id), let row = data.items[id], trash || row.libraryDeleted == 0 else {
      throw LibraryError.unavailable
    }
    _ = try writableNotebook(row.libraryParent, trash: trash)
    guard row.fields["is_read_only"] != "1" else { throw LibraryError.readOnly }
    return row
  }
  func note(id: String) -> LibraryNote? { visibleByID[id] }
  func setUnlocked(_ value: Bool) {
    if !value {
      picks.removeAll()
      referenceCache.removeAll()
    }
    guard isUnlocked != value else { return }
    isUnlocked = value
    picks.removeAll()
    refresh()
  }
  private func protect(_ id: String, locked: Bool) throws {
    guard locked || isUnlocked else { throw LibraryError.unavailable }
    try transaction(local: false) { state in
      if locked { state.settings.locks.insert(id) } else { state.settings.locks.remove(id) }
    }
    picks.removeAll()
  }
  func setLocked(noteID: String, locked: Bool) throws {
    guard canRead(noteID: noteID) else { throw LibraryError.unavailable }
    try protect(noteID, locked: locked)
  }
  func setLocked(notebookID: String, locked: Bool) throws {
    guard canRead(notebookID: notebookID) else { throw LibraryError.unavailable }
    try protect(notebookID, locked: locked)
  }
  func setNoteLocked(id: String, _ value: Bool) throws { try setLocked(noteID: id, locked: value) }
  func setNotebookLocked(id: String, _ value: Bool) throws {
    try setLocked(notebookID: id, locked: value)
  }
  func setPreferences(_ value: LibraryPreferences) throws {
    try transaction(local: false) { $0.settings.preferences = value }
  }

  func refresh() {
    if applicationLocked {
      visibleByID.removeAll()
      manualOrders = [:]
      notebookTrees = [:]
      searches = []
      notes = []
      notebooks = []
      tags = []
      spaces = []
      preferences = data.settings.preferences
      return
    }
    let state = data
    let organization = LibraryOrganization(state)
    searches = organization.searches.values.sorted { $0.name < $1.name }
    let items = Array(state.items.values)
    let occupied = Set(items.map(\.libraryParent))
    let safeBooks = items.filter {
      $0.type == 2 && canRead(notebookID: $0.id)
        && (!LibraryOrganization.isCatalog($0) || occupied.contains($0.id))
    }
    let books = safeBooks.map { row -> LibraryNotebook in
      let lineage = Self.ancestors(row.id, in: state) ?? []
      // A stale placement for a removed space must not strand the notebook.
      // Inherit the closest existing assignment as the desktop client does.
      let place = lineage.compactMap { organization.placements[$0.id] }.first {
        $0 == "personal" || organization.spaces[$0] != nil
      }
      let scope = lineage.first(where: { !$0.libraryShare.isEmpty })?.libraryShare ?? ""
      return LibraryNotebook(
        id: row.id, title: row.title, shareID: scope,
        parentID: row.libraryParent.isEmpty ? nil : row.libraryParent,
        spaceID: place == "personal" ? nil : place,
        deletedAt: lineage.map(\.libraryDeleted).max() ?? 0,
        shortcut: organization.flags["star."+row.id] ?? state.settings.shortcuts.contains(row.id),
        locked: isProtected(notebookID: row.id),
        readOnly: lineage.contains {
          $0.fields["is_read_only"] == "1"
            || (!$0.libraryShare.isEmpty && state.settings.shareAccess?[$0.libraryShare] != true)
        })
    }
    let byID = Dictionary(uniqueKeysWithValues: books.map { ($0.id, $0) })
    let live = books.filter { book in
      book.deletedAt == 0 && state.items[book.id].map(Self.isTemplates) != true
    }
    let booksBySpace = Dictionary(grouping: live) { $0.spaceID ?? "personal" }
    notebookTrees = booksBySpace.reduce(into: [:]) { result, group in
      result[group.key] = LibraryNotebookTree(
        spaceID: group.key, books: group.value, orders: organization.treeOrders)
    }
    let joins = Dictionary(
      grouping: items.filter { $0.type == 6 && !$0.hiddenByEncryption && $0.libraryDeleted == 0 },
      by: { $0.fields["note_id"] ?? "" })
    let visible = items.compactMap { row -> LibraryNote? in
      guard row.type == 1, canRead(noteID: row.id), let book = byID[row.libraryParent] else {
        return nil
      }
      let memberships = organization.memberships[row.id, default: [:]].compactMap {
        id, scope -> String? in
        guard let candidate = byID[id], candidate.deletedAt == 0, candidate.shareID == book.shareID,
          scope == book.shareID, id != book.id
        else { return nil }
        return id
      }
      return LibraryNote(
        id: row.id, title: row.title, body: row.body, notebookID: row.libraryParent,
        shareID: row.libraryShare,
        createdAt: Int64(row.fields["user_created_time"] ?? row.fields["created_time"] ?? "") ?? 0,
        updatedAt: row.libraryUpdated,
        editedAt: row.libraryEdited,
        deletedAt: max(row.libraryDeleted, book.deletedAt),
        markupLanguage: Int(row.fields["markup_language"] ?? "") ?? 1,
        tagIDs: Set((joins[row.id] ?? []).compactMap { $0.fields["tag_id"] }),
        notebookIDs: Set(memberships),
        pinned: organization.flags["pin."+row.id] ?? state.settings.pinned.contains(row.id),
        shortcut: organization.flags["star."+row.id] ?? state.settings.shortcuts.contains(row.id), locked: isProtected(noteID: row.id),
        readOnly: row.fields["is_conflict"] == "1" || book.readOnly || row.fields["is_read_only"] == "1",
        isConflict: row.fields["is_conflict"] == "1", nativeTask: row.fields["is_todo"] == "1" && (Int64(row.fields["todo_completed"] ?? "") ?? 0) == 0)
    }
    // Reuse the visible index for selection sheets, which resolve many IDs.
    visibleByID = Dictionary(uniqueKeysWithValues: visible.map { ($0.id, $0) })
    manualOrders = organization.orders.reduce(into: [:]) { result, entry in
      guard byID[entry.key] != nil else { return }
      result[entry.key] = entry.value.filter { id in
        guard let n = visibleByID[id], n.deletedAt == 0 else { return false }
        return n.notebookID == entry.key || n.notebookIDs.contains(entry.key)
      }
    }
    let visibleTags = Set(visible.flatMap(\.tagIDs))
    notebooks = books.sorted {
      $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending
    }
    notes = visible.sorted {
      $0.editedAt == $1.editedAt ? $0.id < $1.id : $0.editedAt > $1.editedAt
    }
    tags = items.filter { $0.type == 5 && !$0.hiddenByEncryption && $0.libraryDeleted == 0 && visibleTags.contains($0.id) }
      .map { LibraryTag(id: $0.id, title: $0.title) }.sorted { $0.title < $1.title }
    spaces =
      [LibrarySpace(id: "personal", title: "Personal")]
      + organization.spaces.map { LibrarySpace(id: $0.key, title: $0.value) }.sorted {
        $0.title < $1.title
      }
    preferences = state.settings.preferences
  }
}
