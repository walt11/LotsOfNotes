// Standalone integration checks. Compile with -D JOPLIN_PROTOCOL_CHECKS and the
// Sync sources. URLProtocol intercepts every request; no real server is used.
#if JOPLIN_PROTOCOL_CHECKS
  import Foundation

  private func require(_ value: @autoclosure () -> Bool, _ error: String) throws {
    if !value() { throw JoplinFault.message("Fixture failed: " + error) }
  }
  private let noteID = String(repeating: "a", count: 32)
  private let folderID = String(repeating: "b", count: 32)
  private let resourceID = String(repeating: "c", count: 32)
  private let otherID = String(repeating: "d", count: 32)
  private let token = "fixture-only"
  // Complete between consecutive state reads, as a network callback can.
  private final class FinishingTransfer: JoplinTransferProgress {
    private var reads = 0
    var state: URLSessionTask.State {
      reads += 1
      return reads == 1 ? .running : .completed
    }
    var countOfBytesSent: Int64 { 11 }
    var countOfBytesReceived: Int64 { 23 }
  }
  private final class ProtocolFixture: URLProtocol {
    static var content: [String: Data] = [:], requests: [(String, String)] = []
    static var encrypted = false, permission = 1, invited = false, revoked = false,
      accepted = false, expired = false
    private static let lock = NSRecursiveLock()
    static var bulkIDs = [String](), race: [String: Data] = [:], guardedWrites = 0
    static var noValidator = false, weakValidator = false, dateOnly = false
    static var deltaPages = [[String:Any]]()
    static var deltaStatus = [Int]()
    static var lastDeltaQuery: String?
    static var nextDelta = [String](), incomingWrite = 0
    static var afterNextRead: [String: Data] = [:], dropNextWrite = Set<String>(), loseReply = Set<String>()
    static var failNextConfig = false
    static var loseNextRevocation = false
    static var offlineBinary = false
    static var invalidNote = ""
    static var denyAccount = false, denyTarget = false, denyLogin = false
    static var expireOnWrite = ""
    static var loginCount = 0
    static var loginUser = "user1"
    static var invalidResponse: [String:Any] = ["error":"private payload"]
    static var lastBinaryShare: String?
    static var failNextItem = Set<String>(), rejected = Set<String>()
    static var requestFlags = [(method:String,cellular:Bool,expensive:Bool)]()
    static var publicToken: String?, roleChanged = false, stoppedSharing = false
    static var cryptoInfo: [String: Any]?, encryptedNoteID: String?
    static var lastInvitation: [String: Any] = [:]
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}
    override func startLoading() {
      Self.lock.lock()
      defer { Self.lock.unlock() }
      let r = request
      let url = r.url!
      let method = r.httpMethod!
      let route = url.path
      Self.requests.append((method, route))
      func send(_ code: Int, _ payload: Data, _ headers: [String: String] = [:]) {
        let response = HTTPURLResponse(
          url: url, statusCode: code, httpVersion: "HTTP/1.1", headerFields: headers)!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: payload)
        client?.urlProtocolDidFinishLoading(self)
      }
      func json(_ code: Int, _ object: Any) {
        send(code, try! JSONSerialization.data(withJSONObject: object))
      }
      guard url.host == "sync.example.test", route.hasPrefix("/base/api/") else {
        json(500, [:])
        return
      }
      let api = String(route.dropFirst("/base/api/".count))
      if api == "sessions" {
        Self.denyAccount = Self.denyAccount && Self.expireOnWrite.isEmpty
        Self.expireOnWrite = ""
        Self.loginCount += 1
        if Self.denyLogin { json(403,["error":"Invalid email or password"]); return }
        json(200, ["id": token, "user_id": Self.loginUser])
        return
      }
      if r.value(forHTTPHeaderField:"X-API-AUTH") == "expired-403" || Self.denyAccount ||
        (Self.denyTarget && api.contains("info.json")) {
        json(403,["error":"Forbidden"]); return
      }
      guard r.value(forHTTPHeaderField: "X-API-AUTH") == token else {
        json(401, [:])
        return
      }
      if api == "users/user1" {
        json(200, ["id": "user1", "can_use_share_permissions": Self.permission])
        return
      }
      if api == "shares" && method == "GET" {
        var owned =
          [["type": 3, "folder_id": folderID, "id": "share-A", "user": ["id": "user1"]]]
          as [[String: Any]]
        if Self.stoppedSharing { owned = [] }
        if let id = Self.publicToken { owned.append(["id": id, "type": 1, "note_id": noteID]) }
        json(200, ["items": owned])
        return
      }
      if api == "shares" && method == "POST" {
        let payload =
          (try? JSONSerialization.jsonObject(with: readBody(r)) as? [String: Any]) ?? [:]
        guard payload["note_id"] as? String == noteID else {
          json(400, [:])
          return
        }
        Self.publicToken = "open-share"
        json(200, ["id": "open-share"])
        return
      }
      if api == "shares/open-share" && method == "DELETE" {
        Self.publicToken = nil
        json(200, [:])
        return
      }
      if api == "shares/share-A" && method == "DELETE" {
        Self.stoppedSharing = true
        if Self.loseNextRevocation {
          Self.loseNextRevocation = false
          json(503, [:])
          return
        }
        json(200, [:])
        return
      }
      if api == "share_users/member" && method == "PATCH" {
        let payload =
          (try? JSONSerialization.jsonObject(with: readBody(r)) as? [String: Any]) ?? [:]
        Self.roleChanged = payload["can_write"] as? Int == 1
        json(200, [:])
        return
      }
      if api == "share_users" && method == "GET" {
        let entry: [String: Any] = [
          "id": "inv-1", "master_key": "null", "status": Self.accepted ? 1 : 0, "can_read": 1,
          "can_write": Self.incomingWrite,
          "share": ["id": "incoming", "user": ["id": "user2", "email": "sender@example.test"]],
        ]
        json(200, ["items": [entry]])
        return
      }
      if api == "share_users/inv-1" && method == "PATCH" {
        Self.accepted = true
        json(200, [:])
        return
      }
      if api == "shares/share-A/users" && method == "POST" {
        Self.invited = true
        Self.lastInvitation =
          (try? JSONSerialization.jsonObject(with: readBody(r)) as? [String: Any]) ?? [:]
        json(200, ["id": "member"])
        return
      }
      if api == "shares/share-A/users" && method == "GET" {
        json(
          200,
          [
            "items": Self.revoked
              ? []
              : [
                [
                  "id": "member", "status": 0, "can_write": 0,
                  "user": ["email": "guest@example.test"],
                ]
              ]
          ])
        return
      }
      if api == "share_users/member" && method == "DELETE" {
        Self.revoked = true
        json(200, [:])
        return
      }
      if api == "items/root:/info.json:/content" {
        if Self.failNextConfig {
          Self.failNextConfig = false
          json(503, [:])
          return
        }
        json(
          200,
          Self.cryptoInfo ?? [
            "version": 3, "e2ee": ["value": Self.encrypted], "appMinVersion": "3.7.0",
          ])
        return
      }
      if api == "items/root:/:/delta" {
        let cursor = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first?
          .value
        Self.lastDeltaQuery = url.query
        if !Self.deltaStatus.isEmpty {
          let code = Self.deltaStatus.removeFirst()
          if code == -1 { client?.urlProtocol(self, didFailWithError:URLError(.networkConnectionLost)) }
          else if code == -2 { send(504,Data(),["Retry-After":"120"]) }
          else { json(code,[:]) }
          return
        }
        if !Self.deltaPages.isEmpty { json(200,Self.deltaPages.removeFirst()); return }
        if !Self.nextDelta.isEmpty {
          json(200, ["items": [], "cursor": Self.nextDelta.removeFirst(), "has_more": true])
          return
        }
        if Self.expired && cursor != nil {
          Self.expired = false
          json(400, ["code": "resyncRequired"])
          return
        }
        if cursor == nil {
          json(
            200,
            [
              "items": [
                ["item_name": folderID + ".md", "type": 1],
                ["item_name": ".resource/" + resourceID, "type": 1],
              ], "cursor": "first", "has_more": true,
            ])
          return
        }
        if cursor == "first" {
          var events: [[String: Any]] = [
            ["item_name": resourceID + ".md", "type": 1],
            ["item_name": (Self.encryptedNoteID ?? noteID) + ".md", "type": 2],
            ["item_name": otherID + ".md", "type": 3],
          ]
          if let id = Self.bulkIDs.first { events.append(["item_name": id + ".md", "type": 3]) }
          events += Self.bulkIDs.map { ["item_name": $0 + ".md", "type": 1] }
          json(200, ["items": events, "cursor": "end", "has_more": false])
          return
        }
        json(200, ["items": [], "cursor": "end", "has_more": false])
        return
      }
      guard api.hasPrefix("items/root:/"), api.contains(":") else {
        json(404, [:])
        return
      }
      let name = String(api.dropFirst("items/root:/".count).split(separator: ":")[0])
      if name.hasPrefix(".resource/") {
        if method == "PUT" {
          Self.lastBinaryShare = URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems?.first { $0.name == "share_id" }?.value
        }
        Self.requestFlags.append((method, r.allowsCellularAccess, r.allowsExpensiveNetworkAccess))
        if Self.offlineBinary && method == "PUT" {
          client?.urlProtocol(self, didFailWithError: URLError(.dataNotAllowed))
          return
        }
      }
      func tag(_ data: Data) -> String { "\"" + data.base64EncodedString() + "\"" }
      if method == "GET", let raw = Self.content[name] {
        let etag = (Self.weakValidator ? "W/" : "") + tag(raw)
        if let next = Self.afterNextRead.removeValue(forKey: name) { Self.content[name] = next }
        let headers = Self.dateOnly ? ["Last-Modified": "Thu, 01 Jan 2026 00:00:01 GMT"] : ["ETag": etag]
        send(200, raw, Self.noValidator ? [:] : headers)
        return
      }
      if method == "DELETE" {
        Self.content.removeValue(forKey: name)
        json(200, [:])
        return
      }
      if method == "PUT" {
        // Joplin Server accepts a share_id query only on resource binaries.
        if !name.hasPrefix(".resource/"),
          URLComponents(url:url,resolvingAgainstBaseURL:false)?.queryItems?.contains(where: { $0.name == "share_id" }) == true {
          json(422, ["error":"Only resource blobs can be associated with a share via share_id: " + name])
          return
        }
        if !Self.expireOnWrite.isEmpty && Self.expireOnWrite == name {
          Self.denyAccount = true
          json(403,["error":"Forbidden"])
          return
        }
        if Self.failNextItem.remove(name) != nil { json(503, [:]); return }
        if Self.invalidNote == name { json(422, Self.invalidResponse); return }
        if Self.rejected.contains(name) { json(403, [:]); return }
        if let incoming = Self.race.removeValue(forKey: name) { Self.content[name] = incoming }
        if let previous = r.value(forHTTPHeaderField: "If-Match") {
          Self.guardedWrites += 1
          guard let raw = Self.content[name], tag(raw) == previous else {
            json(412, [:])
            return
          }
        }
        if r.value(forHTTPHeaderField: "If-None-Match") == "*", Self.content[name] != nil {
          json(412, [:])
          return
        }
        let upload = readBody(r)
        if Self.dropNextWrite.remove(name) == nil { Self.content[name] = upload }
        if Self.loseReply.remove(name) != nil { json(504, [:]); return }
        json(200, [:])
        return
      }
      json(404, [:])
    }
    private func readBody(_ request: URLRequest) -> Data {
      if let d = request.httpBody { return d }
      guard let stream = request.httpBodyStream else { return Data() }
      stream.open()
      defer { stream.close() }
      var data = Data()
      var buffer = [UInt8](repeating: 0, count: 8192)
      while true {
        let n = stream.read(&buffer, maxLength: buffer.count)
        if n <= 0 { break }
        data.append(contentsOf: buffer.prefix(n))
      }
      return data
    }
  }

  @MainActor private final class FixtureStore: JoplinSyncStore {
    var cursor = [String: String](), items = [String: JoplinSyncItem](),
      outbox = [LibrarySyncChange](), removed = [String](), conflicts = [String](),
      permissions = [String: Bool]()
    func acknowledgedSyncItemIDs() -> Set<String> { Set(items.keys) }
    var afterQueueRead: (() -> Void)?
    func pendingSyncItems() -> [LibrarySyncChange] {
      let snapshot = outbox
      let callback = afterQueueRead
      afterQueueRead = nil
      callback?()
      return snapshot
    }
    func acknowledgeSync(token: String) throws { outbox.removeAll { $0.token == token } }
    func applyRemote(_ item: JoplinSyncItem) throws {
      if let local = outbox.first(where: { $0.item.id == item.id }),
        local.baseUpdatedAt != Int64(item.fields["updated_time"] ?? "")
      {
        conflicts.append(local.item.body)
        outbox.removeAll { $0.token == local.token }
      }
      items[item.id] = item
    }
    func applyRemoteDeletion(id: String, type: Int) throws {
      removed.append(id)
      items.removeValue(forKey: id)
    }
    func syncCursor(for account: String) -> String? { cursor[account] }
    func setSyncCursor(_ next: String?, for account: String) throws { cursor[account] = next }
    var resources = [String: URL]()
    func syncResourceURL(id: String) -> URL? { resources[id] }
    func storeDownloadedResource(_ remote: JoplinSyncItem, source: URL) throws {
      let cache = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      try FileManager.default.copyItem(at: source, to: cache)
      resources[remote.id] = cache
    }
    func canFetchResource(id: String) -> Bool { id == resourceID }
    func eraseLibrary() throws { cursor = [:]; items = [:]; outbox = [] }
    func applySharedNotebook(id: String, shareID: String) throws {}
    func shareTransitionItems(notebookID: String) throws -> [JoplinSyncItem] { [] }
    func applySharePermissions(_ writable: [String: Bool], owned: Set<String>) throws {
      permissions = writable
    }
  }

  @main private struct JoplinProtocolChecks {
    @MainActor static func main() async throws {
      do {
        let meter = JoplinTransferMeter()
        weak var previous: FinishingTransfer?
        do {
          let task = FinishingTransfer()
          previous = task
          meter.add(task)
          try require(meter.bytes == 34, "lost bytes while a transfer finished")
        }
        meter.add(FinishingTransfer())
        try require(previous == nil, "old preview retained without a timer")
        try require(meter.bytes == 68 && meter.bytes == 68, "incorrect completed transfer totals")
        print("PASS: transfer completion during measurement and preview cleanup")
      }
      do {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:url) }
        let store = try LibraryStore(directory:url)
        let book = try store.createNotebook(title:"Disposable")
        for index in 0..<8 { _ = try store.createNote(notebookID:book.id,title:String(index)) }
        for change in store.pendingSyncItems() { try store.acknowledgeSync(token:change.token) }
        let deleting = [book.id:JoplinDeltaMutation.remove(book.id)]
        let review = JoplinSync.review(deleting,in:store,account:"test",rescanning:true)
        precondition(review?.possibleReset == true && review?.count == 9)
        let note = store.notes.first!
        try store.saveNote(id:note.id,title:"Updated",body:"local",expectedUpdatedAt:note.updatedAt)
        let changed = JoplinSync.review(deleting,in:store,account:"test",rescanning:true)
        precondition(changed != review)
        precondition(JoplinSync.review([note.id:.remove(note.id)],in:store,account:"test",rescanning:false) == nil)
        print("PASS: mass removal includes descendants and approval expires on edit")
      }
      let initial = ["A", "B", "C"]
      for (next, expected) in [(["X","A","B","C"], "Added"), (["A","B","B","C"], "Added"),
                               (["C","A","B"], "Moved"), (["A","C"], "Removed")] {
        let result = ConflictComparison(current: initial, local: next)
        try require(result.changes.count == 1 && result.changes[0].label == expected,
                    "an isolated paragraph change was not classified correctly")
      }
      let duplicates = Array(repeating: "same", count: 1000)
      try require(ConflictComparison(current:duplicates,local:duplicates + ["same"]).changes.count == 1,
                  "large duplicate sequence")
      try require(NotebookAccess([:]) == .unknown && NotebookAccess(["can_write":NSNull()]) == .unknown
                  && NotebookAccess(["can_write":1,"can_read":0]) == .unavailable
                  && NotebookAccess(["can_write":1]) == .edit && NotebookAccess(["can_write":0]) == .view,
                  "a missing permission must never be shown as view-only")
      print("PASS: ordered conflict comparison and reported notebook roles.")
      let date = "2026-01-02T03:04:05.120Z"
      let remote = Data(
        "Field note\n\nFirst line\n\nkey: part of the body\n\nid: \(noteID)\nparent_id: \(folderID)\nupdated_time: \(date)\nuser_data: literal\\\\nline\\nnext\nmarkup_language: 1\ntype_: 1"
          .utf8)
      let stock = try JoplinWire.parse(remote, expectedID: noteID)
      try require(
        stock.body.hasSuffix("key: part of the body")
          && stock.fields["user_data"] == "literal\\nline\nnext", "stock body and escaped metadata")
      let roundTrip = try JoplinWire.parse(JoplinWire.encode(stock), expectedID: noteID)
      try require(roundTrip == stock, "preserved native item on encode")
      ProtocolFixture.content[noteID + ".md"] = remote
      ProtocolFixture.content[folderID + ".md"] = try JoplinWire.encode(
        .init(id: folderID, type: 2, title: "Shared", body: "", fields: ["updated_time": "1000"]))
      ProtocolFixture.content[resourceID + ".md"] = try JoplinWire.encode(
        .init(
          id: resourceID, type: 4, title: "Map.pdf", body: "",
          fields: ["mime": "application/pdf", "updated_time": "1000"]))
      ProtocolFixture.content[".resource/" + resourceID] = Data("fixture bytes".utf8)
      ProtocolFixture.bulkIDs = (0..<40).map { String(format: "%032x", $0 + 100) }
      for id in ProtocolFixture.bulkIDs {
        var sample = stock
        sample.id = id
        ProtocolFixture.content[id + ".md"] = try JoplinWire.encode(sample)
      }
      let config = URLSessionConfiguration.ephemeral
      config.protocolClasses = [ProtocolFixture.self]
      let suiteName = "sync-tests." + UUID().uuidString
      let preferences = UserDefaults(suiteName:suiteName)!
      defer { preferences.removePersistentDomain(forName:suiteName) }
      preferences.set(true, forKey:"wifiOnlyAttachments")
      let server = JoplinServer(network: URLSession(configuration: config),settings:preferences)
      let store = FixtureStore()
      let sync = JoplinSync(
        store: store, client: server, readCredentials: { nil }, writeCredentials: { _ in }, deleteCredentials: {})
      try await sync.connect(
        serverURL: "https://sync.example.test/base/", email: "person@example.test",
        password: "synthetic")
      try require(
        store.items[noteID] == stock && store.removed.contains(otherID), "native paginated delta")
      try require(!store.removed.contains(ProtocolFixture.bulkIDs[0]), "obsolete deletion applied before newer update")
      try require(
        ProtocolFixture.bulkIDs.allSatisfy { store.items[$0] != nil }, "batched plain notes")
      try require(
        !ProtocolFixture.requests.contains(where: { $0.1.contains(".resource/") }),
        "metadata sync touched a blob")
      let cached = try await sync.fetchAttachment(id: resourceID)
      defer { try? FileManager.default.removeItem(at: cached) }
      let bytes = try Data(contentsOf: cached)
      try require(bytes == Data("fixture bytes".utf8), "on-demand file")
      _ = try await sync.fetchAttachment(id: resourceID)
      try require(
        ProtocolFixture.requests.filter { $0.1.contains(".resource/") }.count == 1,
        "cached resource refetched")
      // Simulate a stale tombstone with an already restored server copy.
      var restored = stock
      restored.id = otherID
      store.items[otherID] = restored
      ProtocolFixture.content[otherID + ".md"] = try JoplinWire.encode(restored)
      store.cursor = store.cursor.mapValues { $0 == "end" ? "first" : $0 }
      let priorRemovals = store.removed
      try await sync.sync()
      try require(store.items[otherID] == restored && store.removed == priorRemovals,
        "old tombstone removed a restored note")
      ProtocolFixture.content[otherID + ".md"] = nil
      // A read racing an update can return 404 even for an existing note.
      ProtocolFixture.content[noteID + ".md"] = nil
      store.cursor = store.cursor.mapValues { $0 == "end" ? "first" : $0 }
      try await sync.sync()
      try require(store.items[otherID] == nil, "confirmed deletion was ignored")
      try require(store.items[noteID] == stock && !store.removed.contains(noteID)
        && sync.pausedItems[noteID] != nil, "404 on upsert was treated as deletion")
      ProtocolFixture.content[noteID + ".md"] = remote
      try await sync.sync()
      try require(store.items[noteID] == stock && sync.pausedItems[noteID] == nil,
        "missed retry without a new delta")
      var change = stock
      change.body = "Visual Ω"
      change.fields["updated_time"] = "1890000000000"
      store.outbox = [
        .init(
          token: "local1", item: change, deleted: false,
          baseUpdatedAt: Int64(stock.fields["updated_time"]!)!, baseDigest: stock.syncDigest)
      ]
      ProtocolFixture.content[noteID + ".md"] = nil
      do { try await sync.sync() } catch {}
      try require(store.items[noteID] == stock && store.outbox.first?.token == "local1"
        && !store.removed.contains(noteID) && sync.pausedItems[noteID] != nil,
        "a transient upload read discarded the baseline or local edit")
      ProtocolFixture.content[noteID + ".md"] = remote
      try await sync.sync()
      let sent = try JoplinWire.parse(ProtocolFixture.content[noteID + ".md"]!, expectedID: noteID)
      try require(sent.body == "Visual Ω" && store.outbox.isEmpty, "normal upload acknowledged")
      var collision = change
      collision.body = "Keep local conflicting edit"
      store.outbox = [.init(token: "local2", item: collision, deleted: false, baseUpdatedAt: 1)]
      try await sync.sync()
      try require(store.conflicts == [collision.body], "conflict preserved")
      let lost = String(repeating: "9", count: 32)
      var old = stock
      old.id = lost
      store.items[lost] = old
      var late = change
      late.body = "Remote edit during PUT"
      late.fields["updated_time"] = "1890000000800"
      ProtocolFixture.race[noteID + ".md"] = try JoplinWire.encode(late)
      collision.fields["updated_time"] = "1890000000400"
      collision.body = "Local edit racing with server"
      store.outbox = [
        .init(token: "late", item: collision, deleted: false, baseUpdatedAt: 1_890_000_000_000, baseDigest: change.syncDigest)
      ]
      try await sync.sync()
      try require(
        ProtocolFixture.guardedWrites >= 2 && store.conflicts.last == collision.body
          && store.items[noteID]?.body == late.body, "racing remote write lost")
      let fallbackID = String(repeating: "8", count: 32)
      for weak in [false, true] {
        ProtocolFixture.noValidator = !weak
        ProtocolFixture.weakValidator = weak
        var original = stock
        original.id = fallbackID
        ProtocolFixture.content[fallbackID + ".md"] = try JoplinWire.encode(original)
        var update = original
        update.body = "Edit on an unversioned server"
        update.fields["updated_time"] = "1890000001000"
        store.outbox = [.init(token: "fallback", item: update, deleted: false,
          baseUpdatedAt: Int64(original.fields["updated_time"]!)!, baseDigest: original.syncDigest)]
        try await sync.sync()
        let readback = try JoplinWire.parse(ProtocolFixture.content[fallbackID + ".md"]!, expectedID: fallbackID)
        try require(store.outbox.isEmpty && readback.body == update.body, "unversioned edit failed")
        store.outbox = [.init(token: "remove", item: update, deleted: true, baseUpdatedAt: 1_890_000_001_000, baseDigest: update.syncDigest)]
        try await sync.sync()
        try require(store.outbox.isEmpty && ProtocolFixture.content[fallbackID + ".md"] == nil,
          "unversioned delete failed")
      }
      ProtocolFixture.noValidator = false
      ProtocolFixture.weakValidator = false
      print("PASS: edits and deletions with no validator or only a weak ETag.")
      ProtocolFixture.expired = true
      try await sync.sync()
      try require(
        !store.items.keys.contains(lost) && store.removed.contains(lost),
        "expired cursor lost an old deletion")
      try require(store.cursor.values.contains("end"), "expired cursor reset")
      try await sync.invite(notebookID: folderID, email: "guest@example.test", canWrite: false)
      try require(ProtocolFixture.lastInvitation["can_write"] as? Int == 0, "view-only invitation")
      let members = try await sync.members(notebookID: folderID)
      try require(members.count == 1 && !members[0].canWrite, "member access")
      try await sync.setMember(id: "member", notebookID: folderID, canWrite: true)
      try require(ProtocolFixture.roleChanged, "owner could not update member access")
      try await sync.removeMember(id: "member", notebookID: folderID)
      try await sync.respond(invitation: sync.invitations[0], accept: true)
      try require(
        ProtocolFixture.revoked && store.permissions["incoming"] == false, "invitation lifecycle")
      ProtocolFixture.incomingWrite = 2
      try await sync.refreshInvitations()
      try require(store.permissions["incoming"] == false, "an unrecognized permission granted editing")
      ProtocolFixture.incomingWrite = 0
      ProtocolFixture.permission = 0
      do {
        try await sync.invite(notebookID: folderID, email: "guest@example.test", canWrite: false)
        throw Failure.unexpected
      } catch JoplinFault.message {}
      let shareURL = try await sync.publish(noteID: noteID)
      try require(
        shareURL.absoluteString == "https://sync.example.test/base/shares/open-share",
        "public note URL")
      let sameURL = try await sync.publish(noteID: noteID)
      try require(sameURL == shareURL, "second publish created a duplicate link")
      try await sync.stopPublishing(noteID: noteID)
      try require(ProtocolFixture.publicToken == nil, "public link not revoked")
      var locked = late
      locked.fields["is_locked"] = "1"
      ProtocolFixture.content[noteID + ".md"] = try JoplinWire.encode(locked)
      do {
        _ = try await sync.publish(noteID: noteID)
        throw Failure.unexpected
      } catch JoplinFault.message {}
      try require(ProtocolFixture.publicToken == nil, "locked note allowed a public link")
      var sharedFile = store.items[resourceID]!
      sharedFile.fields["share_id"] = "share-A"
      sharedFile.fields["updated_time"] = "2000"
      store.resources.removeValue(forKey: resourceID)
      store.outbox = [
        .init(token: "share-resource", item: sharedFile, deleted: false, baseUpdatedAt: 1000)
      ]
      do {
        try await sync.sync()
        throw Failure.unexpected
      } catch JoplinFault.message {}
      try require(store.outbox.count == 1, "Unverified legacy file must remain queued")
      store.outbox = []
      let revised = try JoplinWire.parse(
        ProtocolFixture.content[resourceID + ".md"]!, expectedID: resourceID)
      try require(
        revised.fields["share_id"] == nil && store.resources[resourceID] == nil
          && ProtocolFixture.content[".resource/" + resourceID] == bytes,
        "legacy share reassignment overwrote an existing Joplin file")
      try await sync.stopSharing(notebookID: folderID)
      try require(ProtocolFixture.stoppedSharing, "notebook share not revoked")
      try await reliabilityChecks(server)
      try await deletionSafetyChecks(server)
      try await automaticSyncChecks(server)
      try await renewalChecks(server)
      ProtocolFixture.encrypted = true
      let writes = ProtocolFixture.requests.filter { $0.0 == "PUT" }.count
      do {
        try await sync.sync()
        throw Failure.unexpected
      } catch JoplinFault.message {}
      try require(
        ProtocolFixture.requests.filter { $0.0 == "PUT" }.count == writes,
        "encrypted profile allowed plaintext")
      try await personalEncryptionChecks(server)
      try await recoveryChecks(server)
      let encryption = URL(fileURLWithPath: CommandLine.arguments[1])
      try await isolationChecks(server, encryption: encryption)
      try await sessionChecks(server)
      try require(ProtocolFixture.requestFlags.contains { $0.method == "GET" } &&
        ProtocolFixture.requestFlags.contains { $0.method == "PUT" } &&
        ProtocolFixture.requestFlags.allSatisfy { !$0.cellular && !$0.expensive },
        "Wi-Fi preference must apply to downloads and uploads")
      print(
        "PASS: stock serialization, 40-note paged delta, on-demand files, local uploads, HTTP 412 conflict preservation, expired cursor reconciliation, immutable resource IDs, Wi-Fi policy, member roles, public link creation/revocation, and encryption write guard."
      )
    }
    @MainActor static func deletionSafetyChecks(_ server:JoplinServer) async throws {
      let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      defer {
        ProtocolFixture.deltaPages.removeAll()
        try? FileManager.default.removeItem(at:root)
      }
      let session = JoplinCredentials(base:URL(string:"https://sync.example.test/base")!,
        email:"qa",sessionID:token,userID:"user1")
      let library = try LibraryStore(directory:root)
      let book = try library.createNotebook(title:"Disposable")
      for index in 0..<8 { _ = try library.createNote(notebookID:book.id,title:String(index)) }
      for item in library.pendingSyncItems() { try library.acknowledgeSync(token:item.token) }
      try library.setSyncCursor(session.account,for:"mobile-account")
      try library.setSyncCursor("initial",for:session.account)
      let engine = JoplinSync(store:library,client:server,readCredentials:{session},
        writeCredentials:{ _ in },deleteCredentials:{})
      let events:[[String:Any]] = library.notes.prefix(6).map { ["item_name":$0.id+".md","type":3] }
      let pages:[[String:Any]] = [
        ["items":Array(events.prefix(3)),"cursor":"middle","has_more":true],
        ["items":Array(events.suffix(3)),"cursor":"done","has_more":false]
      ]
      ProtocolFixture.deltaPages = pages
      do { try await engine.sync(); throw Failure.unexpected }
      catch JoplinFault.message {}
      guard let review = engine.deletionReview else { throw Failure.unexpected }
      try require(review.count == 6 && library.notes.count == 8,"destructive pages committed before approval")
      ProtocolFixture.deltaPages = pages
      try await engine.approveDeletions(review)
      try require(engine.deletionReview == nil && library.notes.count == 2 && library.recoveryDate != nil,
        "approved removal did not preserve a snapshot")
      try require(library.syncCursor(for:session.account) == "done","reviewed removal did not commit cursor")
      print("PASS: two-page mass deletion held until confirmation, with database snapshot")
    }

    @MainActor static func recoveryChecks(_ server: JoplinServer) async throws {
      let base = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      defer { try? FileManager.default.removeItem(at:base) }
      let session = JoplinCredentials(
        base: URL(string: "https://sync.example.test/base")!, email: "qa", sessionID: token,
        userID: "user1")
      func engine(_ store: LibraryStore) throws -> JoplinSync {
        try store.setSyncCursor(session.account, for: "mobile-account")
        return JoplinSync(store:store,client:server,readCredentials:{session},writeCredentials:{_ in},deleteCredentials:{})
      }
      func setup(shared: Bool = false) throws -> (JoplinSyncItem,JoplinSyncItem) {
        ProtocolFixture.content.removeAll()
        ProtocolFixture.bulkIDs = []
        ProtocolFixture.requests = []
        ProtocolFixture.guardedWrites = 0
        ProtocolFixture.encryptedNoteID = nil
        ProtocolFixture.noValidator = false
        ProtocolFixture.weakValidator = false
        ProtocolFixture.stoppedSharing = !shared
        var fields = ["updated_time":"1000"]
        if shared { fields["share_id"] = "share-A"; fields["is_shared"] = "1" }
        let folder = JoplinSyncItem(id:folderID,type:2,title:"Folder",body:"",fields:fields)
        // The delta fixture always advertises this resource.
        ProtocolFixture.content[resourceID + ".md"] = try JoplinWire.encode(
          .init(id: resourceID, type: 4, title: "Map.pdf", body: "",
                fields: ["mime": "application/pdf", "updated_time": "1000"]))
        fields["parent_id"] = folderID
        fields["markup_language"] = "2"
        let note = JoplinSyncItem(id:noteID,type:1,title:"Note",body:"baseline",fields:fields)
        ProtocolFixture.content[folderID+".md"] = try JoplinWire.encode(folder)
        ProtocolFixture.content[noteID+".md"] = try JoplinWire.encode(note)
        return (folder,note)
      }
      for (mode,delta,includeDelta) in [("strong",0,true),("none",0,true),
                                        ("strong",0,false),("weak",0,false),
                                        ("strong",1,true),("same",0,true),("legacy",0,false)] {
        var (_,remote) = try setup()
        ProtocolFixture.noValidator = mode == "none"
        ProtocolFixture.weakValidator = mode == "weak"
        let directory = base.appendingPathComponent(UUID().uuidString)
        do {
          let store = try LibraryStore(directory:directory)
          try await engine(store).sync()
          try store.saveNote(id:noteID,title:remote.title,body:"first edit",expectedUpdatedAt:1000)
          try store.saveNote(id:noteID,title:remote.title,body:"local edit",
            expectedUpdatedAt:store.note(id:noteID)!.updatedAt)
          if mode == "legacy" {
            try store.transaction { state in
              for token in state.pending.keys { state.pending[token]?.baseDigest = nil }
            }
          }
          if includeDelta { try store.setSyncCursor("first",for:session.account) }
        }
        // Reopen the store with a queued edit to check the durable baseline.
        let store = try LibraryStore(directory:directory)
        if mode != "same" { remote.body = "other device" }
        remote.fields["updated_time"] = String(1000+delta)
        ProtocolFixture.content[noteID+".md"] = try JoplinWire.encode(remote)
        try await engine(store).sync()
        let received = try JoplinWire.parse(ProtocolFixture.content[noteID+".md"]!,expectedID:noteID)
        if mode == "same" {
          try require(received.body == "local edit" && store.syncIssues == 0,"replay created a conflict")
        } else {
          try require(received.body == "other device" && store.syncIssues == 1 &&
            store.notes.contains { $0.body == "local edit" && $0.isConflict } &&
            ProtocolFixture.guardedWrites == 0,"competing edit lost in " + mode)
        }
      }
      print("PASS: competing edits, replay and legacy baselines across SQLite restart and strong, weak and missing validators.")
      do {
        _ = try setup(shared:true)
        let folder = base.appendingPathComponent("unshare")
        let store = try LibraryStore(directory:folder)
        let sync = try engine(store)
        try await sync.sync()
        ProtocolFixture.failNextItem.insert(noteID+".md")
        do {
          try await sync.stopSharing(notebookID:folderID)
          throw Failure.unexpected
        } catch JoplinFault.http(503,_) {}
        let detached = try JoplinWire.parse(ProtocolFixture.content[folderID+".md"]!,expectedID:folderID)
        try require(detached.libraryShare.isEmpty && !ProtocolFixture.stoppedSharing &&
                    store.waitingCount == 1, "premature detachment")
        let reopened = try LibraryStore(directory:folder)
        ProtocolFixture.loseNextRevocation = true
        do {
          try await engine(reopened).stopSharing(notebookID:folderID)
          throw Failure.unexpected
        } catch JoplinFault.http(503,_) {}
        let restored = try LibraryStore(directory:folder)
        try await engine(restored).stopSharing(notebookID:folderID)
        let child = try JoplinWire.parse(ProtocolFixture.content[noteID+".md"]!,expectedID:noteID)
        try require(ProtocolFixture.stoppedSharing && child.libraryShare.isEmpty &&
                    restored.waitingCount == 0 && ProtocolFixture.requests.filter {
                      $0.0 == "DELETE" && $0.1.hasSuffix("/shares/share-A")
                    }.count == 1, "detachment failed to resume")
      }
      print("PASS: interrupted unshare resumed after a root-only write, lost final response and app restart.")
      do {
        let (_,original) = try setup()
        let store = try LibraryStore(directory:base.appendingPathComponent("assets"))
        let sync = try engine(store)
        try await sync.sync()
        let input = base.appendingPathComponent("sample.txt")
        let bytes = Data("attachment data".utf8)
        try bytes.write(to:input)
        let file = try store.attachFile(input,to:noteID)
        try store.saveNote(id:noteID,title:original.title,body:"<a href=\":/\(file.id)\">File</a>",
                           expectedUpdatedAt:1000, markupLanguage:2)
        let independent = try store.createNote(notebookID:folderID,title:"independent")
        let path = try requireURL(store.syncResourceURL(id:file.id))
        try FileManager.default.removeItem(at:path)
        do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
        try require(ProtocolFixture.content[independent.id+".md"] != nil &&
          sync.pausedItems[file.id] != nil && sync.pausedItems[noteID] != nil &&
          store.waitingCount == 2, "missing resource blocked an independent upload")
        try bytes.write(to:path)
        ProtocolFixture.offlineBinary = true
        do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
        try require(sync.waitingForWifi && sync.lastError != nil && sync.pausedItems[file.id] == "Waiting for Wi-Fi" && store.waitingCount == 2 &&
                    ProtocolFixture.content[".resource/" + file.id] == nil,
                    "Wi-Fi loss failed to pause an upload with its referring note")
        ProtocolFixture.offlineBinary = false
        ProtocolFixture.requests = []
        ProtocolFixture.failNextItem.insert(file.id+".md")
        do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.http(503,_) {}
        try require(!sync.waitingForWifi && sync.lastError != nil, "unrelated failure inherited Wi-Fi state")
        let filename = ".resource/" + file.id
        try require(ProtocolFixture.content[filename] == bytes && store.waitingCount == 2,
                    "binary stage lost progress")
        ProtocolFixture.content[filename] = Data("mismatch".utf8)
        do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
        try require(ProtocolFixture.content[filename] == Data("mismatch".utf8) &&
          ProtocolFixture.content[file.id + ".md"] == nil, "mismatched binary was overwritten")
        ProtocolFixture.content[filename] = bytes
        let peer = try JoplinWire.encode(.init(
          id: file.id, type: 4, title: "Other device", body: "",
          fields: ["updated_time": "3000", "blob_updated_time": "3000"]))
        ProtocolFixture.race[file.id + ".md"] = peer
        do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
        try require(store.waitingCount == 2 && ProtocolFixture.content[file.id + ".md"] == peer &&
                    ProtocolFixture.content[filename] == bytes, "metadata 412 overwrote a competing item")
        // Even an echo of our own metadata does not prove the file arrived.
        let pending = store.pendingSyncItems().first { $0.item.id == file.id }!.item
        try store.applyRemote(pending)
        try require(store.waitingCount == 2, "resource acknowledged before binary verification")
        ProtocolFixture.content.removeValue(forKey: file.id + ".md")
        try await sync.sync()
        try require(store.waitingCount == 0 && ProtocolFixture.requests.filter {
          $0.0 == "PUT" && $0.1.contains(filename)
        }.count == 1,"successful binary upload was repeated")
        ProtocolFixture.stoppedSharing = false
        try await sync.invite(notebookID:folderID,email:"guest@example.test",canWrite:true)
        let uploaded = try store.shareTransitionItems(notebookID:folderID)
        let clone = uploaded.first { $0.type == 4 }
        try require(clone != nil && clone!.id != file.id &&
          ProtocolFixture.content[".resource/"+clone!.id] == bytes &&
          ProtocolFixture.content[filename] == bytes, "sharing did not create a separate file")
        try await sync.stopSharing(notebookID:folderID)
        let unshared = try store.shareTransitionItems(notebookID:folderID)
        let detached = unshared.first { $0.type == 4 }
        try require(detached != nil && detached!.id != clone!.id &&
          ProtocolFixture.content[".resource/"+detached!.id] == bytes &&
          ProtocolFixture.content[filename] == bytes && ProtocolFixture.stoppedSharing,
          "detachment reused another file ID")
      }
      print("PASS: missing-file isolation, Wi-Fi loss, binary retry, conflicting orphan, metadata 412, new IDs and preserved original bytes.")
    }
    static func requireURL(_ value: URL?) throws -> URL {
      guard let value else { throw Failure.unexpected }
      return value
    }
    @MainActor static func reliabilityChecks(_ server: JoplinServer) async throws {
      let store = FixtureStore()
      let session = JoplinCredentials(base: URL(string: "https://sync.example.test/base")!,
          email: "qa", sessionID: token, userID: "user1")
      func restore() -> JoplinSync {
        JoplinSync(store:store,client:server,readCredentials:{session},writeCredentials:{_ in},deleteCredentials:{})
      }
      let before = ProtocolFixture.requests.count
      for owner in [nil, "another account"] {
        store.cursor["mobile-account"] = owner
        let sync = restore()
        try require(!sync.isConnected, "stale Keychain entry connected an unrelated library")
        do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
      }
      try require(ProtocolFixture.requests.count == before, "unrelated account sent requests")
      store.cursor["mobile-account"] = session.account
      store.cursor[session.account] = "end"
      let sync = restore()
      ProtocolFixture.nextDelta = ["page-A", "page-B", "page-A"]
      do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
      try require(store.cursor[session.account] == "page-B", "cyclic delta advanced cursor")
      let badPages:[[String:Any]] = [
        ["items":[]], ["items":[], "cursor":false], ["items":[], "cursor":"  "],
        ["items":[], "cursor":"bad", "has_more":"false"],
        ["items":[["type":1]],"cursor":"bad"],
        ["items":[["item_name":noteID+".md","type":3.5]],"cursor":"bad"],
        ["items":[["item_name":noteID+".md","type":3]],"cursor":"page-B"]
      ]
      for page in badPages {
        ProtocolFixture.deltaPages = [page]
        do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
        try require(store.cursor[session.account] == "page-B" && store.removed.isEmpty, "invalid page applied")
      }
      ProtocolFixture.deltaPages = [["items":[],"cursor":"opaque+cursor/=","has_more":true],
                                    ["items":[],"cursor":"opaque+cursor/="]]
      try await sync.sync()
      try require(ProtocolFixture.lastDeltaQuery?.contains("%2B") == true, "literal plus lost in cursor")
      func reads() -> Int { ProtocolFixture.requests.filter { $0.1.hasSuffix("/delta") }.count }
      for code in [-1,502,504] {
        let start = reads()
        ProtocolFixture.deltaStatus = [code]
        try await sync.sync()
        try require(reads() == start+2 && store.cursor[session.account] == "end", "read retry failed")
      }
      for (codes, expected) in [([502,502],502),([-2],504),([429],429)] {
        let start = reads()
        ProtocolFixture.deltaStatus = codes
        do { try await sync.sync(); throw Failure.unexpected }
        catch JoplinFault.http(let status,_) where status == expected {}
        try require(reads() == start+codes.count && store.cursor[session.account] == "end","read retry budget exceeded")
      }
      print("PASS: invalid checkpoints, cycles, opaque cursors, bounded read retries and server throttling")
      let id = String(repeating: "3", count: 32)
      let name = id + ".md"
      var note = JoplinSyncItem(id:id,type:1,title:"Save me",body:"new\r\nnote",
        fields:["parent_id":folderID,"updated_time":"5000","user_created_time":""])
      store.outbox = [.init(token:"create",item:note,deleted:false,baseUpdatedAt:0)]
      ProtocolFixture.dropNextWrite.insert(name)
      do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
      try require(store.waitingCount == 1 && ProtocolFixture.content[name] == nil, "dropped create acknowledged")
      try await sync.sync()
      try require(store.waitingCount == 0 && ProtocolFixture.content[name] != nil, "create retry failed")
      let echo = try JoplinWire.parse(ProtocolFixture.content[name]!,expectedID:id)
      try require(note.matchesRemote(echo) && note.syncDigest == echo.syncDigest,
        "wire normalization of line breaks and empty dates caused a conflict")
      ProtocolFixture.dateOnly = true
      defer { ProtocolFixture.dateOnly = false }
      let digest = note.syncDigest
      note.fields["updated_time"] = "5001"
      note.body = "local edit"
      store.outbox = [.init(token:"edit",item:note,deleted:false,baseUpdatedAt:5000,baseDigest:digest)]
      var competing = note
      competing.body = "concurrent edit"
      let remote = try JoplinWire.encode(competing)
      ProtocolFixture.afterNextRead[name] = remote
      try await sync.sync()
      try require(store.conflicts == ["local edit"] && ProtocolFixture.content[name] == remote,
          "same-second edit overwritten on Last-Modified server")
      print("PASS: account binding, cyclic cursor, lost create response, same-second edits and malformed role protection.")
    }
    @MainActor static func renewalChecks(_ server:JoplinServer) async throws {
      defer {
        ProtocolFixture.denyLogin = false
        ProtocolFixture.denyAccount = false
        ProtocolFixture.denyTarget = false
        ProtocolFixture.loginUser = "user1"
      }
      for scenario in ["expired-write","expired-401","expired-403","permission","disabled","wrong-user","wrong-password","persistent"] {
        let store = FixtureStore()
        let sessionID = (scenario == "permission" || scenario == "expired-write") ? token : (scenario == "expired-401" ? "expired-401" : "expired-403")
        var saved = JoplinCredentials(base:URL(string:"https://sync.example.test/base")!,email:"qa",
          sessionID:sessionID,userID:"user1",renewalPassword:scenario == "disabled" ? nil : "synthetic")
        try store.setSyncCursor(saved.account, for:"mobile-account")
        let sync = JoplinSync(store:store,client:server,readCredentials:{saved},writeCredentials:{saved=$0},deleteCredentials:{})
        ProtocolFixture.loginCount = 0
        ProtocolFixture.denyLogin = scenario == "wrong-password"
        ProtocolFixture.denyAccount = scenario == "persistent"
        ProtocolFixture.denyTarget = scenario == "permission"
        ProtocolFixture.loginUser = scenario == "wrong-user" ? "user2" : "user1"
        let testID=LibraryStore.id()
        if scenario == "expired-write" {
          ProtocolFixture.expireOnWrite = testID+".md"
          let note=JoplinSyncItem(id:testID,type:1,title:"queued",body:"kept",fields:["parent_id":folderID,"updated_time":"5000"])
          store.outbox = [.init(token:"expired-write",item:note,deleted:false,baseUpdatedAt:0)]
        }
        let success = scenario.hasPrefix("expired-")
        var completed = false
        do { try await sync.sync(); completed = true } catch {}
        try require(completed == success, "renewal outcome "+scenario)
        try require(sync.needsSignIn == (!success && scenario != "permission"),"wrong sign-in prompt "+scenario)
        if !success { try? await sync.sync() }
        let count = scenario == "permission" || scenario == "disabled" ? 0 : 1
        try require(ProtocolFixture.loginCount == count,"unexpected login attempts "+scenario)
        try require(saved.userID == "user1" && sync.credentials?.renewalPassword == nil,"credential isolation")
        if success {
          try require(saved.sessionID == token && sync.lastSuccessfulSync != nil,"renewed session missing")
          if scenario == "expired-write" {
            try require(store.outbox.isEmpty && ProtocolFixture.content[testID+".md"] != nil &&
              sync.rejectedTokens.isEmpty,"pending edit lost or mislabeled after renewal")
          }
          try sync.forgetSignIn()
          try require(saved.renewalPassword == nil,"forget did not remove saved password")
        }
        if scenario == "wrong-password" { try require(saved.renewalPassword == nil,"invalid credential retained") }
      }
      print("PASS: 401 and 403 renewal, permission denial, opt-out, account binding and bounded login attempts.")
    }
    @MainActor static func automaticSyncChecks(_ server: JoplinServer) async throws {
      let store = FixtureStore()
      let credentials = JoplinCredentials(
        base: URL(string: "https://sync.example.test/base")!, email: "qa", sessionID: token,
        userID: "user1")
      try store.setSyncCursor(credentials.account, for: "mobile-account")
      let sync = JoplinSync(
        store: store, client: server, pollInterval: .milliseconds(600),
        editDelay: .milliseconds(15), readCredentials: { credentials }, writeCredentials: { _ in }, deleteCredentials: {})
      func waitFor(_ description: String, _ predicate: () -> Bool) async throws {
        let clock = ContinuousClock()
        let limit = clock.now.advanced(by: .seconds(5))
        while !predicate(), clock.now < limit { try await Task.sleep(for: .milliseconds(5)) }
        try require(predicate(), description)
      }
      sync.resume()
      defer { sync.suspend() }
      try await waitFor("initial foreground sync") {
        sync.status.hasPrefix("Synced ") && !sync.isSyncing
      }
      let id = String(repeating: "7", count: 32)
      var note = JoplinSyncItem(
        id: id, type: 1, title: "automatic", body: "initial edit",
        fields: ["parent_id": folderID, "updated_time": "4000"])
      store.outbox = [.init(token: "automatic", item: note, deleted: false, baseUpdatedAt: 0)]
      sync.scheduleSync()
      sync.scheduleSync()
      try await waitFor("debounced edit did not reach server") {
        store.outbox.isEmpty && !sync.isSyncing
      }
      let uploaded = try JoplinWire.parse(ProtocolFixture.content[id + ".md"]!, expectedID: id)
      try require(uploaded == note, "automatic uploaded content")
      note.body = "offline revision"
      note.fields["updated_time"] = "5000"
      store.outbox = [.init(token: "offline", item: note, deleted: false, baseUpdatedAt: 4000, baseDigest: uploaded.syncDigest)]
      ProtocolFixture.failNextConfig = true
      sync.scheduleSync()
      try await waitFor("failed sync did not report status") {
        sync.status.contains("503") && !sync.isSyncing
      }
      try require(store.outbox.count == 1 && sync.lastError != nil &&
                  sync.recoverySummary == "Saved on this device · Upload paused", "offline edit was lost")
      try await waitFor("foreground timer did not retry offline edit") {
        store.outbox.isEmpty && !sync.isSyncing
      }
      let recovered = try JoplinWire.parse(ProtocolFixture.content[id + ".md"]!, expectedID: id)
      try require(recovered == note && sync.lastError == nil && sync.lastSuccessfulSync != nil, "automatic retry lost offline content")
      sync.suspend()
      note.body = "background revision"
      note.fields["updated_time"] = "6000"
      store.outbox = [.init(token: "resume", item: note, deleted: false, baseUpdatedAt: 5000, baseDigest: recovered.syncDigest)]
      sync.scheduleSync()
      try await Task.sleep(for: .milliseconds(50))
      try require(store.outbox.count == 1, "suspended scheduler created an extra sync")
      sync.resume()
      try await waitFor("foregrounding did not flush the outbox") {
        store.outbox.isEmpty && !sync.isSyncing
      }
      sync.suspend()
      // Complete the edit debounce while the first pass is uploading its snapshot.
      let overlapping = JoplinSync(store:store, client:server, pollInterval:.seconds(600),
        editDelay:.zero, readCredentials:{ credentials }, writeCredentials:{ _ in }, deleteCredentials:{})
      defer { overlapping.suspend() }
      var early = note
      early.id = LibraryStore.id()
      var late = note
      late.id = LibraryStore.id()
      store.outbox = [.init(token:"early",item:early,deleted:false,baseUpdatedAt:0)]
      store.afterQueueRead = {
        store.outbox.append(.init(token:"late",item:late,deleted:false,baseUpdatedAt:0))
        overlapping.scheduleSync()
      }
      overlapping.resume()
      try await waitFor("foreground edit missed during upload") {
        store.outbox.isEmpty && !overlapping.isSyncing
      }
      try require(ProtocolFixture.content[late.id + ".md"] != nil,"late edit missing on server")
      overlapping.suspend()
      let retained = JoplinSync(store:store, client:server, pollInterval:.seconds(600),
        editDelay:.milliseconds(10), readCredentials:{ credentials },
        writeCredentials:{ _ in }, deleteCredentials:{ throw Failure.unexpected })
      retained.resume()
      defer { retained.suspend() }
      try await waitFor("initial sync before sign-out") { retained.lastSuccessfulSync != nil && !retained.isSyncing }
      do { try await retained.signOut(removingLibrary:false); throw JoplinFault.message("Sign-out succeeded unexpectedly") }
      catch Failure.unexpected {}
      var afterFailure = note
      afterFailure.id = LibraryStore.id()
      store.outbox = [.init(token:"retained",item:afterFailure,deleted:false,baseUpdatedAt:0)]
      retained.scheduleSync()
      try await waitFor("failed sign-out stopped automatic sync") {
        store.outbox.isEmpty && !retained.isSyncing
      }
      print("PASS: foreground edit flushed after in-flight upload and scheduler restored after failed sign-out")
      print(
        "PASS: automatic edit upload, recoverable offline status, periodic retry, suspend/resume.")
    }
    @MainActor static func personalEncryptionChecks(_ server: JoplinServer) async throws {
      let file = URL(
        fileURLWithPath: CommandLine.arguments.count > 1
          ? CommandLine.arguments[1] : "ios/Tests/Fixtures/joplin-native-e2ee.json")
      let fixture = try JoplinServer.obj(Data(contentsOf: file))
      let info = fixture["info"] as! [String: Any]
      let password = fixture["password"] as! String
      let key = try JoplinE2EE.unlock(info: info, password: password)
      let retiredID = String(repeating: "6", count: 32)
      var mixed = info
      var rows = info["masterKeys"] as! [[String: Any]]
      rows.append(["id": retiredID, "enabled": false, "encryption_method": 2, "content": "retired"])
      mixed["masterKeys"] = rows
      let restricted = try JoplinE2EE.unlock(info: mixed, password: password)
      try require(
        restricted.unavailableIDs == [retiredID] && restricted.activeMasterKeyID == key.activeMasterKeyID
          && !key.matches(info: mixed), "disabled legacy key blocked or replaced the active personal key")
      var invalid = mixed
      invalid["activeMasterKeyId"] = ["value": retiredID]
      do {
        _ = try JoplinE2EE.unlock(info: invalid, password: password)
        throw Failure.unexpected
      } catch JoplinE2EE.Failure.configuration {}
      let id = String(repeating: "f", count: 32)
      let stock = try JoplinWire.parse(Data((fixture["plain"] as! String).utf8), expectedID: id)
      let envelope = JoplinSyncItem(
        id: id, type: 1, title: "", body: "",
        fields: [
          "encryption_applied": "1", "encryption_cipher_text": fixture["ciphertext"] as! String,
          "updated_time": stock.fields["updated_time"]!, "parent_id": folderID,
        ])
      ProtocolFixture.cryptoInfo = mixed
      ProtocolFixture.encryptedNoteID = id
      ProtocolFixture.content[id + ".md"] = try JoplinWire.encode(envelope)
      ProtocolFixture.bulkIDs = (0..<18).map { String(format: "%032x", $0 + 300) }
      for id in ProtocolFixture.bulkIDs {
        var sample = stock
        sample.id = id
        var sealed = envelope
        sealed.id = id
        sealed.fields["encryption_cipher_text"] = try key.encryptString(
          String(decoding: JoplinWire.encode(sample), as: UTF8.self))
        ProtocolFixture.content[id + ".md"] = try JoplinWire.encode(sealed)
      }
      let sharedID = String(repeating: "8", count: 32)
      var sharedEnvelope = envelope
      sharedEnvelope.id = sharedID
      sharedEnvelope.fields["share_id"] = "private-team"
      sharedEnvelope.fields["encryption_cipher_text"] = "opaque-third-party-ciphertext"
      ProtocolFixture.bulkIDs.append(sharedID)
      ProtocolFixture.content[sharedID + ".md"] = try JoplinWire.encode(sharedEnvelope)
      let retiredItemID = String(repeating: "5", count: 32)
      var retired = envelope
      retired.id = retiredItemID
      retired.fields["encryption_cipher_text"] = "JED0100002201" + retiredID + "000001x"
      ProtocolFixture.bulkIDs.append(retiredItemID)
      ProtocolFixture.content[retiredItemID + ".md"] = try JoplinWire.encode(retired)
      let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(
        UUID().uuidString, isDirectory: true)
      try FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: false)
      defer { try? FileManager.default.removeItem(at: tmp) }
      let raw = tmp.appendingPathComponent("sample")
      let sealed = tmp.appendingPathComponent("sealed")
      let bytes = Data("fixture binary with private words".utf8)
      try bytes.write(to: raw)
      try key.encryptFile(from: raw, to: sealed)
      ProtocolFixture.content[".resource/" + resourceID] = try Data(contentsOf: sealed)
      let fileInfo = JoplinSyncItem(
        id: resourceID, type: 4, title: "Private File", body: "",
        fields: [
          "encryption_blob_encrypted": "1", "size": String(bytes.count), "updated_time": "1000",
        ])
      let fileCipher = try key.encryptString(
        String(decoding: JoplinWire.encode(fileInfo), as: UTF8.self))
      ProtocolFixture.content[resourceID + ".md"] = try JoplinWire.encode(
        .init(
          id: resourceID, type: 4, title: "", body: "",
          fields: [
            "updated_time": "1000", "encryption_applied": "1", "encryption_cipher_text": fileCipher,
          ]))
      let store = FixtureStore()
      let sync = JoplinSync(
        store: store, client: server, readCredentials: { nil }, writeCredentials: { _ in }, deleteCredentials: {})
      let before = ProtocolFixture.requests.filter { $0.0 == "PUT" }.count
      try await sync.connect(
        serverURL: "https://sync.example.test/base", email: "synthetic", password: "synthetic")
      try require(
        sync.requiresEncryptionPassword && store.items.isEmpty,
        "encrypted sign-in proceeded before unlock")
      do {
        try await sync.unlockEncryption(password: "incorrect")
        throw Failure.unexpected
      } catch is JoplinE2EE.Failure {}
      try await sync.unlockEncryption(password: password)
      try require(
        !sync.requiresEncryptionPassword && store.items[id]?.body == stock.body,
        "stock-encrypted personal note did not decrypt")
      try require(
        ProtocolFixture.bulkIDs.filter { $0 != sharedID && $0 != retiredItemID }.allSatisfy {
          store.items[$0]?.body == stock.body
        }, "batched encrypted notes")
      try require(
        sync.compatibilityNotice?.contains(String(retiredID.prefix(8))) == true &&
        store.items[retiredItemID]?.fields["is_read_only"] == "1" &&
        store.items[retiredItemID]?.fields["encryption_cipher_text"] == retired.fields["encryption_cipher_text"],
        "item using a retired key did not stay locked and recoverable")
      let hidden = store.items[sharedID]
      try require(
        hidden?.body == "" && hidden?.fields["encryption_applied"] == "1"
          && hidden?.fields["is_read_only"] == "1", "private shared envelope did not stay locked")
      let download = try await sync.fetchAttachment(id: resourceID)
      defer { try? FileManager.default.removeItem(at: download) }
      let received = try Data(contentsOf: download)
      try require(received == bytes, "encrypted resource did not authenticate and decrypt")
      try require(
        ProtocolFixture.requests.filter { $0.0 == "PUT" }.count == before,
        "reading encrypted notes wrote to the server")
      var draft = stock
      draft.title = "Secret title"
      draft.body = "Secret edited body"
      draft.fields["updated_time"] = "1890000000000"
      let fileID = String(repeating: "e", count: 32)
      let upload = JoplinSyncItem(
        id: fileID, type: 4, title: "Secret resource title", body: "",
        fields: [
          "blob_updated_time": "1890000000000", "updated_time": "1890000000000",
          "size": String(bytes.count),
        ])
      store.resources[fileID] = raw
      store.outbox = [
        .init(
          token: "e-edit", item: draft, deleted: false,
          baseUpdatedAt: Int64(stock.fields["updated_time"]!)!, baseDigest: stock.syncDigest),
        .init(token: "e-file", item: upload, deleted: false, baseUpdatedAt: 0),
      ]
      ProtocolFixture.noValidator = true
      try await sync.sync()
      ProtocolFixture.noValidator = false
      try require(store.outbox.isEmpty, "encrypted edit was not confirmed")
      for (itemID, title) in [(id, draft.title), (fileID, upload.title)] {
        let data = ProtocolFixture.content[itemID + ".md"]!
        let outer = try JoplinWire.parse(data, expectedID: itemID)
        try require(
          !String(decoding: data, as: UTF8.self).contains("Secret")
            && outer.fields["encryption_applied"] == "1" && outer.title.isEmpty,
          "plaintext in uploaded envelope")
        let clear = try key.decryptString(outer.fields["encryption_cipher_text"]!)
        let inner = try JoplinWire.parse(Data(clear.utf8), expectedID: itemID)
        try require(
          inner.title == title
            && (itemID != fileID || inner.fields["encryption_blob_encrypted"] == "1"),
          "encrypted payload or binary flag mismatch")
      }
      let arrived = tmp.appendingPathComponent("arrived")
      let opened = tmp.appendingPathComponent("opened")
      try ProtocolFixture.content[".resource/" + fileID]!.write(to: arrived)
      try key.decryptFile(from: arrived, to: opened)
      let uploaded = try Data(contentsOf: opened)
      try require(uploaded == bytes, "uploaded encrypted resource invalid")
      ProtocolFixture.cryptoInfo = nil
      ProtocolFixture.encrypted = false
      do {
        try await sync.sync()
        throw Failure.unexpected
      } catch JoplinFault.message {}
      try require(
        sync.requiresEncryptionPassword, "previously encrypted target silently downgraded")
      print(
        "PASS: 18 encrypted notes, retired key isolation, passphrase checks, authenticated file transfers and downgrade protection."
      )
    }
    @MainActor static func isolationChecks(_ server: JoplinServer, encryption file: URL) async throws {
      let fixture = try JoplinServer.obj(Data(contentsOf: file))
      let session = JoplinCredentials(
        base: URL(string: "https://sync.example.test/base")!, email: "qa", sessionID: token,
        userID: "user1")
      func reset() {
        ProtocolFixture.invalidResponse = ["error":"private payload"]
        ProtocolFixture.invalidNote = ""
        ProtocolFixture.content = [:]
        ProtocolFixture.bulkIDs = []
        ProtocolFixture.requests = []
        ProtocolFixture.encryptedNoteID = nil
        ProtocolFixture.cryptoInfo = nil
        ProtocolFixture.encrypted = false
        ProtocolFixture.stoppedSharing = true
        ProtocolFixture.rejected = []
      }
      defer {
        reset()
        ProtocolFixture.accepted = false
        ProtocolFixture.incomingWrite = 0
        ProtocolFixture.stoppedSharing = false
      }
      ProtocolFixture.accepted = true
      ProtocolFixture.incomingWrite = 1
      func library(shared: Bool = false) throws -> (LibraryStore, JoplinSync, JoplinSyncItem) {
        reset()
        var fields = ["updated_time": "1000"]
        if shared { fields["share_id"] = "incoming"; fields["is_shared"] = "1" }
        ProtocolFixture.content[folderID + ".md"] = try JoplinWire.encode(
          .init(id: folderID, type: 2, title: "Folder", body: "", fields: fields))
        // The delta fixture always advertises this resource.
        ProtocolFixture.content[resourceID + ".md"] = try JoplinWire.encode(
          .init(id: resourceID, type: 4, title: "Map.pdf", body: "",
                fields: ["mime": "application/pdf", "updated_time": "1000"]))
        fields["parent_id"] = folderID
        fields["markup_language"] = "2"
        let note = JoplinSyncItem(id: noteID, type: 1, title: "Note", body: "baseline", fields: fields)
        ProtocolFixture.content[noteID + ".md"] = try JoplinWire.encode(note)
        let store = try LibraryStore(
          directory: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
        try store.setSyncCursor(session.account, for: "mobile-account")
        return (store, JoplinSync(store: store, client: server, readCredentials: { session },
          writeCredentials: { _ in }, deleteCredentials: {}), note)
      }
      func addPersonalNotes(_ store: LibraryStore) throws -> [String] {
        let book = try store.createNotebook(title: "Personal")
        return try (0..<12).map { try store.createNote(notebookID: book.id, title: "P\($0)", body: "text").id }
      }
      func uploaded(_ ids: [String]) -> Int { ids.filter { ProtocolFixture.content[$0 + ".md"] != nil }.count }

      do {
        let (store,sync,_) = try library(shared:true)
        defer { try? FileManager.default.removeItem(at:store.directory); ProtocolFixture.incomingWrite = 1 }
        try await sync.sync()
        let home = try store.createNotebook(title:"Private")
        let note = try store.createNote(notebookID:home.id,title:"Move with file")
        let url = store.directory.appendingPathComponent("test.txt")
        let bytes = Data("attachment".utf8)
        try bytes.write(to:url)
        let file = try store.attachFile(url,to:note.id)
        _ = try store.saveNote(id:note.id,title:note.title,body:#"<a href=":/\#(file.id)">File</a>"#,expectedUpdatedAt:note.updatedAt)
        try await sync.sync()
        ProtocolFixture.incomingWrite = 0
        do {
          try await sync.checkMoveAccess(from:"",to:"incoming")
          throw Failure.unexpected
        } catch JoplinFault.message {}
        ProtocolFixture.incomingWrite = 1
        for (target,share) in [(folderID,"incoming"),(home.id,"")] {
          let source = store.note(id:note.id)!
          try await sync.checkMoveAccess(from:source.shareID,to:share)
          let book = store.notebooks.first { $0.id == target }!
          try store.moveReviewedNote(source,to:book)
          try await sync.sync()
          let remote = try JoplinWire.parse(ProtocolFixture.content[note.id+".md"]!,expectedID:note.id)
          let newID = store.resourceIDs(in:remote).first!
          try require(remote.fields["parent_id"] == target && remote.libraryShare == share &&
            newID != file.id && ProtocolFixture.content[".resource/"+newID] == bytes &&
            (ProtocolFixture.lastBinaryShare ?? "") == share && store.waitingCount == 0 && store.syncIssues == 0,
            "shared move did not sync with the correct attachment access")
        }
        print("PASS: reviewed moves to a writable incoming share and back, revoked access and binary uploads")
      }

      do {
        let (store, sync, _) = try library()
        defer {
          ProtocolFixture.deltaPages = []
          try? FileManager.default.removeItem(at: store.directory)
        }
        try await sync.sync()
        let photo = store.directory.appendingPathComponent("camera.png")
        let bytes = Data(base64Encoded:"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")!
        try bytes.write(to:photo)
        var displayed = store.note(id:noteID)!
        var ids = [String]()
        for _ in 0..<3 {
          let file = try store.attachFile(photo,to:noteID)
          ids.append(file.id)
          displayed = try store.saveEditorNote(from:displayed,title:displayed.title,
            body:displayed.body + #"<img src=":/\#(file.id)">"#,format:2,typing:true)
        }
        try await sync.sync()
        let path = noteID + ".md"
        for (index,id) in ids.enumerated() {
          var remote = try JoplinWire.parse(ProtocolFixture.content[path]!,expectedID:noteID)
          remote.fields["extracted_resource_ids"] = ids.joined(separator:",")
          remote.fields["updated_time"] = String(remote.libraryUpdated + 1)
          ProtocolFixture.content[path] = try JoplinWire.encode(remote)
          ProtocolFixture.deltaPages = [["cursor":"photo-\(index)", "has_more":false,
            "items":[["item_name":path, "type":2]]]]
          let crop = displayed.body.replacingOccurrences(of:#"src=":/\#(id)""#,
            with:#"src=":/\#(id)" data-lon-framing="1,10000,0,1000000,1000000""#)
          displayed = try store.saveEditorNote(from:displayed,title:displayed.title,body:crop,format:2,typing:true)
          try await sync.sync()
          let received = try JoplinWire.parse(ProtocolFixture.content[path]!,expectedID:noteID)
          try require(received.body == crop && store.syncIssues == 0 && store.waitingCount == 0,
            "photo edit conflicted or did not reach the server")
        }
        try require(ids.allSatisfy { ProtocolFixture.content[".resource/" + $0] == bytes },
                    "a crop changed the uploaded photo bytes")
        print("PASS: three photo uploads, three server metadata refreshes and three crops without conflicts")
      }

      do {
        let (store, sync, _) = try library()
        defer { try? FileManager.default.removeItem(at: store.directory) }
        try await sync.sync()
        _ = try store.saveNote(id:noteID,title:"Test",body:"new",expectedUpdatedAt:1000)
        ProtocolFixture.invalidNote = noteID + ".md"
        let cases: [([String:Any],String)] = [
          (["error":"Item private.md cannot be saved because its body contains a null byte"], "body contains an invisible null"),
          (["message":"share not found: private"], "cannot find the notebook share"),
          (["error":["message":"Only resource blobs can be associated with a share via share_id: private"]], "sharing ID in the URL"),
          (["error":"Item private.md cannot change its type"], "different item type"),
          (["error":"private payload"], "unrecognized error"),
          ([:], "no explanation")
        ]
        for (response, expected) in cases {
          ProtocolFixture.invalidResponse = response
          do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
          let text = sync.pausedItems[noteID] ?? ""
          try require(text.contains("HTTP 422") && text.contains(expected) && !text.contains("private")
            && sync.lastError?.contains("private") == false, "missing or unsafe rejection reason")
        }
        let blob = store.directory.appendingPathComponent("test-attachment")
        try Data("sample".utf8).write(to:blob)
        try await server.upload(blob,name:".resource/" + resourceID,session:session,shareID:"incoming")
        try require(ProtocolFixture.lastBinaryShare == "incoming","binary lost share_id query")
        print("PASS: 422 explanations, private response suppression and shared binary routing")
      }
      do {
        let (store, sync, original) = try library()
        defer { try? FileManager.default.removeItem(at: store.directory); ProtocolFixture.invalidNote = "" }
        try await sync.sync()
        let edit = try store.saveNote(id:noteID,title:"Local",body:"rejected edit",expectedUpdatedAt:1000)
        let path = noteID + ".md"
        ProtocolFixture.invalidNote = path
        do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
        guard let change = store.currentUpload(noteID) else { throw Failure.unexpected }
        try require(sync.rejectedTokens[noteID] == change.token &&
          sync.pausedItems[noteID]?.contains("422") == true &&
          sync.lastError?.contains("private payload") == false,"422 not isolated safely")
        try sync.setUploadPaused(true,change:change)
        let reopened = try LibraryStore(directory:store.directory)
        try require(reopened.currentUpload(noteID)?.retriesPaused == true,"pause not durable")
        let ids = try addPersonalNotes(store)
        try await sync.sync()
        try require(uploaded(ids)==12 && store.waitingCount==1 && sync.pausedItems[noteID] != nil,"paused upload blocked sync")
        guard let held = store.currentUpload(noteID) else { throw Failure.unexpected }
        try sync.setUploadPaused(false,change:held)
        do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
        var changed = original
        changed.body = "other version"
        ProtocolFixture.content[path] = try JoplinWire.encode(changed)
        do { try await sync.recoverRejectedEdit(change); throw Failure.unexpected } catch LibraryError.stale {}
        try require(store.note(id:noteID)==edit && store.waitingCount==1,"changed server replaced edit")
        ProtocolFixture.content[path] = try JoplinWire.encode(original)
        try await sync.recoverRejectedEdit(change)
        try require(store.note(id:noteID)?.body=="baseline" && store.waitingCount==0 &&
          store.visibleNotes.contains { $0.isConflict && $0.body=="rejected edit" } &&
          sync.pausedItems.isEmpty,"failed to preserve both versions after rejection")
        print("PASS: 422 isolation, durable pause, resume, server change refusal and draft recovery")
      }
      do {
        let (store, sync, _) = try library()
        defer { try? FileManager.default.removeItem(at: store.directory); ProtocolFixture.invalidNote = "" }
        try await sync.sync()
        let note = try store.createNote(notebookID:folderID,title:"Never uploaded",body:"first edit")
        ProtocolFixture.invalidNote = note.id + ".md"
        do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
        let reopened = try LibraryStore(directory:store.directory)
        let resumed = JoplinSync(store:reopened,client:server,readCredentials:{ session },
          writeCredentials:{ _ in },deleteCredentials:{})
        guard let first = reopened.currentUpload(note.id), first.baseUpdatedAt == 0 else { throw Failure.unexpected }
        ProtocolFixture.invalidNote = ""
        try await resumed.resetUpload(first)
        try require(uploaded([note.id]) == 1 && reopened.waitingCount == 0,"first upload retry after launch")
        print("PASS: rejected first upload reset after relaunch")
      }
      do {
        let (store, sync, _) = try library(shared:true)
        defer { try? FileManager.default.removeItem(at: store.directory) }
        try await sync.sync()
        _ = try store.saveNote(id:noteID,title:"Shared",body:"new",expectedUpdatedAt:1000)
        guard let edit = store.currentUpload(noteID) else { throw Failure.unexpected }
        try store.applySharePermissions(["incoming":false])
        try require(store.currentUpload(noteID) == nil,"read-only retry allowed")
        try store.applySharePermissions(["incoming":true])
        try require(store.currentUpload(noteID) == edit,"write access did not restore retry")
        try await sync.sync()
        let sent = try JoplinWire.parse(ProtocolFixture.content[noteID + ".md"]!,expectedID:noteID)
        try require(sent.body == "new" && sent.libraryShare == "incoming" && store.waitingCount == 0,
          "shared note upload lost content or sharing")
        print("PASS: shared note upload uses body share_id without a binary-only query")
      }
      for persistent in [false, true] {
        let (store, sync, original) = try library()
        defer { try? FileManager.default.removeItem(at: store.directory); ProtocolFixture.invalidNote = "" }
        try await sync.sync()
        let path = noteID + ".md"
        _ = try store.saveNote(id:noteID,title:"Trip",body:"edited",expectedUpdatedAt:1000)
        ProtocolFixture.invalidNote = path
        do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
        guard let first = store.currentUpload(noteID) else { throw Failure.unexpected }
        try sync.setUploadPaused(true,change:first)
        guard let paused = store.currentUpload(noteID) else { throw Failure.unexpected }
        do { try await sync.resetUpload(first); throw Failure.unexpected } catch LibraryError.stale {}
        if !persistent { ProtocolFixture.invalidNote = "" }
        do { try await sync.resetUpload(paused) } catch JoplinFault.message where persistent {}
        let id: String
        if persistent {
          guard let fresh = store.currentUpload(noteID), fresh.token != first.token,
            fresh.retriesPaused != true, fresh.baseDigest == first.baseDigest,
            fresh.item.libraryUpdated > first.item.libraryUpdated, sync.pausedItems[noteID] != nil,
            let copy = try await sync.recoverRejectedEdit(fresh,syncCopy:true)
          else { throw Failure.unexpected }
          let unchanged = try JoplinWire.parse(ProtocolFixture.content[path]!,expectedID:noteID)
          try require(unchanged == original && copy != noteID && store.note(id:noteID)?.body == "baseline",
            "recovery changed original")
          id = copy
        } else { id = noteID }
        let sent = try JoplinWire.parse(ProtocolFixture.content[id + ".md"]!,expectedID:id)
        try require(sent.body == "edited" && sent.libraryUpdated > first.item.libraryUpdated &&
          sent.libraryParent == folderID && store.waitingCount == 0 && store.syncIssues == 0 &&
          sync.pausedItems.isEmpty && sync.lastError == nil, "reset left a blocked note")
        _ = try store.saveNote(id:id,title:"Trip",body:"later",expectedUpdatedAt:sent.libraryUpdated)
        try await sync.sync()
        let later = try JoplinWire.parse(ProtocolFixture.content[id + ".md"]!,expectedID:id)
        try require(later.body == "later" && store.waitingCount == 0,"future edits stopped syncing")
        print("PASS: 422 reset, permanent rejection = \(persistent), subsequent edit synced")
      }
      // A server restored from a backup, and a server that rejects one note.
      for rejected in [false, true] {
        var (store, sync, note) = try library()
        defer { try? FileManager.default.removeItem(at: store.directory) }
        try await sync.sync()
        try store.saveNote(id: noteID, title: "Note", body: "edited", expectedUpdatedAt: 1000)
        if rejected { ProtocolFixture.rejected = [noteID + ".md"] }
        else {
          note.fields["updated_time"] = "500"
          ProtocolFixture.content[noteID + ".md"] = try JoplinWire.encode(note)
        }
        // This note is in the same notebook and links to the paused one.
        let linked = try store.createNote(notebookID: folderID, title: "Link", body: "[x](:/\(noteID))").id
        let ids = try addPersonalNotes(store) + [linked]
        do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
        try require(uploaded(ids) == 13, "one refused note blocked unrelated uploads")
        try require(store.waitingCount == 1 && Array(sync.pausedItems.keys) == [noteID]
          && store.note(id: noteID)?.body == "edited", "refused edit was lost or not reported")
        if rejected {
          ProtocolFixture.rejected = []
          try await sync.sync()
          try require(store.waitingCount == 0 && sync.pausedItems.isEmpty, "paused note did not recover")
        }
      }
      do {
        let (store, sync, _) = try library(shared: true)
        defer { try? FileManager.default.removeItem(at: store.directory) }
        try await sync.sync()
        try require(store.note(id: noteID)?.readOnly == false, "unencrypted account lost edit access")
        // This edit was queued by a version that still allowed it.
        try store.saveNote(id: noteID, title: "Note", body: "queued", expectedUpdatedAt: 1000)
        ProtocolFixture.cryptoInfo = fixture["info"] as? [String: Any]
        let ids = try addPersonalNotes(store)
        try await sync.unlockEncryption(password: fixture["password"] as! String)
        try require(uploaded(ids) == 12, "shared edit blocked encrypted personal uploads")
        try require(store.note(id: noteID)?.readOnly == true && store.note(id: noteID)?.body == "queued"
          && sync.pausedItems[noteID] != nil, "shared note stayed editable or its queued edit was hidden")
        let plain = String(decoding: ProtocolFixture.content[noteID + ".md"]!, as: UTF8.self)
        try require(plain.contains("baseline"), "encrypted account wrote to a shared notebook")
      }
      do {
        let (store, sync, note) = try library()
        defer { try? FileManager.default.removeItem(at: store.directory) }
        ProtocolFixture.content[noteID + ".md"] = Data(
          "Note\n\nbody\n\nid: \(noteID)\nupdated_time: not-a-date\ntype_: 1".utf8)
        let ids = try addPersonalNotes(store)
        try await sync.sync()
        try require(uploaded(ids) == 12 && store.waitingCount == 0
          && store.notebooks.contains { $0.id == folderID }, "damaged server item stopped sync")
        try require(sync.pausedItems[noteID] != nil && store.note(id: noteID) == nil
          && sync.lastSuccessfulSync == nil, "damaged server item was not reported")
        // A lost cursor must not read a damaged item as a deletion.
        ProtocolFixture.content[noteID + ".md"] = try JoplinWire.encode(note)
        try await sync.sync()
        try require(store.note(id: noteID)?.body == "baseline" && sync.pausedItems.isEmpty
          && sync.lastSuccessfulSync != nil, "repaired item did not download")
        ProtocolFixture.content[noteID + ".md"] = Data("broken".utf8)
        ProtocolFixture.expired = true
        try await sync.sync()
        try require(store.note(id: noteID)?.body == "baseline" && sync.pausedItems[noteID] != nil,
          "damaged server item deleted the local note")
      }
      print("PASS: refused notes, shared notes on encrypted accounts and damaged server items do not block other notes.")
    }
    @MainActor static func sessionChecks(_ server: JoplinServer) async throws {
      ProtocolFixture.content = [:]
      ProtocolFixture.bulkIDs = []
      ProtocolFixture.encryptedNoteID = nil
      ProtocolFixture.cryptoInfo = nil
      let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
      defer { try? FileManager.default.removeItem(at: directory) }
      let session = JoplinCredentials(
        base: URL(string: "https://sync.example.test/base")!, email: "qa", sessionID: token,
        userID: "user1")
      for competing in [false,true] {
        let path = directory.appendingPathComponent(UUID().uuidString)
        func client(_ db:LibraryStore) -> JoplinSync {
          JoplinSync(store:db, client:server, editDelay:.seconds(60), readCredentials:{ session },
            writeCredentials:{ _ in }, deleteCredentials:{})
        }
        let original = try LibraryStore(directory:path)
        try original.setSyncCursor(session.account,for:"mobile-account")
        let folder = try original.createNotebook(title:"Receipts")
        let note = try original.createNote(notebookID:folder.id,title:"Draft",body:"first")
        let name = note.id + ".md"
        ProtocolFixture.loseReply.insert(name)
        let uploader = client(original)
        do { try await uploader.sync() } catch { /* Check the durable outcome below. */ }
        try require(original.waitingCount == 1 && ProtocolFixture.content[name] != nil,
          "lost reply did not leave an unconfirmed upload")
        var saved = try JoplinWire.parse(ProtocolFixture.content[name]!,expectedID:note.id)
        if competing {
          saved.body = "another writer"
          ProtocolFixture.content[name] = try JoplinWire.encode(saved)
        }
        let reopened = try LibraryStore(directory:path)
        let interim = try reopened.saveNote(id:note.id,title:"Draft",body:"interim",expectedUpdatedAt:saved.libraryUpdated)
        _ = try reopened.saveNote(id:note.id,title:"Draft",body:"second",expectedUpdatedAt:interim.updatedAt)
        try require(reopened.data.pending.count == 2, "unsent drafts were retained or the attempted revision was lost")
        let retry = client(reopened)
        try await retry.sync()
        let latest = try JoplinWire.parse(ProtocolFixture.content[name]!,expectedID:note.id)
        if competing {
          try require(latest.body == "another writer" && reopened.syncIssues > 0,
            "a competing server edit was overwritten after a lost reply")
        } else {
          try require(latest.body == "second" && reopened.waitingCount == 0 && reopened.syncIssues == 0,
            "server echo after restart stranded the newer edit")
        }
        ProtocolFixture.content = [:]
      }
      print("PASS: lost upload reply, restart, newer edit and distinct competing content")
      let store = try LibraryStore(directory: directory)
      try store.setSyncCursor(session.account, for: "mobile-account")
      var keychain: JoplinCredentials? = session
      func engine() -> JoplinSync {
        JoplinSync(store: store, client: server, editDelay: .seconds(60), readCredentials: { keychain },
          writeCredentials: { keychain = $0 }, deleteCredentials: { keychain = nil })
      }
      let sync = engine()
      let book = try store.createNotebook(title: "Personal")
      let first = try store.createNote(notebookID: book.id, title: "First", body: "text")
      sync.scheduleSync()
      sync.suspend()
      await sync.uploadBeforeSuspension()
      try require(store.waitingCount == 0 && ProtocolFixture.content[first.id + ".md"] != nil,
        "edit made before leaving the app did not upload")

      let version = store.cachePolicyVersion
      try store.applySyncPage([],cursor:"checked",account:"fixture-empty-page")
      let checkpoint = try LibraryStore(directory:directory)
      try require(store.cachePolicyVersion == version && checkpoint.syncCursor(for:"fixture-empty-page") == "checked",
        "empty delta rebuilt the library or lost the checkpoint")
      let beforeIdle = ProtocolFixture.requests.count
      try require(!sync.needsHandoff && !sync.needsAutomaticCheck, "clean app switch requested another transfer")
      try await sync.scheduledRefresh(id:UUID(),conservingPower:false)
      let cold = engine()
      try await cold.scheduledRefresh(id:UUID(),conservingPower:true)
      try require(ProtocolFixture.requests.count == beforeIdle, "idle or low power refresh used the network")
      try await cold.scheduledRefresh(id:UUID(),conservingPower:false)
      try require(ProtocolFixture.requests.count > beforeIdle, "scheduled refresh skipped a due download")

      // An edit made during a running pass still goes out, and an expired pass keeps its queue.
      let running = Task { try await sync.sync() }
      while !sync.isSyncing { await Task.yield() }
      let second = try store.createNote(notebookID: book.id, title: "Second", body: "text")
      await sync.uploadBeforeSuspension()
      try await running.value
      try require(store.waitingCount == 0 && ProtocolFixture.content[second.id + ".md"] != nil,
        "edit made during a running sync was left behind")
      let third = try store.createNote(notebookID: book.id, title: "Third", body: "text")
      guard let paused = store.currentUpload(third.id) else { throw Failure.unexpected }
      try store.setRetriesPaused(true,for:paused)
      let beforePaused = ProtocolFixture.requests.count
      try require(!sync.needsHandoff && store.waitingCount == 1, "paused upload requested background time")
      await sync.uploadBeforeSuspension()
      try require(ProtocolFixture.requests.count == beforePaused, "paused upload woke the network")
      guard let current = store.currentUpload(third.id) else { throw Failure.unexpected }
      try store.setRetriesPaused(false,for:current)
      try require(sync.needsHandoff, "resuming the upload didn't restore the handoff")
      let handoff = UUID()
      let expiring = Task { await sync.uploadBeforeSuspension(owner:handoff) }
      while !sync.isSyncing { await Task.yield() }
      try require(sync.passID == handoff, "handoff lost transfer ownership")
      sync.expireBackgroundPass(handoff)
      await expiring.value
      try require(store.waitingCount == 1 && sync.lastError == nil && !sync.isSyncing,
        "expired background upload lost an edit or reported an error")

      let owner = UUID()
      let retry = Task { try await sync.scheduledRefresh(id:owner,conservingPower:true) }
      while !sync.isSyncing { await Task.yield() }
      sync.expireBackgroundPass(UUID())
      sync.expireBackgroundPass(owner)
      do { try await retry.value; throw Failure.unexpected } catch is CancellationError {}
      try require(store.waitingCount == 1 && sync.lastError == nil, "scheduled expiry lost edit")
      let fourth = try store.createNote(notebookID:book.id,title:"Fourth",body:"queued")
      let resumed = Task { try await sync.scheduledRefresh(id:UUID(),conservingPower:true) }
      while !sync.isSyncing { await Task.yield() }
      sync.expireBackgroundPass(owner)
      try await resumed.value
      try require(store.waitingCount == 0 && ProtocolFixture.content[fourth.id + ".md"] != nil, "old grant canceled new background upload")
      let waiting = try store.createNote(notebookID:book.id,title:"Fifth",body:"waiting")
      try await sync.signOut(removingLibrary: false)
      try require(keychain == nil && !sync.isConnected && sync.hasLinkedAccount
        && store.note(id: waiting.id) != nil && store.note(id: third.id) != nil && store.waitingCount == 1, "sign out lost local notes")
      do { try await sync.sync(); throw Failure.unexpected } catch JoplinFault.message {}
      try await sync.connect(serverURL: "https://sync.example.test/base", email: "qa", password: "synthetic")
      try require(store.waitingCount == 0 && ProtocolFixture.content[waiting.id + ".md"] != nil,
        "signing in again did not resume the queue")

      let timeline = try LibraryStore(directory:store.directory)
      try require(timeline.data.activity[third.id]?.first?.action == "Upload confirmed",
        "missing durable upload receipt after reconnect")
      try store.setLocked(noteID: third.id, locked: true)
      try Data("cached".utf8).write(to: store.resourceDirectory.appendingPathComponent("leftover"))
      let before = ProtocolFixture.requests.filter { $0.0 == "DELETE" }.count
      try await sync.signOut(removingLibrary: true)
      try require(store.data.items.isEmpty && store.data.activity.isEmpty && store.data.pending.isEmpty && store.data.history.isEmpty
        && store.data.baseline.isEmpty && !store.hasProtectedItems && !sync.hasLinkedAccount
        && keychain == nil, "library was not removed")
      let files = try FileManager.default.contentsOfDirectory(atPath: store.resourceDirectory.path)
      let raw = try Data(contentsOf: directory.appendingPathComponent("library.sqlite3"))
      try require(files.isEmpty && raw.range(of: Data(first.id.utf8)) == nil, "removed notes remain on disk")
      let relaunched = try LibraryStore(directory: directory)
      try require(relaunched.data.items.isEmpty, "removed library returned on relaunch")
      try require(ProtocolFixture.requests.filter { $0.0 == "DELETE" }.count == before
        && ProtocolFixture.content[first.id + ".md"] != nil, "removing local notes deleted server notes")
      _ = try store.createNotebook(title: "New library")

      // Reinstalling leaves the Keychain item behind with an unlinked library.
      keychain = session
      let reinstalled = engine()
      try require(!reinstalled.isConnected && keychain == nil, "leftover Keychain session was kept")
      print("PASS: background upload, expiry, sign out, reconnect, library removal and leftover Keychain session.")
    }
    enum Failure: Error { case unexpected }
  }
#endif
