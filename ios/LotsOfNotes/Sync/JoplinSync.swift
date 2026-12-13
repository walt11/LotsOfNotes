import Combine
import CoreFoundation
import CryptoKit
import Foundation

@MainActor final class JoplinSync: ObservableObject {
  @Published private(set) var status = "Saved on this device"
  @Published private(set) var isSyncing = false
  @Published private(set) var lastSuccessfulSync: Date?
  @Published private(set) var lastError: String?
  @Published private(set) var waitingForWifi = false
  @Published private(set) var localWriteFailed = false

  // Persisted queue entries were committed locally. A failed transaction must
  // never be described as either saved or uploaded.
  var recoverySummary: String {
    if isSyncing { return "Syncing…" }
    if localWriteFailed { return "Local save failed" }
    if requiresEncryptionPassword { return "Unlock encrypted sync" }
    if waitingForWifi { return "Waiting for Wi-Fi" }
    if lastError != nil {
      return store.waitingCount > 0 ? "Saved on this device · Upload paused" : "Sync paused"
    }
    if !isConnected { return "On this device only" }
    if !pausedItems.isEmpty { return "Some items need attention" }
    if store.waitingCount > 0 { return "Saved on this device · Waiting to upload" }
    if store.syncIssues > 0 { return "Review conflicting copies" }
    return status
  }
  @Published private(set) var isConnected = false
  @Published private(set) var serverURL = ""
  @Published private(set) var email = ""
  @Published var invitations: [JoplinInvitation] = []
  @Published var sharePermissionOptions: Bool?
  var canSetSharePermissions: Bool { sharePermissionOptions == true }
  @Published private(set) var requiresEncryptionPassword = false
  @Published private(set) var encryptionEnabled = false
  @Published private(set) var compatibilityNotice: String?
  @Published private(set) var pausedItems: [String: String] = [:]
  private var personalKey: JoplinE2EE?
  let store: JoplinSyncStore
  let client: JoplinServer
  let writeCredentials: (JoplinCredentials) throws -> Void
  private let deleteCredentials: () throws -> Void
  var credentials: JoplinCredentials?
  var writableShares: [String: Bool] = [:]
  @Published var ownedShares: [String: String] = [:]
  var encryptedShares: Set<String> = []
  private var inFlight: Task<Void, Error>?
  // A running pass keeps the session it started with, so remember which ended.
  private var endedSessions: Set<String> = []
  private var renewal: Task<JoplinCredentials?, Error>?
  private var refusedPassword: String?
  private var timer: Task<Void, Never>?
  private var debounce: Task<Void, Never>?
  private var closing: Task<Void, Never>?
  private var transfers: [String: Task<URL, Error>] = [:]
  private var foreground = false
  private var connecting = false
  private var unlockAttempt: UUID?
  private let pollInterval: Duration
  private let editDelay: Duration

  init(
    store: JoplinSyncStore, client: JoplinServer? = nil,
    defaults: UserDefaults = .standard, pollInterval: Duration = .seconds(300),
    editDelay: Duration = .seconds(15),
    readCredentials: () -> JoplinCredentials? = JoplinKeychain.load,
    writeCredentials: @escaping (JoplinCredentials) throws -> Void = JoplinKeychain.save,
    deleteCredentials: @escaping () throws -> Void = JoplinKeychain.delete
  ) {
    self.pollInterval = pollInterval
    self.editDelay = editDelay
    self.store = store
    self.client = client?.separate() ?? JoplinServer(settings: defaults)
    self.writeCredentials = writeCredentials
    self.deleteCredentials = deleteCredentials
    let bound = store.syncCursor(for: "mobile-account")
    let saved = readCredentials()
    if let saved, bound == saved.account {
      self.credentials = saved
      self.serverURL = saved.base.absoluteString
      self.email = saved.email
      self.isConnected = true
      self.status = "Ready to sync"
    } else if bound != nil {
      // Restoring a library and restoring Keychain are independent operations.
      // Never sync or evict attachments using credentials from a different library.
      lastError = "Reconnect in Sync Settings using the Joplin account that owns this library."
    } else if saved != nil {
      // A Keychain item can survive app deletion. An unbound library stays
      // offline until its owner explicitly signs in, which needs the password
      // again, so the leftover session has no further use.
      try? deleteCredentials()
      lastError = "This library has no linked account. Sign in again in Sync Settings to enable sync."
    }
    self.client.currentSession = { [weak self] session in
      guard let self, self.endedSessions.contains(session.sessionID),
        let current = self.credentials, current.account == session.account
      else { return session }
      return current
    }
    self.client.renewSession = { [weak self] session in try await self?.renew(session) }
  }

  /// Joplin Server ends a session 12 hours after sign-in, however active it is.
  private func renew(_ ended: JoplinCredentials) async throws -> JoplinCredentials? {
    if let renewal { _ = await renewal.result }
    // Connecting checks a new session before adopting it. Leave that one alone.
    guard let current = credentials, current.account == ended.account else { return nil }
    if endedSessions.contains(ended.sessionID) { return current }
    guard current.sessionID == ended.sessionID else { return nil }
    if let renewal { return try await renewal.value }
    let task = Task<JoplinCredentials?, Error> {
      guard try await self.client.sessionExpired(current) else { return nil }
      // Repeating a refused password could lock the account.
      guard let password = current.password, password != self.refusedPassword else {
        throw JoplinFault.http(401, "")
      }
      let fresh: JoplinCredentials
      do {
        fresh = try await self.client.login(
          base: current.base, email: current.email, password: password)
      } catch JoplinFault.http(let status, _) where status == 401 || status == 403 {
        self.refusedPassword = password
        throw JoplinFault.message(
          "Joplin Server did not accept your saved password. Sign in again in Sync Settings.")
      }
      guard fresh.account == current.account else {
        throw JoplinFault.message("The server returned a different account for this library.")
      }
      // Signing out meanwhile must not bring the session back.
      guard self.credentials?.sessionID == current.sessionID else { throw CancellationError() }
      self.endedSessions.insert(current.sessionID)
      self.credentials = fresh
      // Without the saved copy, the next launch renews again.
      try? self.writeCredentials(fresh)
      return fresh
    }
    renewal = task
    defer { renewal = nil }
    return try await task.value
  }

  func connect(serverURL: String, email: String, password: String) async throws {
    guard !isSyncing, !connecting else { throw JoplinFault.message("Wait for the current sync to finish.") }
    connecting = true
    defer { connecting = false }
    let address = try JoplinServer.address(serverURL)
    let user = email.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !user.isEmpty, !password.isEmpty else {
      throw JoplinFault.message("Enter your server email and password.")
    }
    if let existing = credentials,
      existing.base != address || existing.email.caseInsensitiveCompare(user) != .orderedSame
    {
      throw JoplinFault.message("This library is already associated with another Joplin account. To switch, remove its notes from this device in Sync Settings.")
    }
    let session = try await client.login(base: address, email: user, password: password)
    if let existing = credentials, existing.account != session.account {
      throw JoplinFault.message("The server returned a different account for this library.")
    }
    if let bound = store.syncCursor(for: "mobile-account"), bound != session.account {
      throw JoplinFault.message("Use the account that owns this local library.")
    }
    try await checkTarget(session, allowNew: true, allowLocked: true)
    if let bound = store.syncCursor(for: "mobile-account"), bound != session.account {
      throw JoplinFault.message("Use the account that owns this local library.")
    }
    try writeCredentials(session)
    try store.setSyncCursor(session.account, for: "mobile-account")
    credentials = session
    refusedPassword = nil
    self.serverURL = address.absoluteString
    self.email = user
    isConnected = true
    lastError = nil
    if requiresEncryptionPassword {
      status = "Unlock Joplin encryption to sync"
      return
    }
    try await sync()
  }

  func unlockEncryption(password: String) async throws {
    let session = try requireSession()
    let attempt = UUID()
    unlockAttempt = attempt
    defer { if unlockAttempt == attempt { unlockAttempt = nil } }
    let bytes = try await client.data(
      "GET", JoplinServer.itemPath("info.json") + "/content", session)
    // Native key derivation is deliberately expensive. Keep it off the UI thread.
    let key = try await Task.detached(priority: .userInitiated) {
      try JoplinE2EE.unlock(info: JoplinServer.obj(bytes), password: password)
    }.value
    guard unlockAttempt == attempt else { throw CancellationError() }
    try Task.checkCancellation()
    personalKey = key
    do { try await checkTarget(session) } catch {
      if unlockAttempt == attempt { lockEncryption() }
      throw error
    }
    guard unlockAttempt == attempt else { throw CancellationError() }
    try await sync()
  }
  func lockEncryption() {
    unlockAttempt = nil
    personalKey = nil
    compatibilityNotice = nil
    if encryptionEnabled {
      requiresEncryptionPassword = true
      status = "Unlock Joplin encryption to sync"
    }
  }

  func requireSession() throws -> JoplinCredentials {
    guard let credentials, store.syncCursor(for: "mobile-account") == credentials.account else {
      throw JoplinFault.message("Connect to Joplin Server in Sync Settings.")
    }
    return credentials
  }
  func resume() {
    foreground = true
    guard timer == nil else { return }
    let interval = pollInterval
    timer = Task { [weak self] in
      while !Task.isCancelled {
        if let self, self.isConnected { try? await self.sync() }
        do { try await Task.sleep(for: interval) } catch { return }
      }
    }
  }
  /// True while this library belongs to a Joplin account, signed in or not.
  var hasLinkedAccount: Bool { store.syncCursor(for: "mobile-account") != nil }

  /// Ends the session on this device. Keeping the library leaves it linked, so
  /// only the same account can reconnect. Removing it allows any account.
  func signOut(removingLibrary: Bool) async throws {
    guard !connecting else { throw JoplinFault.message("Wait for the current sync to finish.") }
    connecting = true
    defer { connecting = false }
    let wasForeground = foreground
    suspend()
    unlockAttempt = nil
    // An unfinished pass could write this account's items into an empty library.
    for transfer in transfers.values { transfer.cancel() }
    checkingAccess?.cancel()
    cancelPass()
    await passFinished()
    await store.waitForBatchWrite()
    try deleteCredentials()
    credentials = nil
    personalKey = nil
    isConnected = false
    serverURL = ""
    email = ""
    encryptionEnabled = false
    requiresEncryptionPassword = false
    compatibilityNotice = nil
    waitingForWifi = false
    localWriteFailed = false
    lastError = nil
    lastSuccessfulSync = nil
    pausedItems = [:]
    invitations = []
    sharePermissionOptions = nil
    writableShares = [:]
    ownedShares = [:]
    encryptedShares = []
    status = "Signed out"
    if removingLibrary { try store.eraseLibrary() }
    if wasForeground { resume() }
  }

  private func passFinished() async {
    if let inFlight { _ = await inFlight.result }
    // The caller that started the pass clears it on its next turn.
    while isSyncing { await Task.yield() }
  }
  func cancelPass() { inFlight?.cancel() }
  /// Sends queued edits in the short time iOS allows after leaving the app.
  func uploadBeforeSuspension() async {
    guard isConnected, !requiresEncryptionPassword else { return }
    // A running pass may have read the queue before the last edit.
    await passFinished()
    await store.waitForBatchWrite()
    guard !Task.isCancelled, !foreground, isConnected, store.waitingCount > 0 else { return }
    _ = try? await sync()
  }
  func suspend() {
    foreground = false
    timer?.cancel()
    timer = nil
    debounce?.cancel()
    debounce = nil
    closing?.cancel()
    closing = nil
  }
  func scheduleSync() {
    guard isConnected, foreground else { return }
    debounce?.cancel()
    let delay = editDelay
    debounce = Task { [weak self] in
      do { try await Task.sleep(for: delay) } catch { return }
      await self?.syncLatest()
    }
  }
  /// Uploads waiting edits now, when a note closes or the connection returns.
  func syncWaiting() {
    guard isConnected, foreground, store.waitingCount > 0 else { return }
    closing?.cancel()
    closing = Task { [weak self] in await self?.syncLatest() }
  }
  /// A running pass may have read the queue before the last edit. Joining it
  /// would leave that edit until the next periodic sync.
  private func syncLatest() async {
    if inFlight != nil {
      await passFinished()
      guard !Task.isCancelled, foreground, isConnected, store.waitingCount > 0 else { return }
    }
    guard !Task.isCancelled else { return }
    _ = try? await sync()
  }
  func sync() async throws {
    await store.waitForBatchWrite()
    if let inFlight { return try await inFlight.value }
    let session = try requireSession()
    isSyncing = true
    status = "Syncing…"
    let task = Task { try await self.runSync(session) }
    inFlight = task
    defer {
      inFlight = nil
      isSyncing = false
    }
    do {
      try await task.value
      localWriteFailed = false
      lastError = nil
      if store.waitingCount > 0 || store.syncIssues > 0 {
        status = "\(store.waitingCount) pending · \(store.syncIssues) conflicts"
      } else if !pausedItems.isEmpty {
        status = "Some items need attention"
      } else {
        lastSuccessfulSync = Date()
        status = "Synced " + Date.now.formatted(date: .omitted, time: .shortened)
      }
    } catch where task.isCancelled {
      // The app stopped this pass itself. Queued edits are kept for the next one.
      status = "Saved on this device"
      throw CancellationError()
    } catch {
      status = error.localizedDescription
      lastError = status
      if case LibraryError.disk = error { localWriteFailed = true } else { localWriteFailed = false }
      if case JoplinFault.waitingForWifi = error { waitingForWifi = true }
      throw error
    }
  }
  private func runSync(_ session: JoplinCredentials) async throws {
    pausedItems = [:]
    waitingForWifi = false
    try await checkTarget(session)
    try await refreshPermissions(session)
    try await pull(session)
    let queue = store.pendingSyncItems()
    // Failures discovered during PUT have the same dependency rules as a
    // malformed name. Do not lose a tag or send a note without its new file.
    var blocked = [String:String]()
    var notices = [String:String]()
    for id in unreadableItems(session) {
      notices[id] = "The server copy is damaged or cannot be read. Other items keep syncing. Check it in Joplin."
    }
    for id in store.heldSyncItemIDs() {
      notices[id] = encryptionEnabled
        ? "Shared notebooks are view-only while your account uses encryption. Copy your changes to a private note."
        : "You no longer have permission to edit this shared item. Copy your changes to a private note."
    }
    defer { pausedItems = notices.merging(blocked) { $1 } }
    let queued = Dictionary(queue.map { ($0.item.id, $0) }) { first, _ in first }
    func pause(_ id: String, _ reason: String) {
      blocked[id] = reason
      var work = [id]
      while let dependency = work.popLast() {
        // Only an item missing from the server can leave others incomplete. If
        // it is already there, edits to its children and links are independent.
        guard let source = queued[dependency], source.baseUpdatedAt == 0 else { continue }
        for other in queue where blocked[other.item.id] == nil {
          let row = other.item
          let affected = ["parent_id","note_id","tag_id"].contains { row.fields[$0] == dependency }
            || (source.item.type == 4 && row.type == 1 && row.body.localizedCaseInsensitiveContains(dependency))
          if affected {
            blocked[row.id] = "Waiting for a related item to sync."
            work.append(row.id)
          }
        }
      }
    }
    for change in queue where !change.deleted && change.item.title.contains(where: { $0.isNewline }) {
      pause(change.item.id, "Rename items containing a line break and retry sync.")
    }
    for change in queue {
      // Input can change while an earlier upload is awaiting a response.
      guard store.isCurrent(change) else { continue }
      if blocked[change.item.id] != nil { continue }
      do {
        try await push(change, session)
        if change.item.type == 4 && store.isCurrent(change) {
          pause(change.item.id, "Attachment upload needs confirmation. Retry sync.")
        }
      } catch JoplinFault.waitingForWifi {
        waitingForWifi = true
        pause(change.item.id, JoplinFault.waitingForWifi.localizedDescription)
      } catch JoplinFault.item(let reason) {
        pause(change.item.id, reason)
      } catch JoplinFault.http(413, _) {
        pause(change.item.id, "This item exceeds the server upload limit.")
      } catch JoplinE2EE.Failure.oversized {
        pause(change.item.id, "This item is too large to encrypt on this device.")
      }
    }
    if !blocked.isEmpty {
      let reason = queue.compactMap { blocked[$0.item.id] }.first ?? "Retry sync."
      throw JoplinFault.message("\(blocked.count) paused. \(reason)")
    }
  }

  func checkTarget(_ session: JoplinCredentials, allowNew: Bool = false, allowLocked: Bool = false)
    async throws
  {
    let infoPath = JoplinServer.itemPath("info.json") + "/content"
    let info: JoplinServer.Object
    do { info = try await client.object("GET", infoPath, session) } catch JoplinFault.http(404, _)
      where allowNew
    {
      // A 404 on an existing legacy target is not an invitation to replace it.
      let children = try await client.object(
        "GET", JoplinServer.itemPath("") + "/children", session)
      guard store.syncCursor(for: "mobile-account") == nil, let items = children["items"] as? [Any],
        items.isEmpty, !JoplinServer.flag(children["has_more"])
      else {
        throw JoplinFault.message(
          "Initialize or upgrade this existing sync target with Joplin Desktop before connecting.")
      }
      // Initialize an empty server using the stock sync-v3 info shape.
      let data: JoplinServer.Object = [
        "version": 3, "e2ee": ["value": false, "updatedTime": 0],
        "activeMasterKeyId": ["value": "", "updatedTime": 0], "masterKeys": [],
        "ppk": ["value": NSNull(), "updatedTime": 0], "appMinVersion": "3.0.0",
      ]
      _ = try await client.data(
        "PUT", infoPath, session, body: JSONSerialization.data(withJSONObject: data))
      try await checkTarget(session)
      return
    }
    guard let version = info["version"] as? NSNumber, CFGetTypeID(version) != CFBooleanGetTypeID(),
      version.doubleValue == 3,
      let encryption = info["e2ee"] as? JoplinServer.Object,
      let flag = encryption["value"] as? NSNumber, CFGetTypeID(flag) == CFBooleanGetTypeID()
    else {
      throw JoplinFault.message(
        "This app requires a Joplin version 3 sync target with a recognizable encryption configuration."
      )
    }
    if let min = info["appMinVersion"] as? String,
      min.compare("3.7.24", options: .numeric) == .orderedDescending
    {
      throw JoplinFault.message("This server requires a newer Joplin sync client.")
    }
    let binding = "e2ee-enabled|" + session.account
    if flag.boolValue {
      if store.syncCursor(for: binding) != "1" { try store.setSyncCursor("1", for: binding) }
      encryptionEnabled = true
      if personalKey?.matches(info: info) != true {
        personalKey = nil
        compatibilityNotice = nil
        requiresEncryptionPassword = true
        if !allowLocked {
          throw JoplinFault.message(
            "Enter your Joplin encryption password in Sync Settings to continue.")
        }
      } else {
        requiresEncryptionPassword = false
        let unavailable = personalKey?.unavailableIDs ?? []
        compatibilityNotice = unavailable.isEmpty ? nil :
          "Some items require retired or shared keys. Open them in Joplin. Key IDs " +
          unavailable.sorted().map { String($0.prefix(8)) }.joined(separator: ", ")
        let marker = "limited-key-access|" + session.account
        let value = unavailable.isEmpty ? nil : unavailable.sorted().joined(separator: ",")
        let previous = store.syncCursor(for: marker)
        if previous != value {
          // A restored key must revisit opaque items even if their delta did
          // not change. Reset first so a crash can only cause an extra scan.
          if store.syncCursor(for: session.account) != nil {
            try store.setSyncCursor(nil, for: session.account)
          }
          try store.setSyncCursor(value, for: marker)
        }
      }
    } else {
      guard store.syncCursor(for: binding) != "1" else {
        lockEncryption()
        throw JoplinFault.message(
          "This account previously used end-to-end encryption. Plaintext uploads are disabled to protect your notes."
        )
      }
      encryptionEnabled = false
      requiresEncryptionPassword = false
      compatibilityNotice = nil
      personalKey = nil
    }
  }

  private enum Fetched: Sendable {
    case change(JoplinDeltaMutation), ignored, unreadable
  }
  private func fetchChange(_ id: String, deleted: Bool, _ session: JoplinCredentials) async throws
    -> Fetched
  {
    if deleted { return .change(.remove(id)) }
    do {
      guard let item = try await remoteItem(id, session) else { return .change(.remove(id)) }
      return JoplinWire.supported.contains(item.type) ? .change(.upsert(item)) : .ignored
    } catch JoplinFault.item { return .unreadable }
  }
  // The delta cursor moves past an item that cannot be read. Remember its ID
  // durably so it is fetched again after someone repairs it.
  private func unreadableKey(_ session: JoplinCredentials) -> String { "unreadable|" + session.account }
  private func unreadableItems(_ session: JoplinCredentials) -> Set<String> {
    Set((store.syncCursor(for: unreadableKey(session)) ?? "").split(separator: ",").map(String.init))
  }
  private func saveUnreadable(_ ids: Set<String>, _ session: JoplinCredentials) throws {
    guard ids != unreadableItems(session) else { return }
    try store.setSyncCursor(
      ids.isEmpty ? nil : ids.sorted().joined(separator: ","), for: unreadableKey(session))
  }

  private func pull(_ session: JoplinCredentials) async throws {
    var cursor = store.syncCursor(for: session.account)
    var unreadable = unreadableItems(session)
    if cursor != nil {
      for id in unreadable.shuffled().prefix(50) {
        switch try await fetchChange(id, deleted: false, session) {
        case .unreadable: continue
        case .change(.upsert(let item)): try store.applyRemote(item)
        // A deletion also arrives in the delta, which removes the local copy.
        case .change(.remove), .ignored: break
        }
        unreadable.remove(id)
        try saveUnreadable(unreadable, session)
      }
    }
    var seen = Set<String>()
    if let cursor { seen.insert(cursor) }
    var reset = false
    var candidates = cursor == nil ? store.acknowledgedSyncItemIDs() : []
    var reconciling = !candidates.isEmpty
    repeat {
      let result: JoplinServer.Object
      do {
        result = try await client.object(
          "GET", JoplinServer.itemPath("") + "/delta", session,
          query: cursor.map { [URLQueryItem(name: "cursor", value: $0)] } ?? [])
      } catch JoplinFault.http(_, "resyncRequired") where !reset && cursor != nil {
        reset = true
        cursor = nil
        seen.removeAll()
        candidates = store.acknowledgedSyncItemIDs()
        reconciling = true
        try store.setSyncCursor(nil, for: session.account)
        continue
      }
      guard let events = result["items"] as? [JoplinServer.Object] else {
        throw JoplinFault.message("Invalid Joplin delta response.")
      }
      let next = result["cursor"] as? String ?? (result["cursor"] as? NSNumber)?.stringValue
      if JoplinServer.flag(result["has_more"]) {
        guard let next, !next.isEmpty, seen.insert(next).inserted else {
          throw JoplinFault.message("The server's sync cursor did not advance.")
        }
      }
      let work: [(String, Bool)] = events.compactMap { event in
        guard let name = event["item_name"] as? String, name.hasSuffix(".md") else { return nil }
        let id = String(name.dropLast(3))
        guard JoplinWire.validID(id) else { return nil }
        return (id, JoplinServer.number(event["type"]) == 3)
      }
      var mutations = [JoplinDeltaMutation]()
      for start in stride(from: 0, to: work.count, by: 6) {
        let fetched = try await withThrowingTaskGroup(of: (Int, Fetched).self) {
          group in
          for index in start..<min(start + 6, work.count) {
            let (id, deleted) = work[index]
            group.addTask { (index, try await self.fetchChange(id, deleted: deleted, session)) }
          }
          var chunk = [(Int, Fetched)]()
          for try await entry in group { chunk.append(entry) }
          return chunk.sorted { $0.0 < $1.0 }
        }
        for (index, result) in fetched {
          let id = work[index].0
          unreadable.remove(id)
          switch result {
          case .change(let mutation): mutations.append(mutation)
          case .unreadable: unreadable.insert(id)
          case .ignored: break
          }
        }
      }
      for (id, _) in work { candidates.remove(id) }
      let final = !JoplinServer.flag(result["has_more"])
      if reconciling && final {
        // Old cursors can outlive removal events. Confirm each unmatched
        // acknowledged item against the server before reconciling its deletion.
        for id in candidates where JoplinWire.validID(id) {
          switch try await fetchChange(id, deleted: false, session) {
          case .change(let mutation): mutations.append(mutation)
          case .unreadable: unreadable.insert(id)
          case .ignored: break
          }
        }
      }
      // Record these before the cursor moves. A crash can only repeat a fetch.
      try saveUnreadable(unreadable, session)
      // On interrupted rescan we replay from zero rather than losing the set
      // of local records whose remote existence is still unconfirmed.
      try store.applySyncPage(
        mutations, cursor: reconciling && !final ? nil : next, account: session.account)
      if let next { cursor = next }
      if !JoplinServer.flag(result["has_more"]) { return }
    } while !Task.isCancelled
    throw CancellationError()
  }
  func remoteItem(_ id: String, _ session: JoplinCredentials) async throws
    -> JoplinSyncItem?
  {
    try await versionedItem(id, session)?.0
  }
  private func versionedItem(_ id: String, _ session: JoplinCredentials) async throws -> (
    JoplinSyncItem, JoplinServer.Validator
  )? {
    let body: (Data, JoplinServer.Validator)
    do {
      body = try await client.content(
        JoplinServer.itemPath(id + ".md") + "/content", session: session)
    } catch JoplinFault.http(404, _) { return nil }
    var item = try JoplinWire.parse(body.0, expectedID: id)
    guard JoplinWire.supported.contains(item.type) else { return (item, body.1) }
    if item.fields["encryption_applied"] == "1"
      || !item.fields["encryption_cipher_text", default: ""].isEmpty
    {
      if item.fields["encryption_applied"] == "1", !item.fields["share_id", default: ""].isEmpty {
        // Personal keys do not establish access to another notebook's PKI key.
        // Retain its opaque envelope so one encrypted share cannot stall personal notes.
        item.title = ""
        item.body = ""
        item.fields["is_read_only"] = "1"
        return (item, body.1)
      }
      if encryptionEnabled && personalKey == nil {
        throw JoplinFault.message("Unlock the encryption key to continue syncing.")
      }
      guard let key = personalKey, encryptionEnabled, item.fields["encryption_applied"] == "1",
        item.fields["share_id", default: ""].isEmpty,
        let ciphertext = item.fields["encryption_cipher_text"]
      else {
        throw JoplinFault.item(
          "This encrypted item needs a compatible Joplin key. Encrypted notebook shares are currently supported in Joplin itself."
        )
      }
      if key.needsUnavailableKey(ciphertext) {
        item.title = ""
        item.body = ""
        item.fields["is_read_only"] = "1"
        return (item, body.1)
      }
      let inner: JoplinSyncItem
      do {
        inner = try await Task.detached {
          try JoplinWire.parse(Data(key.decryptString(ciphertext).utf8), expectedID: id)
        }.value
      } catch let failure as JoplinE2EE.Failure {
        // The unlocked keys already match the server. This failure is the item's.
        throw JoplinFault.item(failure.localizedDescription)
      }
      guard self.personalKey != nil else {
        throw JoplinFault.message("Unlock the encryption key to continue syncing.")
      }
      guard inner.type == item.type, inner.fields["share_id", default: ""].isEmpty,
        inner.fields["encryption_applied"] != "1",
        inner.fields["encryption_cipher_text", default: ""].isEmpty
      else {
        throw JoplinFault.item("An encrypted item does not match its outer metadata.")
      }
      let isLocked = item.fields["is_locked"] == "1" || inner.fields["is_locked"] == "1"
      let authoritativeTimestamp = item.fields["updated_time"]
      item = inner
      if let authoritativeTimestamp { item.fields["updated_time"] = authoritativeTimestamp }
      if isLocked { item.fields["is_locked"] = "1" }
    }
    if let share = item.fields["share_id"], !share.isEmpty {
      item.fields["is_read_only"] = writableShares[share] == true ? "0" : "1"
    }
    return (item, body.1)
  }
  // The sync target may have no strong HTTP validator. Compare the complete
  // decoded item immediately before writing, then confirm the result before
  // clearing the durable queue. Only a conditional server write is atomic.
  private func checkUnchanged(_ original: JoplinSyncItem, _ session: JoplinCredentials) async throws -> Bool {
    guard let latest = try await remoteItem(original.id, session) else {
      throw JoplinFault.http(412, "")
    }
    guard latest == original else {
      try store.applyConcurrentRemote(latest)
      return false
    }
    try Task.checkCancellation()
    return true
  }

  // New files are immutable. In particular, moving a file across a sharing
  // boundary gets a fresh ID in the model. Never put new bytes over a live
  // remote resource and then hope its separate metadata write succeeds.
  private nonisolated static func digest(_ url: URL) throws -> SHA256.Digest {
    let source = try FileHandle(forReadingFrom: url)
    defer { try? source.close() }
    var hash = SHA256()
    while let block = try source.read(upToCount: 256 * 1024), !block.isEmpty {
      try Task.checkCancellation()
      hash.update(data: block)
    }
    return hash.finalize()
  }

  private func verifyBinary(_ file: URL, _ item: JoplinSyncItem, _ session: JoplinCredentials)
    async throws -> Bool
  {
    let received: URL
    do { received = try await client.download(".resource/" + item.id, session) }
    catch JoplinFault.http(404, _) { return false }
    defer { try? FileManager.default.removeItem(at: received) }
    let encrypted = item.fields["encryption_blob_encrypted"] == "1"
    let key = personalKey
    let valid = try await Task.detached {
      let clear = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      defer { if encrypted { try? FileManager.default.removeItem(at: clear) } }
      if encrypted {
        guard let key else { throw JoplinE2EE.Failure.keyMissing }
        try key.decryptFile(from: received, to: clear)
      }
      return try Self.digest(encrypted ? clear : received) == Self.digest(file)
    }.value
    guard valid else {
      throw JoplinFault.item("The server has different attachment bytes. The original is still on this device.")
    }
    return true
  }

  private func uploadNewResource(
    _ change: LibrarySyncChange, _ item: JoplinSyncItem, _ session: JoplinCredentials
  ) async throws {
    guard let file = store.syncResourceURL(id: item.id) else {
      throw JoplinFault.item("This attachment is missing on this device. Restore the file and retry.")
    }
    let encrypted = item.fields["encryption_blob_encrypted"] == "1"
    let share = item.fields["share_id"] ?? ""
    // A retry after losing a PUT response reuses matching bytes, including
    // encrypted files which may have a different nonce. Never replace a
    // mismatched orphan on servers that ignore If-None-Match.
    if try await verifyBinary(file, item, session) { return }
    let temporary = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { if encrypted { try? FileManager.default.removeItem(at: temporary) } }
    if encrypted {
      guard let key = personalKey else { throw JoplinE2EE.Failure.keyMissing }
      try await Task.detached { try key.encryptFile(from: file, to: temporary) }.value
    }
    try await checkTarget(session)
    guard encryptionEnabled == encrypted, store.isCurrent(change) else {
      throw JoplinFault.message("This attachment or its encryption configuration changed. Retry sync.")
    }
    do {
      try await client.upload(
        encrypted ? temporary : file, name: ".resource/" + item.id, session: session, shareID: share)
    } catch JoplinFault.http(412, _) {
      // Another attempt may already have completed the binary stage.
    }
    guard try await verifyBinary(file, item, session) else {
      throw JoplinFault.item("The server did not confirm this attachment. Retry sync.")
    }
  }

  private func push(_ change: LibrarySyncChange, _ session: JoplinCredentials) async throws {
    let item = change.item
    guard JoplinWire.validID(item.id), JoplinWire.supported.contains(item.type) else {
      throw JoplinFault.item("The outbox contains an invalid item.")
    }
    let share = item.fields["share_id"] ?? ""
    guard item.fields["encryption_applied"] != "1",
      encryptionEnabled || item.fields["encryption_blob_encrypted"] != "1",
      !encryptionEnabled || share.isEmpty,
      item.fields["encryption_cipher_text", default: ""].isEmpty, item.fields["is_locked"] != "1",
      item.fields["is_read_only"] != "1",
      share.isEmpty || (writableShares[share] == true && !encryptedShares.contains(share))
    else {
      throw JoplinFault.item("A protected or read-only item cannot be uploaded.")
    }
    try await checkTarget(session)
    let versioned = try await versionedItem(item.id, session)
    let remote = versioned?.0
    if let remote {
      let destinationShare = remote.fields["share_id"] ?? ""
      guard remote.fields["encryption_applied"] != "1", remote.fields["is_locked"] != "1",
        destinationShare.isEmpty
          || (writableShares[destinationShare] == true
            && !encryptedShares.contains(destinationShare))
      else {
        throw JoplinFault.item("Permission to change this shared item is unavailable.")
      }
      if item.type == 4 && !change.deleted &&
          (remote.fields["blob_updated_time"] != item.fields["blob_updated_time"] ||
           destinationShare != share || (change.baseUpdatedAt == 0 && !item.matchesRemote(remote))) {
        throw JoplinFault.item("An established attachment changed. Keep the original and attach the replacement as a new file.")
      }
      if !change.deleted && item.matchesRemote(remote) {
        if item.type == 4, change.baseUpdatedAt == 0 {
          guard let file = store.syncResourceURL(id:item.id),
              try await verifyBinary(file,remote,session) else {
            throw JoplinFault.item("The attachment bytes are missing. Restore the file and retry.")
          }
        }
        try store.acknowledgeSync(token: change.token)
        return
      }
      if (Int64(remote.fields["updated_time"] ?? "") ?? 0) < change.baseUpdatedAt {
        throw JoplinFault.item("Server version moved backwards. Upload paused to preserve both versions. Check the server restore before retrying.")
      }
      if Int64(remote.fields["updated_time"] ?? "") != change.baseUpdatedAt
        || change.baseUpdatedAt == 0
      {
        try store.applyRemote(remote)
        return
      }
      // The validator we just read only guards against *future* changes. A
      // different body at the old timestamp has already won a competing write.
      // Treat pre-upgrade rows with no baseline conservatively as well.
      if change.baseDigest != remote.syncDigest {
        try store.applyConcurrentRemote(remote)
        return
      }
    } else if change.baseUpdatedAt != 0 {
      try store.applyRemoteDeletion(id: item.id, type: item.type)
      return
    }
    // A successful status alone does not prove the server saved a first PUT.
    // Retain the queued edit until we can read back the created item.
    let verify = versioned?.1.requiresReadback ?? true
    let stem = JoplinServer.itemPath(item.id + ".md")
    do {
      if change.deleted {
        if let remote {
          if verify {
            guard try await checkUnchanged(remote, session) else { return }
          }
          guard store.isCurrent(change) else { return }
          try await client.writeItem(
            "DELETE", path: stem, session: session, data: nil, previous: versioned?.1)
          if verify, let remaining = try await remoteItem(item.id, session) {
            if remaining != remote { try store.applyConcurrentRemote(remaining) }
            throw JoplinFault.item("The server did not confirm the deletion. Check Sync and recovery.")
          }
        }
      } else {
        var serializedItem = item
        if encryptionEnabled && item.type == 4 {
          serializedItem.fields["encryption_blob_encrypted"] = "1"
        }
        let raw = try JoplinWire.encode(serializedItem)
        let payload: Data
        if encryptionEnabled {
          guard let key = personalKey, share.isEmpty else {
            throw JoplinFault.message("Unlock the note's personal encryption key.")
          }
          let visible: Set<String> = [
            "note_id", "tag_id", "parent_id", "share_id", "updated_time", "deleted_time",
            "is_locked", "extracted_resource_ids",
          ]
          var fields = item.fields.filter { visible.contains($0.key) }
          fields["encryption_applied"] = "1"
          fields["encryption_cipher_text"] = try await Task.detached {
            try key.encryptString(String(decoding: raw, as: UTF8.self))
          }.value
          guard self.personalKey != nil else {
            throw JoplinFault.message("Unlock the encryption key to continue syncing.")
          }
          payload = try JoplinWire.encode(
            JoplinSyncItem(id: item.id, type: item.type, title: "", body: "", fields: fields))
        } else {
          payload = raw
        }
        if item.type == 4 && remote == nil {
          try await uploadNewResource(change, serializedItem, session)
          try await checkTarget(session)
          guard encryptionEnabled == (serializedItem.fields["encryption_blob_encrypted"] == "1") else {
            throw JoplinFault.message("The server encryption configuration changed. Sync again.")
          }
        }
        if verify, let remote {
          guard try await checkUnchanged(remote, session) else { return }
        } else if item.type == 4 {
          // A binary transfer can outlast a concurrent remote edit.
          let latest = try await remoteItem(item.id, session)
          if latest != remote {
            if remote == nil {
              throw JoplinFault.item("The attachment identifier was claimed during upload. The original is still on this device.")
            }
            if let latest {
              try store.applyRemote(latest)
            } else {
              try store.applyRemoteDeletion(id: item.id, type: item.type)
            }
            return
          }
        }
        guard store.isCurrent(change) else { return }
        try await client.writeItem(
          "PUT", path: stem + "/content", session: session,
          query: share.isEmpty ? [] : [URLQueryItem(name: "share_id", value: share)],
          data: payload, previous: versioned?.1)
        if verify || item.type == 4 {
          let confirmed = try await remoteItem(item.id, session)
          guard let confirmed, serializedItem.matchesRemote(confirmed) else {
            if item.type == 4 {
              throw JoplinFault.item("The server did not confirm the attachment metadata. Retry sync.")
            }
            if let confirmed, confirmed != remote {
              try store.applyConcurrentRemote(confirmed)
            }
            throw JoplinFault.item("The server did not confirm this edit. Check Sync and recovery.")
          }
        }
      }
    } catch JoplinFault.http(412, _) {
      if item.type == 4 || remote == nil {
        throw JoplinFault.item("The server could not confirm this new item. Retry sync before changing it.")
      }
      if let latest = try await remoteItem(item.id, session) {
        if latest != remote { try store.applyConcurrentRemote(latest) }
      } else {
        try store.applyRemoteDeletion(id: item.id, type: item.type)
      }
      return
    } catch JoplinFault.http(let code, _) where [400, 403, 422].contains(code) {
      // The server can refuse one item and accept others, so keep going.
      throw JoplinFault.item("Joplin Server rejected this item (HTTP \(code)). Check its notebook permissions.")
    }
    try store.acknowledgeSync(token: change.token)
  }

  func canRedownload(_ item:JoplinSyncItem) async -> Bool {
    guard item.type == 4, let session=try? requireSession(), !isSyncing else { return false }
    do {
      guard let metadata=try await remoteItem(item.id,session),
        metadata.fields["blob_updated_time"] == item.fields["blob_updated_time"],
        metadata.fields["size"] == item.fields["size"],
        (metadata.fields["share_id"] ?? "") == (item.fields["share_id"] ?? "") else { return false }
      _ = try await client.data("HEAD",JoplinServer.itemPath(".resource/"+item.id)+"/content",session)
      return true
    } catch { return false }
  }
  private var checkingAccess: Task<Void,Error>?
  private func attachmentAccess(_ session:JoplinCredentials) async throws {
    if let task = checkingAccess { return try await task.value }
    let task = Task {
      try await self.checkTarget(session)
      try await self.refreshPermissions(session)
    }
    checkingAccess = task
    defer { checkingAccess = nil }
    try await task.value
  }
  func fetchAttachment(id: String) async throws -> URL {
    guard JoplinWire.validID(id), store.canFetchResource(id: id) else {
      throw JoplinFault.message("This attachment is unavailable.")
    }
    if let cached = store.syncResourceURL(id: id) { return cached }
    if let pending = transfers[id] { return try await pending.value }
    let session = try requireSession()
    let task = Task<URL, Error> {
      try await self.attachmentAccess(session)
      guard self.store.canFetchResource(id: id),
        let resource = try await self.remoteItem(id, session), resource.type == 4,
        resource.fields["encryption_applied"] != "1"
      else { throw JoplinFault.message("This file cannot be downloaded.") }
      let share = resource.fields["share_id"] ?? ""
      guard
        share.isEmpty
          || (self.writableShares[share] != nil && !self.encryptedShares.contains(share))
      else {
        throw JoplinFault.message("You no longer have access to this attachment.")
      }
      let file = try await self.client.download(".resource/" + id, session)
      defer { try? FileManager.default.removeItem(at: file) }
      guard self.store.canFetchResource(id: id), try await self.remoteItem(id, session) == resource else {
        throw JoplinFault.message("This attachment changed during download. Sync and try again.")
      }
      if resource.fields["encryption_blob_encrypted"] == "1" {
        guard let key = self.personalKey, share.isEmpty else {
          throw JoplinFault.message("Unlock the personal encryption key to open this file.")
        }
        let clear = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: clear) }
        try await Task.detached { try key.decryptFile(from: file, to: clear) }.value
        guard self.personalKey != nil, self.store.canFetchResource(id: id) else {
          throw JoplinFault.message("This attachment is locked.")
        }
        let actual =
          try FileManager.default.attributesOfItem(atPath: clear.path)[.size] as? NSNumber
        guard let expected = Int64(resource.fields["size"] ?? ""), expected >= 0,
          actual?.int64Value == expected
        else {
          throw JoplinFault.message(
            "The decrypted file does not match the attachment's authenticated size.")
        }
        await self.store.waitForBatchWrite()
        try self.store.storeDownloadedResource(resource, source: clear)
      } else {
        await self.store.waitForBatchWrite()
        try self.store.storeDownloadedResource(resource, source: file)
      }
      guard let url = self.store.syncResourceURL(id: id) else {
        throw JoplinFault.message("The downloaded attachment could not be opened.")
      }
      return url
    }
    transfers[id] = task
    defer { transfers.removeValue(forKey: id) }
    return try await task.value
  }
}
