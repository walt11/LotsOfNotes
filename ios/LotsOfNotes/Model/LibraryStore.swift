import Combine
import Foundation

@MainActor final class LibraryStore: ObservableObject {
  let directory: URL
  let resourceDirectory: URL
  private let database: LibraryDatabase
  var data: LibraryState
  var issued: Set<String> = []
  private(set) var cachePolicyVersion: UInt64 = 0
  var inTransactionFiles: Set<URL>?
  var referenceCache: [String: (body: String, language: String?, ids: Set<String>)] = [:]
  var picks: [String: (note: String, version: Int64)] = [:]
  var attachmentViewers: [UUID: String] = [:]
  @Published private(set) var searches:[LibrarySearch] = []
  @Published private(set) var coverValues = [String:String]()
  @Published private(set) var sidebar = [String:String]()
  @Published private(set) var manualOrders: [String: [String]] = [:]
  // Edits commit and update the in-memory projection synchronously. Coalesce
  // only view notifications so a burst of typing doesn't rebuild the entire
  // library on the main actor between keyboard events. Full refreshes (including
  // locks and sync) still publish immediately through the other @Published fields.
  // Cache only the current readable projection. Never persist search text.
  // Hiding a note (including a lock or account change) drops its entry. A save
  // or sync keeps the others, so searching stays quick while notes change.
  private final class SearchEntry {
    let title, body, text: String
    let markup: Int
    init(_ note: LibraryNote, _ text: String) {
      title = note.title
      body = note.body
      markup = note.markupLanguage
      self.text = text
    }
  }
  private let searchText = NSCache<NSString, SearchEntry>()
  private(set) var notes: [LibraryNote] = [] {
    didSet {
      guard !applicationLocked, !notes.isEmpty else { searchText.removeAllObjects(); return }
      let kept = Set(notes.lazy.filter { $0.deletedAt == 0 && !$0.locked }.map(\.id))
      for note in oldValue where !kept.contains(note.id) { searchText.removeObject(forKey: note.id as NSString) }
    }
  }
  func searchBody(_ note: LibraryNote, render: () -> String) -> String {
    let key = note.id as NSString
    guard !applicationLocked, note.deletedAt == 0, !note.locked else { return render() }
    if let hit = searchText.object(forKey: key), hit.markup == note.markupLanguage,
      hit.title == note.title, hit.body == note.body {
      return hit.text
    }
    let text = render()
    // The body shares its storage with the library. Count only the new text.
    let size = text.utf8.count
    if size <= 256 * 1024 { searchText.setObject(SearchEntry(note, text), forKey: key, cost: size) }
    return text
  }
  private var editRefresh: Task<Void,Never>?
  private var lastEdit = ContinuousClock.now

  private func scheduleEditRefresh() {
    lastEdit = .now
    guard editRefresh == nil else { return }
    // Wait for a pause rather than interrupting a burst with a fixed-rate
    // redraw. Bound the wait so long typing sessions still update other views.
    let deadline = lastEdit + .seconds(2)
    editRefresh = Task { @MainActor [weak self] in
      while let last = self?.lastEdit {
        let next = min(last + .milliseconds(750), deadline)
        if next <= .now { break }
        do { try await Task.sleep(until:next,clock:.continuous) } catch { return }
      }
      guard !Task.isCancelled else { return }
      self?.editRefresh = nil
      self?.objectWillChange.send()
    }
  }

  @Published private(set) var notebooks: [LibraryNotebook] = []
  @Published private(set) var tags: [LibraryTag] = []
  @Published private(set) var spaces: [LibrarySpace] = []
  @Published private(set) var preferences = LibraryPreferences()
  private(set) var applicationLocked = false
  @Published private(set) var isUnlocked = false
  private(set) var changeSequence = 0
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
    searchText.totalCostLimit = 24 * 1024 * 1024
    searchText.countLimit = 15000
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
    local: Bool = true, project: Bool = true, changedBody: String? = nil, typing: Bool = false,
    scope: LibraryDatabase.CommitScope = .full, recoverySnapshot:Bool = false, _ update: (inout LibraryState) throws -> Void
  ) throws {
    var next = data
    inTransactionFiles = []
    defer { inTransactionFiles = nil }
    do {
      try update(&next)
      if case .full = scope {
        Self.finishConfirmedMerges(in:&next)
        if local, !data.items.isEmpty {
          var count = 0
          for (id,row) in next.items where data.items[id] != row {
            count += 1
            if count >= 20 { break }
          }
          if recoverySnapshot || count >= 20 || data.items.count - next.items.count >= 20 {
            try makeRecoverySnapshot()
          }
        }
      }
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
      updated.userEditedAt = row.libraryUserEdited
      updated.markupLanguage = Int(row.fields["markup_language"] ?? "") ?? 1
      let target = projection.firstIndex {
        $0.updatedAt < updated.updatedAt
          || ($0.updatedAt == updated.updatedAt && $0.id > updated.id)
      }
      projection.insert(updated, at: target ?? projection.count)
      if typing {
        scheduleEditRefresh()
      } else {
        cancelEditRefresh()
        objectWillChange.send()
      }
      notes = projection
    } else {
      refresh()
    }
    if local { changeSequence &+= 1 }
  }
  /// Returns this device to an empty, unlinked library. Display choices and the
  /// IDs of shared items already imported are kept.
  nonisolated static func requireSpace(at directory: URL, bytes: Int64 = 0, available: Int64? = nil) throws {
    let free = available ?? (try? directory.resourceValues(forKeys:[.volumeAvailableCapacityKey])
      .volumeAvailableCapacity).map(Int64.init)
    // Unknown capacity (for example a file provider) still uses normal
    // transactional error handling. Never wrap a size from a server.
    guard bytes >= 0, bytes <= Int64.max - (32 << 20),
      free.map({ $0 >= bytes + (32 << 20) }) ?? true else {
      throw LibraryError.disk("Low storage. Free space on this device and retry. Your changes remain queued.")
    }
  }
  private var recoveryURL:URL { directory.appendingPathComponent("recovery.sqlite3") }
  var recoveryDate:Date? {
    try? recoveryURL.resourceValues(forKeys:[.contentModificationDateKey]).contentModificationDate
  }
  func verifyDatabase() throws {
    try database.checkIntegrity()
    let reopened = try database.load()
    guard reopened.items.allSatisfy({ $0.key == $0.value.id && JoplinWire.validID($0.key) }),
      reopened.pending.allSatisfy({ $0.key == $0.value.token && JoplinWire.validID($0.value.item.id) })
      else { throw LibraryError.damaged }
  }
  func makeRecoverySnapshot() throws {
    let file = directory.appendingPathComponent("library.sqlite3")
    try Self.requireSpace(at:directory,bytes:Int64(try file.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? 0))
    let temp = directory.appendingPathComponent("snapshot-" + Self.id())
    defer { try? FileManager.default.removeItem(at:temp) }
    try database.snapshot(to:temp)
    if FileManager.default.fileExists(atPath:recoveryURL.path) {
      _ = try FileManager.default.replaceItemAt(recoveryURL,withItemAt:temp)
    } else {
      try FileManager.default.moveItem(at:temp,to:recoveryURL)
    }
    objectWillChange.send()
  }
  // Recover into note history only. Never replace live credentials, cursors,
  // locks, permissions or edits with older ones from a snapshot.
  func recoverPrivateHistory() throws -> Int {
    guard !applicationLocked, recoveryDate != nil else { throw LibraryError.unavailable }
    let backup = try LibraryDatabase(url:recoveryURL).load()
    guard backup.settings.cursors["mobile-account"] == data.settings.cursors["mobile-account"],
      backup.settings.clientID == data.settings.clientID else { throw LibraryError.unavailable }
    var recovered = 0
    try transaction(local:false) { state in
      for (id,row) in backup.items where row.type == 1 && row.libraryShare.isEmpty && !row.hiddenByEncryption {
        guard let current = state.items[id], current.type == 1, current.libraryShare.isEmpty,
          current.title != row.title || current.body != row.body,
          canRead(noteID:id), !isProtected(noteID:id), !backup.settings.locks.contains(id),
          let path = Self.ancestors(row.libraryParent,in:backup),
          !path.contains(where:{ backup.settings.locks.contains($0.id) || !$0.libraryShare.isEmpty }),
          state.history[id + "-" + String(row.libraryUpdated)] == nil else { continue }
        Self.revision(row,in:&state,preserve:true)
        recovered += 1
      }
    }
    return recovered
  }
  func eraseLibrary() throws {
    if FileManager.default.fileExists(atPath:recoveryURL.path) { try FileManager.default.removeItem(at:recoveryURL) }
    try transaction(local: false) { state in
      var settings = LibrarySettings()
      settings.preferences.sort = state.settings.preferences.sort
      settings.preferences.descending = state.settings.preferences.descending
      settings.preferences.showPreview = state.settings.preferences.showPreview
      settings.captures = state.settings.captures
      state.items = [:]
      state.pending = [:]
      state.history = [:]
      state.activity = [:]
      state.baseline = [:]
      state.settings = settings
    }
    issued.removeAll()
    picks.removeAll()
    referenceCache.removeAll()
    attachmentViewers.removeAll()
    for file in try FileManager.default.contentsOfDirectory(
      at: resourceDirectory, includingPropertiesForKeys: nil)
    { try FileManager.default.removeItem(at: file) }
    if FileManager.default.fileExists(atPath:digestDirectory.path) {
      try FileManager.default.removeItem(at:digestDirectory)
    }
    try database.compact()
  }
  /// Keep the sent token until acknowledged. An edit arriving during an upload
  /// has a separate token and cannot be cleared by the earlier response.
  func enqueue(
    _ value: JoplinSyncItem, in next: inout LibraryState, deleted: Bool = false, touch: Bool = true
  ) {
    var item = value
    let prior = next.items[item.id]
    let baseline = next.baseline[item.id]
    let priorChange = next.pending.values.first { $0.item.id == item.id }
    let baseDigest: String?
    if let priorChange { baseDigest = priorChange.baseDigest }
    else if let prior, prior.libraryUpdated == baseline { baseDigest = prior.syncDigest }
    else { baseDigest = nil }
    if touch {
      let updated = max(Self.now(), (next.items[item.id]?.libraryUpdated ?? 0) + 1)
      item.fields["updated_time"] = String(updated)
      item.fields["user_updated_time"] = String(updated)
    }
    if item.type == 1 {
      if deleted { next.activity.removeValue(forKey:item.id) }
      else { next.record(item.id, "Saved locally") }
    }
    if deleted { next.items.removeValue(forKey: item.id) }
    else {
      Self.retainProtection(onMove:item, in:&next)
      next.items[item.id] = item
    }
    if item.fields["is_conflict"] == "1" { return }
    if !deleted { publishParent(of:item, in:&next) }
    for (token, change) in next.pending where change.item.id == item.id && !issued.contains(token) && change.attemptedUpload != true {
      next.pending.removeValue(forKey: token)
    }
    if deleted && next.baseline[item.id] == nil
      && !next.pending.values.contains(where: { $0.item.id == item.id })
    {
      return
    }
    var change = LibrarySyncChange(
      token: Self.id(), item: item, deleted: deleted, baseUpdatedAt: baseline ?? 0, baseDigest: baseDigest)
    if let priorChange { change.baseNote = priorChange.baseNote }
    else if baseDigest != nil, let prior { change.baseNote = NoteMergeBase(prior) }
    if let priorChange { change.baseFields = priorChange.baseFields }
    else if baseDigest != nil, let prior { change.baseFields = NoteFieldBase(prior) }
    if let priorChange { change.baseFolder = priorChange.baseFolder }
    else if baseDigest != nil { change.baseFolder = prior?.editableFolderFields }
    next.pending[change.token] = change
  }
  /// The notebook for recovered drafts stays on this device while it holds only
  /// drafts. A real note placed there needs it on the server too, or the note
  /// has no notebook on other devices.
  func publishParent(of item: JoplinSyncItem, in state: inout LibraryState) {
    guard item.type == 1 || item.type == 2, let parent = state.items[item.libraryParent], parent.type == 2,
      parent.libraryShare.isEmpty, !parent.hiddenByEncryption, state.baseline[parent.id] == nil,
      !state.pending.values.contains(where: { $0.item.id == parent.id }) else { return }
    enqueue(parent, in:&state, touch:false)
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
  func note(id: String) -> LibraryNote? { notes.first { $0.id == id } }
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
    guard !applicationLocked else { throw LibraryError.unavailable }
    let old = preferences
    let before = old.listSorts ?? [:], after = value.listSorts ?? [:]
    let changed = Set(before.keys).union(after.keys).filter { before[$0] != after[$0] }
    let global = old.sortRule(for:nil) != value.sortRule(for:nil)
    try transaction(local: global || !changed.isEmpty) { state in
      if global { try setOrganization("sort.default", value.sortRule(for:nil).wire, in:&state) }
      for key in changed where LibraryOrganization.validScope(key) {
        try setOrganization("sort." + key, after[key]?.wire, in:&state)
      }
      state.settings.preferences = value
    }
  }

  private func cancelEditRefresh() {
    editRefresh?.cancel()
    editRefresh = nil
  }

  func refresh() {
    cancelEditRefresh()
    if applicationLocked {
      coverValues = [:]
      sidebar = [:]
      manualOrders = [:]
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
    sidebar = organization.sidebar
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
        deletedAt: max(row.libraryDeleted, book.deletedAt),
        markupLanguage: Int(row.fields["markup_language"] ?? "") ?? 1,
        tagIDs: Set((joins[row.id] ?? []).compactMap { $0.fields["tag_id"] }),
        notebookIDs: Set(memberships),
        pinned: organization.flags["pin."+row.id] ?? state.settings.pinned.contains(row.id),
        shortcut: organization.flags["star."+row.id] ?? state.settings.shortcuts.contains(row.id), locked: isProtected(noteID: row.id),
        readOnly: row.fields["is_conflict"] == "1" || book.readOnly || row.fields["is_read_only"] == "1",
        isConflict: row.fields["is_conflict"] == "1", nativeTask: row.fields["is_todo"] == "1" && (Int64(row.fields["todo_completed"] ?? "") ?? 0) == 0,
        userEditedAt: row.libraryUserEdited)
    }
    let visibleIDs = Dictionary(uniqueKeysWithValues: visible.map { ($0.id, $0) })
    manualOrders = organization.orders.reduce(into: [:]) { result, entry in
      guard byID[entry.key] != nil else { return }
      result[entry.key] = entry.value.filter { id in
        guard let n = visibleIDs[id], n.deletedAt == 0 else { return false }
        return n.notebookID == entry.key || n.notebookIDs.contains(entry.key)
      }
    }
    let visibleTags = Set(visible.flatMap(\.tagIDs))
    notebooks = books.sorted {
      $0.title.localizedCaseInsensitiveCompare($1.title) == .orderedAscending
    }
    notes = visible.sorted {
      $0.updatedAt == $1.updatedAt ? $0.id < $1.id : $0.updatedAt > $1.updatedAt
    }
    tags = items.filter { $0.type == 5 && !$0.hiddenByEncryption && $0.libraryDeleted == 0 && visibleTags.contains($0.id) }
      .map { LibraryTag(id: $0.id, title: $0.title) }.sorted { $0.title < $1.title }
    spaces =
      [LibrarySpace(id: "personal", title: "Personal")]
      + organization.spaces.map { LibrarySpace(id: $0.key, title: $0.value) }.sorted {
        $0.title < $1.title
      }
    let visibleCovers = organization.covers.filter { byID[$0.key] != nil }
    if visibleCovers != coverValues { coverValues = visibleCovers }
    preferences = organization.applyingSorts(to: state.settings.preferences)
  }
}
