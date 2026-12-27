import Foundation
import SQLite3

/// One SQLite commit contains each edit and its sync intent. No note edit is
/// exposed to the UI until its journal, original version, and body are durable.
final class LibraryDatabase {
  private var handle: OpaquePointer?
  private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
  private let encoder = JSONEncoder()
  private let decoder = JSONDecoder()

  init(url: URL) throws {
    guard
      sqlite3_open_v2(
        url.path, &handle, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nil)
        == SQLITE_OK
    else {
      let message = handle.map { String(cString: sqlite3_errmsg($0)) } ?? "Cannot open database."
      sqlite3_close(handle)
      handle = nil
      throw LibraryError.disk(message)
    }
    do {
      sqlite3_busy_timeout(handle, 3000)
      try execute("PRAGMA synchronous=FULL")
      try checkIntegrity(quick:true)
      try execute("CREATE TABLE IF NOT EXISTS version (schema INTEGER NOT NULL)")
      let version = try statement("SELECT schema FROM version LIMIT 1")
      let step = sqlite3_step(version)
      let schema = sqlite3_column_int(version, 0)
      sqlite3_finalize(version)
      guard step == SQLITE_DONE || (step == SQLITE_ROW && schema == 1) else {
        throw LibraryError.newerVersion
      }
      try execute(
        "CREATE TABLE IF NOT EXISTS records (collection TEXT NOT NULL, id TEXT NOT NULL, value BLOB NOT NULL, PRIMARY KEY(collection,id)) WITHOUT ROWID"
      )
      if step == SQLITE_DONE { try execute("INSERT INTO version VALUES(1)") }
    } catch {
      sqlite3_close(handle)
      handle = nil
      throw error
    }
  }
  deinit { sqlite3_close(handle) }
  private func failure() -> Error { LibraryError.disk(String(cString: sqlite3_errmsg(handle))) }
  private func execute(_ sql: String) throws {
    guard sqlite3_exec(handle, sql, nil, nil, nil) == SQLITE_OK else { throw failure() }
  }
  private func statement(_ sql: String) throws -> OpaquePointer {
    var s: OpaquePointer?
    guard sqlite3_prepare_v2(handle, sql, -1, &s, nil) == SQLITE_OK, let s else { throw failure() }
    return s
  }
  private func bind(_ value: String, _ stmt: OpaquePointer, _ column: Int32) throws {
    guard sqlite3_bind_text(stmt, column, value, -1, transient) == SQLITE_OK else {
      throw failure()
    }
  }
  private func rows<T: Decodable>(_ collection: String, _: T.Type) throws -> [String: T] {
    let query = try statement("SELECT id,value FROM records WHERE collection=?")
    defer { sqlite3_finalize(query) }
    try bind(collection, query, 1)
    var output: [String: T] = [:]
    while true {
      let step = sqlite3_step(query)
      if step == SQLITE_DONE { return output }
      guard step == SQLITE_ROW, let key = sqlite3_column_text(query, 0),
        let ptr = sqlite3_column_blob(query, 1)
      else { throw failure() }
      let data = Data(bytes: ptr, count: Int(sqlite3_column_bytes(query, 1)))
      output[String(cString: key)] = try decoder.decode(T.self, from: data)
    }
  }
  private func dataVersion() throws -> Int64 {
    let query = try statement("PRAGMA data_version")
    defer { sqlite3_finalize(query) }
    guard sqlite3_step(query) == SQLITE_ROW else { throw failure() }
    return sqlite3_column_int64(query, 0)
  }
  func load() throws -> LibraryState {
    try execute("BEGIN")
    var finished = false
    defer { if !finished { try? execute("ROLLBACK") } }
    var state = LibraryState()
    state.databaseVersion = try dataVersion()
    state.items = try rows("items", JoplinSyncItem.self)
    state.pending = try rows("outbox", LibrarySyncChange.self)
    state.activity = try rows("activity", [NoteActivity].self)
    state.history = try rows("history", LibraryRevision.self)
    state.baseline = try rows("remote", Int64.self)
    if let settings = try rows("settings", LibrarySettings.self)["library"] {
      state.settings = settings
    }
    try execute("COMMIT")
    finished = true
    return state
  }
  private func changes<T: Encodable & Equatable>(
    _ name: String, _ old: [String: T], _ new: [String: T]
  ) throws {
    let deleted = old.keys.filter { new[$0] == nil }
    let changed = new.filter { old[$0.key] != $0.value }
    if !deleted.isEmpty {
      let stmt = try statement("DELETE FROM records WHERE collection=? AND id=?")
      defer { sqlite3_finalize(stmt) }
      for key in deleted {
        sqlite3_reset(stmt)
        try bind(name, stmt, 1)
        try bind(key, stmt, 2)
        guard sqlite3_step(stmt) == SQLITE_DONE else { throw failure() }
      }
    }
    if !changed.isEmpty {
      let stmt = try statement("INSERT OR REPLACE INTO records VALUES(?,?,?)")
      defer { sqlite3_finalize(stmt) }
      for (key, value) in changed {
        sqlite3_reset(stmt)
        try bind(name, stmt, 1)
        try bind(key, stmt, 2)
        let data = try encoder.encode(value)
        let result = data.withUnsafeBytes {
          sqlite3_bind_blob(stmt, 3, $0.baseAddress, Int32($0.count), transient)
        }
        guard result == SQLITE_OK, sqlite3_step(stmt) == SQLITE_DONE else { throw failure() }
      }
    }
  }
  /// Deleted rows stay readable in free pages until the file is rebuilt.
  func checkIntegrity(quick:Bool = false) throws {
    let query = try statement(quick ? "PRAGMA quick_check(1)" : "PRAGMA integrity_check(1)")
    defer { sqlite3_finalize(query) }
    guard sqlite3_step(query) == SQLITE_ROW, let text = sqlite3_column_text(query,0),
      String(cString:text) == "ok", sqlite3_step(query) == SQLITE_DONE else { throw LibraryError.damaged }
  }

  // SQLite creates one consistent image even when another scene is reading.
  // Never copy an open database and its journal separately.
  func snapshot(to target:URL) throws {
    let query = try statement("VACUUM INTO ?")
    defer { sqlite3_finalize(query) }
    try bind(target.path,query,1)
    guard sqlite3_step(query) == SQLITE_DONE else { throw failure() }
    let file = try FileHandle(forWritingTo:target)
    try file.synchronize()
    try file.close()
    try LibraryDatabase(url:target).checkIntegrity()
  }

  func compact() throws { try execute("VACUUM") }
  // Narrow commits are used only by operations whose complete write set is
  // known. All modes use the same SQLite transaction and stale-writer guard.
  enum CommitScope {
    case full, settings, uploadAttempt(String), acknowledge(String), edit(String)
  }
  func commit(from old: LibraryState, to new: LibraryState, scope: CommitScope = .full) throws {
    try execute("BEGIN IMMEDIATE")
    do {
      // A second iPad scene or store may have committed since this snapshot.
      // SQLite's connection-local counter changes only on another writer's commit.
      guard try dataVersion() == old.databaseVersion else { throw LibraryError.stale }
      switch scope {
      case .settings:
        break
      case .uploadAttempt(let token):
        try changes("outbox", [token:old.pending[token]].compactMapValues { $0 },
                    [token:new.pending[token]].compactMapValues { $0 })
      case .acknowledge(let id):
        try changes("outbox", old.pending, new.pending)
        try changes("remote", [id:old.baseline[id]].compactMapValues { $0 },
                    [id:new.baseline[id]].compactMapValues { $0 })
      case .edit(let noteID):
        var ids: Set<String> = [noteID]
        for (resource, owner) in old.settings.stagedFiles ?? [:] where owner == noteID {
          ids.insert(resource)
        }
        let before = Dictionary(uniqueKeysWithValues: ids.compactMap { key in old.items[key].map { (key,$0) } })
        let after = Dictionary(uniqueKeysWithValues: ids.compactMap { key in new.items[key].map { (key,$0) } })
        try changes("items", before, after)
        try changes("outbox", old.pending, new.pending)
        try changes("history", old.history, new.history)
      case .full:
        try changes("items", old.items, new.items)
        try changes("outbox", old.pending, new.pending)
        try changes("history", old.history, new.history)
        try changes("remote", old.baseline, new.baseline)
      }
      switch scope {
      case .full: try changes("activity",old.activity,new.activity)
      case .edit(let id), .acknowledge(let id):
        try changes("activity", [id:old.activity[id]].compactMapValues { $0 },
                    [id:new.activity[id]].compactMapValues { $0 })
      case .settings, .uploadAttempt: break
      }
      if new.settings != old.settings || old.items.isEmpty {
        try changes("settings", [:], ["library": new.settings])
      }
      try execute("COMMIT")
    } catch {
      try? execute("ROLLBACK")
      throw error
    }
  }
}
