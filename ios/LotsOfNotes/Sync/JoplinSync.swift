import Combine
import CoreFoundation
import CryptoKit
import Foundation
import Network

@MainActor final class JoplinSync: ObservableObject {
  @Published private(set) var status = "Saved on this device"
  @Published private(set) var isSyncing = false
  @Published private(set) var progress = ""
  @Published private(set) var retryAt:Date?
  @Published private(set) var deletionReview:DeletionReview?
  private var approvedRemoval:DeletionReview?
  private var retryAttempt = 0
  private var followUps = 0
  private var retry:Task<Void,Never>?
  private var reachability:NWPathMonitor?
  private var lastProgress = ContinuousClock.now
  private var stalled:UUID?
  private var passStarted = Date()
  private var readCount = 0
  private var sentCount = 0

  struct DeletionReview: Equatable, Identifiable {
    let id:String
    let count:Int
    let possibleReset:Bool
  }

  // Authorize one exact set of remote and local versions, never "the next
  // deletion". An edit or changed response forces a fresh review.
  static func review(_ changes:[String:JoplinDeltaMutation], in library:LibraryStore, account:String,
                     rescanning:Bool) -> DeletionReview? {
    guard !changes.isEmpty else { return nil }
    let rows = library.data.items.values.filter { [1,2,4].contains($0.type) && $0.libraryDeleted == 0 &&
      library.hasAcknowledgedItem($0.id) && !$0.hiddenByEncryption }
    let removedBooks = Set(changes.keys.filter { library.data.items[$0]?.type == 2 })
    let affected = rows.filter { row in
      if changes[row.id] != nil { return true }
      guard !removedBooks.isEmpty, row.type != 4 else { return false }
      return LibraryStore.ancestors(row.libraryParent,in:library.data)?.contains { removedBooks.contains($0.id) } == true
    }
    let notes = rows.filter { $0.type == 1 && $0.libraryShare.isEmpty }
    let affectedNotes = affected.filter { $0.type == 1 && $0.libraryShare.isEmpty }.count
    let reset = rescanning && !affected.isEmpty &&
      (affected.count == rows.count || (!notes.isEmpty && affectedNotes == notes.count))
    guard reset || affected.count >= 20 ||
      (affected.count >= 5 && affected.count * 5 >= rows.count) ||
      (affectedNotes >= 5 && affectedNotes * 5 >= notes.count) else { return nil }
    var hash = SHA256()
    hash.update(data:Data(account.utf8))
    for row in affected.sorted(by:{ $0.id < $1.id }) {
      hash.update(data:Data(row.syncDigest.utf8))
    }
    for key in changes.keys.sorted() {
      hash.update(data:Data(key.utf8))
      if case .upsert(let row) = changes[key] { hash.update(data:Data(row.syncDigest.utf8)) }
    }
    return DeletionReview(id:Data(hash.finalize()).base64EncodedString(),count:affected.count,possibleReset:reset)
  }

  func approveDeletions(_ review:DeletionReview) async throws {
    guard review == deletionReview, !isSyncing, !connecting else { throw LibraryError.stale }
    approvedRemoval = review
    defer { approvedRemoval = nil }
    try await sync()
  }
  func checkEntireLibrary() async throws {
    guard !isSyncing, !connecting else { throw LibraryError.stale }
    let session = try requireSession()
    try store.setSyncCursor(nil,for:session.account)
    try await sync()
  }
  private func report(_ label:String, remaining:Int? = nil, more:Bool = false) {
    lastProgress = .now
    var text = label
    if let remaining {
      text += " · \(remaining) remaining" + (more ? " on this page" : "")
      let completed = readCount + sentCount
      let elapsed = Date().timeIntervalSince(passStarted)
      if remaining > 0, completed >= 5, elapsed > 2 {
        let seconds = Int(ceil(elapsed * Double(remaining) / Double(completed)))
        text += " · about " + (seconds >= 60 ? "\(max(1, (seconds+30)/60)) min" : "\(seconds)s")
      }
    }
    progress = text
  }

  private func log(_ event:String, complete:Bool = false) {
    guard let library = store as? LibraryStore else { return }
    // Callers supply fixed labels, never server messages, IDs, URLs or titles.
    let summary = "\(event) · \(readCount) checked · \(sentCount) sent · \(store.waitingCount) waiting"
    try? library.transaction(local:false,project:false,scope:.settings) { state in
      let entry = NoteActivity(time:LibraryStore.now(),action:summary)
      state.settings.healthLog = [entry] + Array((state.settings.healthLog ?? []).prefix(29))
      if complete { state.settings.lastCompleteSync = lastSuccessfulSync }
    }
  }
  private func cancelRetry() {
    retry?.cancel()
    retry = nil
    reachability?.cancel()
    reachability = nil
    retryAt = nil
  }
  private func scheduleRetry(_ error:Error) {
    guard foreground, canSchedule, deletionReview == nil else { return }
    var offline = false, network = false
    var requestedDelay = 0
    switch error {
    case let failure as URLError:
      guard [.timedOut,.networkConnectionLost,.notConnectedToInternet,.cannotFindHost,
        .cannotConnectToHost,.dnsLookupFailed].contains(failure.code) else { return }
      network = true
      offline = failure.code == .notConnectedToInternet
    case JoplinFault.http(let code,let reason) where [408,429,500,502,503,504].contains(code):
      if reason.hasPrefix("retry:") { requestedDelay = Int(reason.dropFirst(6)) ?? 0 }
      else if code == 429 { requestedDelay = 60 }
    default: return
    }
    cancelRetry()
    let delays = [5,15,45,120,300]
    let seconds = delays[min(retryAttempt,delays.count-1)]
    retryAttempt = min(delays.count-1,retryAttempt+1)
    // A customized foreground polling interval remains an upper bound.
    let delay = max(Duration.seconds(requestedDelay),min(pollInterval,.seconds(seconds)))
    retryAt = Date(timeIntervalSinceNow:Double(delay.components.seconds) + Double(delay.components.attoseconds) / 1e18)
    retry = Task { [weak self] in
      do { try await Task.sleep(for:delay) } catch { return }
      guard let self else { return }
      self.retry = nil
      self.cancelRetry()
      guard self.foreground, self.canSchedule, !self.isSyncing else { return }
      try? await self.sync()
    }
    if network {
      let monitor = NWPathMonitor()
      reachability = monitor
      // The first report describes the present. It only justifies one early
      // retry, or a broken connection would be tried without a pause. After
      // that wait for the connection to come back, however long it was gone.
      let early = offline && retryAttempt == 1
      let wasDown = LockedFlag()
      monitor.pathUpdateHandler = { [weak self,weak monitor] path in
        guard path.status == .satisfied else { wasDown.set(); return }
        guard early || wasDown.isSet else { return }
        Task { @MainActor in
          guard let self, let monitor, self.reachability === monitor,
            self.foreground, self.canSchedule, !self.isSyncing else { return }
          try? await self.sync()
        }
      }
      monitor.start(queue:DispatchQueue.global(qos:.utility))
    }
  }
  @Published private(set) var lastSuccessfulSync: Date?
  @Published private(set) var lastError: String?
  @Published private(set) var waitingForWifi = false
  @Published private(set) var localWriteFailed = false

  // Persisted queue entries were committed locally. A failed transaction must
  // never be described as either saved or uploaded.
  var recoverySummary: String {
    if isSyncing { return "Syncing…" }
    if needsSignIn { return "Sign in again to resume sync" }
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
  @Published private(set) var needsSignIn = false
  @Published private(set) var automaticSignIn = false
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
  private(set) var rejectedTokens: [String:String] = [:]
  private var personalKey: JoplinE2EE?
  let store: JoplinSyncStore
  let client: JoplinServer
  private let readCredentials: () -> JoplinCredentials?
  let writeCredentials: (JoplinCredentials) throws -> Void
  private let deleteCredentials: () throws -> Void
  var credentials: JoplinCredentials?
  var writableShares: [String: Bool] = [:]
  @Published var ownedShares: [String: String] = [:]
  var encryptedShares: Set<String> = []
  private var inFlight: Task<Void, Error>?
  private var timer: Task<Void, Never>?
  private var debounce: Task<Void, Never>?
  private var transfers: [String: Task<URL, Error>] = [:]
  private var foreground = false
  private var connecting = false
  private var signingOut = false
  private var unlockAttempt: UUID?
  private let pollInterval: Duration
  private let editDelay: Duration
  private let stallLimit: Duration

  init(
    store: JoplinSyncStore, client: JoplinServer? = nil,
    defaults: UserDefaults = .standard, pollInterval: Duration = .seconds(300),
    editDelay: Duration = .seconds(15), stallLimit: Duration = .seconds(300),
    readCredentials: @escaping () -> JoplinCredentials? = JoplinKeychain.load,
    writeCredentials: @escaping (JoplinCredentials) throws -> Void = JoplinKeychain.save,
    deleteCredentials: @escaping () throws -> Void = JoplinKeychain.delete
  ) {
    self.pollInterval = pollInterval
    self.editDelay = editDelay
    self.stallLimit = stallLimit
    self.store = store
    self.client = client ?? JoplinServer(settings: defaults)
    self.readCredentials = readCredentials
    self.writeCredentials = writeCredentials
    self.deleteCredentials = deleteCredentials
    let bound = store.syncCursor(for: "mobile-account")
    let saved = readCredentials()
    if let saved, bound == saved.account {
      self.credentials = saved
      self.credentials?.renewalPassword = nil
      self.automaticSignIn = saved.renewalPassword != nil
      self.serverURL = saved.base.absoluteString
      self.email = saved.email
      self.isConnected = true
      self.lastSuccessfulSync = (store as? LibraryStore)?.data.settings.lastCompleteSync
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
  }

  func connect(serverURL: String, email: String, password: String, remember: Bool = false) async throws {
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
    var saved = session
    saved.renewalPassword = remember ? password : nil
    try writeCredentials(saved)
    try store.setSyncCursor(session.account, for: "mobile-account")
    automaticSignIn = remember
    needsSignIn = false
    credentials = session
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
    guard !signingOut, let credentials, store.syncCursor(for: "mobile-account") == credentials.account else {
      throw JoplinFault.message("Connect to Joplin Server in Sync Settings.")
    }
    return credentials
  }
  private var lastCompletedCheck: ContinuousClock.Instant?
  private(set) var passID: UUID?
  var canSchedule: Bool {
    isConnected && !signingOut && !needsSignIn && !requiresEncryptionPassword
  }
  var needsHandoff: Bool { isSyncing || (canSchedule && store.hasRunnableUploads) }
  var needsAutomaticCheck: Bool {
    guard canSchedule, !connecting, !isSyncing, retry == nil, deletionReview == nil else { return false }
    guard !store.hasRunnableUploads, lastError == nil, let lastCompletedCheck else { return true }
    return lastCompletedCheck.duration(to: .now) >= min(pollInterval, .seconds(60))
  }

  // An expiration may arrive after a different pass has started.
  func expireBackgroundPass(_ id: UUID) {
    if !foreground && passID == id { cancelPass() }
  }
  func scheduledRefresh(id: UUID, conservingPower: Bool) async throws {
    guard !Task.isCancelled, !foreground, needsAutomaticCheck,
          !conservingPower || store.hasRunnableUploads else { return }
    try await sync(owner:id)
  }

  func resume() {
    foreground = true
    guard !signingOut, timer == nil else { return }
    let interval = pollInterval
    timer = Task { [weak self] in
      while !Task.isCancelled {
        // Foregrounding can race the end of an expired background grant.
        if let self, self.isSyncing { await self.passFinished() }
        guard !Task.isCancelled else { return }
        if let self, self.needsAutomaticCheck { try? await self.sync() }
        let saveEnergy = ProcessInfo.processInfo.isLowPowerModeEnabled && self?.store.hasRunnableUploads == false
        let delay = saveEnergy ? interval * 3 : interval
        do { try await Task.sleep(for: delay, tolerance: min(delay / 10, .seconds(30))) } catch { return }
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
    signingOut = true
    defer {
      signingOut = false
      connecting = false
      // A failed Keychain deletion leaves the session active. Restore its
      // scheduler only if the app is still in the foreground.
      if foreground { resume() }
    }
    stopScheduling()
    unlockAttempt = nil
    // An unfinished pass could write this account's items into an empty library.
    let pendingTransfers = Array(transfers.values)
    let access = checkingAccess
    for transfer in pendingTransfers { transfer.cancel() }
    access?.cancel()
    cancelPass()
    await passFinished()
    _ = await access?.result
    for transfer in pendingTransfers { _ = await transfer.result }
    try deleteCredentials()
    credentials = nil
    automaticSignIn = false
    needsSignIn = false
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
    lastCompletedCheck = nil
    lastSuccessfulSync = nil
    deletionReview = nil
    approvedRemoval = nil
    retryAttempt = 0
    rejectedTokens = [:]
    pausedItems = [:]
    invitations = []
    sharePermissionOptions = nil
    writableShares = [:]
    ownedShares = [:]
    encryptedShares = []
    status = "Signed out"
    if removingLibrary { try store.eraseLibrary() }
  }

  private func passFinished() async {
    // Sign-out must drain even when its own caller was cancelled.
    while let current = inFlight {
      let owner = passID
      _ = await current.result
      // The caller clears the completed pass on its next turn. If a new
      // transfer started meanwhile, await it instead of spinning until done.
      if owner == passID { await Task.yield() }
    }
  }
  func cancelPass() { inFlight?.cancel() }
  /// Sends queued edits in the short time iOS allows after leaving the app.
  func uploadBeforeSuspension(owner: UUID = UUID()) async {
    guard canSchedule, !Task.isCancelled else { return }
    // A running pass may have read the queue before the last edit.
    await passFinished()
    guard !Task.isCancelled, !foreground, canSchedule, store.hasRunnableUploads else { return }
    _ = try? await sync(owner:owner)
  }
  func suspend() {
    foreground = false
    stopScheduling()
  }
  private func stopScheduling() {
    cancelRetry()
    timer?.cancel()
    timer = nil
    debounce?.cancel()
    debounce = nil
  }
  func scheduleSync() {
    guard canSchedule, foreground, deletionReview == nil, retry == nil else { return }
    debounce?.cancel()
    let delay = editDelay
    debounce = Task { [weak self] in
      do { try await Task.sleep(for: delay) } catch { return }
      guard let self else { return }
      // The active pass may already have read a snapshot of the queue.
      // Joining it would consume the debounce without sending the later edit.
      await self.passFinished()
      guard !Task.isCancelled, self.foreground, self.canSchedule,
            self.store.hasRunnableUploads else { return }
      _ = try? await self.sync()
    }
  }
  func sync() async throws { try await sync(owner:UUID()) }
  private func sync(owner: UUID) async throws {
    if let inFlight { return try await inFlight.value }
    let session = try requireSession()
    cancelRetry()
    passStarted = Date()
    readCount = 0
    sentCount = 0
    stalled = nil
    report("Checking server")
    passID = owner
    isSyncing = true
    status = "Syncing…"
    let task = Task { try await self.syncWithRenewal(session) }
    inFlight = task
    let limit = stallLimit
    let watcher = Task { [weak self] in
      var moved = self?.client.meter.bytes
      while !Task.isCancelled {
        do { try await Task.sleep(for:limit / 10) } catch { return }
        guard let self, self.passID == owner else { return }
        let now = self.client.meter.bytes
        if now != moved { moved = now; self.lastProgress = .now }
        if self.lastProgress.duration(to:.now) > limit {
          self.stalled = owner
          self.cancelPass()
          return
        }
      }
    }
    defer {
      watcher.cancel()
      progress = ""
      passID = nil
      inFlight = nil
      isSyncing = false
    }
    do {
      try await task.value
      retryAttempt = 0
      lastCompletedCheck = .now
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
      // A pass can combine local and server changes after reading its queue.
      // Send them now rather than at the next poll, but never in a tight loop.
      if store.waitingCount == 0 { followUps = 0 }
      else if store.hasRunnableUploads, followUps < 2 { followUps += 1; scheduleSync() }
      let complete = store.waitingCount == 0 && store.syncIssues == 0 && pausedItems.isEmpty
      log(complete ? "Complete" : "Needs attention", complete:complete)
    } catch where task.isCancelled {
      if stalled == owner {
        let error = URLError(.timedOut)
        status = "Sync stopped responding. Changes remain queued."
        lastError = status
        log("Stall detected")
        scheduleRetry(error)
        throw error
      }
      log("Interrupted")
      lastCompletedCheck = nil
      // The app stopped this pass itself. Queued edits are kept for the next one.
      status = "Saved on this device"
      throw CancellationError()
    } catch {
      status = error.localizedDescription
      lastError = status
      if case LibraryError.disk = error { localWriteFailed = true } else { localWriteFailed = false }
      if case JoplinFault.waitingForWifi = error { waitingForWifi = true }
      scheduleRetry(error)
      if !localWriteFailed { log(retryAt == nil ? "Paused" : "Retry scheduled") }
      throw error
    }
  }
  func forgetSignIn() throws {
    guard !isSyncing, !connecting else { throw LibraryError.stale }
    try writeCredentials(requireSession())
    automaticSignIn = false
  }

  private func syncWithRenewal(_ session: JoplinCredentials) async throws {
    do {
      try await runSync(session)
      needsSignIn = false
      return
    } catch JoplinFault.http(let status, _) where status == 401 || status == 403 {
      if status == 403, try await !client.sessionDenied(session) {
        throw JoplinFault.message("Your session is valid. Joplin Server refused a sync request (HTTP 403). Check server and share access. Your edits are still on this device.")
      }
    }
    try Task.checkCancellation()
    let signIn = JoplinFault.message("Joplin Server rejected the saved session. Sign in again in Sync Settings. Your edits stay on this device.")
    guard !needsSignIn, automaticSignIn, let saved = readCredentials(),
          saved.sessionID == session.sessionID, saved.account == session.account,
          let password = saved.renewalPassword, !password.isEmpty else {
      needsSignIn = true
      throw signIn
    }
    // A single renewal inside the shared sync task. Retry the whole pass so
    // permissions, remote versions and the durable queue are checked anew.
    let renewed: JoplinCredentials
    do {
      renewed = try await client.login(base:session.base,email:session.email,password:password)
    } catch JoplinFault.http(let code, _) where code == 401 || code == 403 {
      needsSignIn = true
      try forgetRejectedPassword(session)
      throw signIn
    }
    try Task.checkCancellation()
    guard !signingOut, credentials?.sessionID == session.sessionID,
          renewed.account == session.account, store.syncCursor(for:"mobile-account") == renewed.account else {
      needsSignIn = true
      try forgetRejectedPassword(session)
      throw JoplinFault.message("The renewed session did not match this library. Sign in with the original account.")
    }
    var persisted = renewed
    persisted.renewalPassword = password
    try writeCredentials(persisted)
    credentials = renewed
    do { try await runSync(renewed) }
    catch JoplinFault.http(let code, _) where code == 401 || code == 403 {
      if code == 403, try await !client.sessionDenied(renewed) { throw JoplinFault.http(403,"") }
      needsSignIn = true
      try forgetRejectedPassword(renewed)
      throw signIn
    }
  }

  private func forgetRejectedPassword(_ session:JoplinCredentials) throws {
    try Task.checkCancellation()
    guard !signingOut, credentials?.sessionID == session.sessionID else { throw CancellationError() }
    try writeCredentials(session)
    automaticSignIn = false
  }

  func resetUpload(_ change: LibrarySyncChange) async throws {
    _ = try requireSession()
    guard !isSyncing, !connecting, let library = store as? LibraryStore else { throw LibraryError.stale }
    try library.rebuildUpload(change)
    let id = change.item.id
    rejectedTokens.removeValue(forKey:id)
    pausedItems.removeValue(forKey:id)
    try await sync()
  }

  func setUploadPaused(_ paused: Bool, change: LibrarySyncChange) throws {
    guard !isSyncing, let library = store as? LibraryStore,
          paused ? rejectedTokens[change.item.id] == change.token : change.retriesPaused == true
    else { throw LibraryError.stale }
    try library.setRetriesPaused(paused, for:change)
    if paused {
      pausedItems[change.item.id] = "Retries paused on this device. Resume or edit the note to try again."
    } else {
      pausedItems.removeValue(forKey:change.item.id)
    }
  }

  @discardableResult func recoverRejectedEdit(_ change: LibrarySyncChange,
      syncCopy: Bool = false) async throws -> String? {
    let session = try requireSession()
    guard !isSyncing, !connecting, let library = store as? LibraryStore,
          rejectedTokens[change.item.id] == change.token, change.baseUpdatedAt > 0,
          library.currentUpload(change.item.id) == change else { throw LibraryError.stale }
    try await checkTarget(session)
    guard let remote = try await remoteItem(change.item.id, session) else {
      throw JoplinFault.message("No server copy was found. Your local edits are still saved.")
    }
    try Task.checkCancellation()
    guard !isSyncing, !connecting, credentials?.sessionID == session.sessionID,
          try requireSession().account == session.account,
          rejectedTokens[change.item.id] == change.token else { throw LibraryError.stale }
    let copyID = try library.recoverRejectedEdit(change,server:remote,syncCopy:syncCopy)
    rejectedTokens.removeValue(forKey:change.item.id)
    pausedItems.removeValue(forKey:change.item.id)
    if pausedItems.isEmpty { lastError = nil; status = "Review the saved local draft" }
    if copyID != nil { try await sync() }
    return copyID
  }

  private func runSync(_ session: JoplinCredentials) async throws {
    if let library = store as? LibraryStore { try LibraryStore.requireSpace(at:library.directory) }
    rejectedTokens = [:]
    pausedItems = [:]
    waitingForWifi = false
    try await checkTarget(session)
    try await refreshPermissions(session)
    try await pull(session)
    try store.repairNotebookLoops()
    let queue = store.pendingSyncItems()
    // Failures discovered during PUT have the same dependency rules as a
    // malformed name. Do not lose a tag or send a note without its new file.
    var blocked = [String:String]()
    var notices = [String:String]()
    for id in unreadableItems(session) {
      notices[id] = "The server copy could not be read. Retry sync. Other items keep syncing."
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
    // Suppress retries for the chosen revision and its unsent dependents.
    // Keep them visible, without failing unrelated sync passes.
    for change in queue where change.retriesPaused == true {
      pause(change.item.id, "Retries paused on this device. Resume or edit the note to try again.")
    }
    notices.merge(blocked) { _, held in held }
    let held = Set(blocked.keys)
    blocked.removeAll()
    for change in queue where !held.contains(change.item.id) && !change.deleted && change.item.title.contains(where: { $0.isNewline }) {
      pause(change.item.id, "Rename items containing a line break and retry sync.")
    }
    // One file or note the server cannot take must not hold back the others. A
    // run of failures means the connection or the server itself is unavailable.
    var failure: Error?
    var failures = 0
    func isolate(_ change: LibrarySyncChange, _ error: Error, _ reason: String) throws {
      failures += 1
      failure = error
      guard failures < 3 else { throw error }
      pause(change.item.id, reason)
    }
    for (index,change) in queue.enumerated() {
      report("Sending changes",remaining:queue.count-index)
      try Task.checkCancellation()
      // Input can change while an earlier upload is awaiting a response.
      guard store.isCurrent(change) else { continue }
      if held.contains(change.item.id) || blocked[change.item.id] != nil { continue }
      do {
        try await push(change, session)
        failures = 0
        if !store.isCurrent(change) { sentCount += 1 }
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
      } catch let error as URLError where [.timedOut,.networkConnectionLost].contains(error.code) {
        try Task.checkCancellation()
        try isolate(change, error, "The connection was interrupted. Retry sync.")
      } catch JoplinFault.http(500, let code) {
        try isolate(change, JoplinFault.http(500,code), "The server could not process this item. Check the Joplin Server log.")
      }
    }
    // Keep the original error so the usual retry delay applies.
    if let failure, !blocked.isEmpty { throw failure }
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
  private func fetchChange(_ id: String, deleted: Bool, _ session: JoplinCredentials, absentFromScan: Bool = false) async throws
    -> Fetched
  {
    // A restore may be on a later delta page. Check the current version
    // before removing a local copy, even on an explicit deletion event.
    if deleted && !store.hasAcknowledgedItem(id) { return .change(.remove(id)) }
    do {
      // A 404 alone on a listed update is insufficient evidence of deletion.
      guard let item = try await remoteItem(id, session) else {
        return (deleted || absentFromScan) ? .change(.remove(id)) : .unreadable
      }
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

  // An empty target can return an empty cursor. Once changes exist, a
  // malformed checkpoint must never erase an earlier one or start uploads.
  private static func deltaCursor(_ raw: Any?) throws -> String? {
    if raw == nil || raw is NSNull { return nil }
    if let text = raw as? String {
      if text.isEmpty { return nil }
      if !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty { return text }
    }
    if let number = raw as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
       let n = UInt64(number.stringValue) { return String(n) }
    throw JoplinFault.message("Invalid sync cursor. Your previous checkpoint is safe.")
  }

  private func pull(_ session: JoplinCredentials) async throws {
    var cursor = store.syncCursor(for: session.account)
    let library = store as? LibraryStore
    var held = [String:JoplinDeltaMutation]()
    var unreadable = unreadableItems(session)
    if cursor != nil {
      for id in unreadable.shuffled().prefix(50) {
        switch try await fetchChange(id, deleted: false, session) {
        case .unreadable: continue
        case .change(.upsert(let item)):
          if item.libraryDeleted > 0, library?.data.items[item.id]?.libraryDeleted == 0 {
            held[item.id] = .upsert(item)
            continue
          }
          try store.applyRemote(item)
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
    let checkpoint = cursor == nil ? nil : library?.data.settings.rescanRemaining
    var candidates = checkpoint ?? (cursor == nil ? store.acknowledgedSyncItemIDs() : [])
    var reconciling = checkpoint != nil || !candidates.isEmpty
    repeat {
      let result: JoplinServer.Object
      do {
        result = try await client.object(
          "GET", JoplinServer.itemPath("") + "/delta", session,
          query: cursor.map { [URLQueryItem(name: "cursor", value: $0)] } ?? [])
      } catch JoplinFault.http(_, "resyncRequired") where !reset && cursor != nil {
        reset = true
        held.removeAll()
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
      let more: Bool
      if let value = result["has_more"] {
        guard let flag = value as? NSNumber, flag == 0 || flag == 1 else {
          throw JoplinFault.message("Invalid Joplin pagination flag. Retry sync.")
        }
        more = flag.boolValue
      } else { more = false }
      let next = try Self.deltaCursor(result["cursor"])
      if next == nil && (reconciling || cursor != nil || !events.isEmpty || more) {
        throw JoplinFault.message("The server omitted the sync cursor. Retry sync.")
      }
      if let next, !seen.insert(next).inserted && (more || !events.isEmpty || next != cursor) {
        throw JoplinFault.message("The server's sync cursor did not advance.")
      }
      var changes = [(String, Bool)]()
      for event in events {
        guard let name = event["item_name"] as? String, !name.isEmpty else {
          throw JoplinFault.message("Incomplete Joplin change. Retry sync.")
        }
        guard name.hasSuffix(".md") else { continue }
        let id = String(name.dropLast(3))
        guard JoplinWire.validID(id) else { continue }
        let kind = event["type"] as? String ?? (event["type"] as? NSNumber).flatMap {
          CFGetTypeID($0) == CFBooleanGetTypeID() ? nil : $0.stringValue
        }
        guard let kind, ["1","2","3"].contains(kind) else {
          throw JoplinFault.message("Unrecognized Joplin change. Retry sync.")
        }
        changes.append((id, kind == "3"))
      }
      // Reads return the current version. Do not apply an obsolete deletion
      // before a newer edit to the same ID on this page.
      var latestIDs = Set<String>()
      let work = Array(changes.reversed().filter { latestIDs.insert($0.0).inserted }.reversed())
      var mutations = [JoplinDeltaMutation]()
      let width = ProcessInfo.processInfo.isLowPowerModeEnabled ? 2 : 6
      for start in stride(from: 0, to: work.count, by: width) {
        report("Checking changes", remaining:work.count-start,more:more)
        try Task.checkCancellation()
        let fetched = try await withThrowingTaskGroup(of: (Int, Fetched).self) {
          group in
          for index in start..<min(start + width, work.count) {
            let (id, deleted) = work[index]
            group.addTask { (index, try await self.fetchChange(id, deleted: deleted, session)) }
          }
          var chunk = [(Int, Fetched)]()
          for try await entry in group { chunk.append(entry) }
          return chunk.sorted { $0.0 < $1.0 }
        }
        for (index, result) in fetched {
          let id = work[index].0
          readCount += 1
          held.removeValue(forKey:id)
          unreadable.remove(id)
          switch result {
          case .change(let mutation): mutations.append(mutation)
          case .unreadable: unreadable.insert(id)
          case .ignored: break
          }
        }
      }
      for (id, _) in work { candidates.remove(id) }
      let final = !more
      if reconciling && final {
        // Old cursors can outlive removal events. Confirm each unmatched
        // acknowledged item against the server before reconciling its deletion.
        for (index,id) in candidates.enumerated() where JoplinWire.validID(id) {
          report("Comparing server copies", remaining:candidates.count-index)
          readCount += 1
          unreadable.remove(id)
          switch try await fetchChange(id, deleted: false, session, absentFromScan: true) {
          case .change(let mutation): mutations.append(mutation)
          case .unreadable: unreadable.insert(id)
          case .ignored: break
          }
        }
      }
      try Task.checkCancellation()
      // Record these before the cursor moves. A crash can only repeat a fetch.
      try saveUnreadable(unreadable, session)
      if let library {
        // Retain destructive changes until the last page. Never checkpoint past
        // a held deletion. A crash repeats that page rather than losing it.
        var safe = [JoplinDeltaMutation]()
        for change in mutations {
          switch change {
          case .remove(let id) where library.data.items[id] != nil:
            held[id] = change
          case .upsert(let item) where item.libraryDeleted > 0 && library.data.items[item.id]?.libraryDeleted == 0:
            held[item.id] = change
          default: safe.append(change)
          }
        }
        if final {
          if let review = Self.review(held,in:library,account:session.account,rescanning:reconciling) {
            guard review == approvedRemoval else {
              deletionReview = review
              throw JoplinFault.message("Sync paused before removing \(review.count) items. Review the server changes in Sync and recovery.")
            }
            try library.makeRecoverySnapshot()
          }
          safe += held.keys.sorted().compactMap { held[$0] }
        }
        if final || held.isEmpty {
          try library.applySyncPage(safe,cursor:next,account:session.account,
            remaining:reconciling && !final ? candidates : nil)
          if final {
            deletionReview = nil
            if !unreadable.isDisjoint(with:held.keys) {
              unreadable.subtract(held.keys)
              try saveUnreadable(unreadable,session)
            }
          }
        } else if !safe.isEmpty {
          try library.applySyncPage(safe,cursor:store.syncCursor(for:session.account),
            account:session.account,remaining:library.data.settings.rescanRemaining)
        }
      } else {
        try store.applySyncPage(mutations,cursor:reconciling && !final ? nil : next,account:session.account)
      }
      if let next { cursor = next }
      if final { return }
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
    if let library = store as? LibraryStore, try await !library.verifyCachedBlob(id:item.id) {
      throw JoplinFault.item("Attachment integrity check failed. Restore the original and retry.")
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
    var change = change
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
      change = try store.reconcileAttempt(remote, for:change)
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
      if !remote.hasDigest(change.baseDigest) {
        try store.applyConcurrentRemote(remote)
        return
      }
    } else if change.baseUpdatedAt != 0 {
      guard change.deleted else {
        throw JoplinFault.item("The server copy was unavailable. Your edit is saved. Retry sync.")
      }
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
              throw JoplinFault.item("The attachment is temporarily unavailable. Retry sync.")
            }
            return
          }
        }
        guard store.isCurrent(change) else { return }
        try store.markUploadAttempt(change)
        try await client.writeItem(
          "PUT", path: stem + "/content", session: session,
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
        throw JoplinFault.item("The server copy changed and could not be read. Retry sync.")
      }
      return
    } catch JoplinFault.uploadRejected(let code, let reason) {
      if code == 403, try await client.sessionDenied(session) {
        throw JoplinFault.http(401,"")
      }
      // The server can refuse one item and accept others, so keep going.
      if item.type == 1 && !change.deleted && store.isCurrent(change) {
        rejectedTokens[item.id] = change.token
      }
      let time = Date.now.formatted(date:.abbreviated,time:.standard)
      throw JoplinFault.item("HTTP \(code) · \(time)\n\(reason) Your local changes are saved.")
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
  // Audit only files that have been cached before, preserving intentional
  // offloads. Downloads still go through the usual share and staging guards.
  func checkCachedAttachments(limit:Int? = nil) async throws -> (checked:Int, repaired:Int, failed:Int) {
    guard let library = store as? LibraryStore else { throw LibraryError.unavailable }
    var checked = 0, repaired = 0, failed = 0
    let resources = library.data.items.values.filter { $0.type == 4 && $0.libraryDeleted == 0 }.shuffled()
    for item in resources {
      try Task.checkCancellation()
      if let limit, checked >= limit { break }
      guard let url = library.blobPath(item), FileManager.default.fileExists(atPath:url.path),
        library.canFetchResource(id:item.id) else { continue }
      checked += 1
      do {
        if try await !library.verifyCachedBlob(id:item.id) {
          _ = try await fetchAttachment(id:item.id)
          repaired += 1
        }
      } catch is CancellationError { throw CancellationError() }
      catch { failed += 1 }
    }
    return (checked,repaired,failed)
  }

  func fetchAttachment(id: String) async throws -> URL {
    guard JoplinWire.validID(id), store.canFetchResource(id: id) else {
      throw JoplinFault.message("This attachment is unavailable.")
    }
    if let cached = store.syncResourceURL(id: id) {
      if let library = store as? LibraryStore {
        let valid = try await library.verifyCachedBlob(id:id)
        guard library.canFetchResource(id:id), library.syncResourceURL(id:id) == cached else {
          throw LibraryError.unavailable
        }
        if valid { return cached }
        guard !library.data.pending.values.contains(where:{ $0.item.id == id }),
          library.data.settings.stagedFiles?[id] == nil else {
          throw JoplinFault.item("An unsent attachment failed its integrity check. Keep the original and restore it before syncing.")
        }
      } else { return cached }
    }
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
      if let library = self.store as? LibraryStore {
        let size = Int64(resource.fields["size"] ?? "0") ?? 0
        guard size >= 0, size <= Int64.max / 4 else { throw LibraryError.invalidID }
        try LibraryStore.requireSpace(at:library.directory,bytes:size * (resource.fields["encryption_blob_encrypted"] == "1" ? 4 : 2))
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
        try self.store.storeDownloadedResource(resource, source: clear)
      } else {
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
