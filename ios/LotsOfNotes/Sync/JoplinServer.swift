import Foundation
import Security

struct JoplinCredentials: Codable, Sendable {
  let base: URL
  let email: String
  let sessionID: String
  let userID: String
  // Optional for backwards compatibility. Only the Keychain copy carries this.
  var renewalPassword: String? = nil
  var account: String { base.absoluteString + "|" + userID }
}

enum JoplinKeychain {
  private static let item: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "net.lotsofnotes.ios.sync",
    kSecAttrAccount as String: "joplin.session",
  ]
  static func load() -> JoplinCredentials? {
    var query = item
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var value: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &value) == errSecSuccess,
      let data = value as? Data
    else { return nil }
    return try? JSONDecoder().decode(JoplinCredentials.self, from: data)
  }
  static func save(_ session: JoplinCredentials) throws {
    let attrs: [String: Any] = [
      kSecValueData as String: try JSONEncoder().encode(session),
      kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
    ]
    let updated = SecItemUpdate(item as CFDictionary, attrs as CFDictionary)
    if updated == errSecSuccess { return }
    guard updated == errSecItemNotFound,
      SecItemAdd(item.merging(attrs) { $1 } as CFDictionary, nil) == errSecSuccess
    else {
      throw JoplinFault.message("The server session could not be saved in Keychain.")
    }
  }
  static func delete() throws {
    let result = SecItemDelete(item as CFDictionary)
    guard result == errSecSuccess || result == errSecItemNotFound else {
      throw JoplinFault.message("The server session could not be removed from Keychain. Try again.")
    }
  }
}

protocol JoplinTransferProgress: AnyObject {
  var state: URLSessionTask.State { get }
  var countOfBytesSent: Int64 { get }
  var countOfBytesReceived: Int64 { get }
}
extension URLSessionTask: JoplinTransferProgress {}

/// Counts bytes in both directions, so a slow file transfer can be told apart
/// from a server that stopped responding.
final class JoplinTransferMeter: @unchecked Sendable {
  private let lock = NSLock()
  private var tasks: [JoplinTransferProgress] = []
  private var finished: Int64 = 0
  func add(_ task: JoplinTransferProgress) {
    lock.withLock {
      // Attachment previews also run outside sync, without a polling timer.
      collectFinished()
      tasks.append(task)
    }
  }
  var bytes: Int64 {
    lock.withLock {
      collectFinished()
      return tasks.reduce(finished) { $0 + Self.moved($1) }
    }
  }
  private func collectFinished() {
    // Check each state once. A task completing between two checks could
    // otherwise be discarded before its bytes were counted.
    tasks.removeAll { task in
      guard task.state == .completed else { return false }
      finished += Self.moved(task)
      return true
    }
  }
  private static func moved(_ task: JoplinTransferProgress) -> Int64 {
    task.countOfBytesSent + task.countOfBytesReceived
  }
}

private final class JoplinRedirectPolicy: NSObject, URLSessionTaskDelegate {
  let meter: JoplinTransferMeter?
  init(meter: JoplinTransferMeter? = nil) { self.meter = meter }
  func urlSession(_ session: URLSession, didCreateTask task: URLSessionTask) { meter?.add(task) }
  func urlSession(
    _ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse,
    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void
  ) {
    // The session header, and the initial sign-in body, must stay on the chosen server.
    completionHandler(nil)
  }
}

final class JoplinServer {
  typealias Object = [String: Any]
  let network: URLSession
  private let settings: UserDefaults
  let meter = JoplinTransferMeter()
  init(network: URLSession? = nil, settings: UserDefaults = .standard) {
    self.settings = settings
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.urlCredentialStorage = nil
    config.urlCache = nil
    config.timeoutIntervalForRequest = 40
    // An idle connection ends after the request timeout. A large attachment on
    // a slow connection keeps moving and needs far longer than a note.
    config.timeoutIntervalForResource = 6 * 3600
    self.network =
      network
      ?? URLSession(configuration: config, delegate: JoplinRedirectPolicy(), delegateQueue: nil)
  }
  static func address(_ text: String) throws -> URL {
    let raw = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard var bits = URLComponents(string: raw), let host = bits.host, !host.isEmpty,
      bits.user == nil, bits.password == nil, bits.query == nil, bits.fragment == nil
    else {
      throw JoplinFault.message("Enter the full HTTPS address of your Joplin Server.")
    }
    guard
      bits.scheme?.lowercased() == "https"
        || (bits.scheme?.lowercased() == "http"
          && ["localhost", "127.0.0.1", "[::1]", "::1"].contains(host))
    else {
      throw JoplinFault.message("Use HTTPS to protect your server password and notes in transit.")
    }
    while bits.path.hasSuffix("/") { bits.path.removeLast() }
    guard let url = bits.url else { throw JoplinFault.message("The server address is invalid.") }
    return url
  }
  static func safeToken(_ string: String) -> Bool {
    (1...128).contains(string.count)
      && string.utf8.allSatisfy {
        (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0) || $0 == 45
          || $0 == 95
      }
  }
  static func obj(_ data: Data) throws -> Object {
    guard let result = try JSONSerialization.jsonObject(with: data) as? Object else {
      throw JoplinFault.message("Your server returned an unexpected response.")
    }
    return result
  }
  static func flag(_ value: Any?) -> Bool {
    (value as? NSNumber)?.boolValue ?? (value as? String == "1")
  }
  static func number(_ value: Any?) -> Int {
    (value as? NSNumber)?.intValue ?? Int(value as? String ?? "") ?? 0
  }
  static func itemPath(_ name: String) -> String { "api/items/root:/" + name + ":" }
  private func request(
    base: URL, token: String?, method: String, path: String, query: [URLQueryItem],
    data: Data?, json: Bool
  ) throws -> URLRequest {
    try Task.checkCancellation()
    guard var parts = URLComponents(url: base, resolvingAgainstBaseURL: false) else {
      throw URLError(.badURL)
    }
    parts.path += "/" + path
    if !query.isEmpty {
      parts.queryItems = query
      // Joplin parses form-style queries where a literal + means a space.
      parts.percentEncodedQuery = parts.percentEncodedQuery?.replacingOccurrences(of:"+", with:"%2B")
    }
    guard let url = parts.url else { throw URLError(.badURL) }
    var r = URLRequest(url: url)
    r.httpMethod = method
    r.setValue("2.6.0", forHTTPHeaderField: "X-API-MIN-VERSION")
    if let token { r.setValue(token, forHTTPHeaderField: "X-API-AUTH") }
    if data != nil || method == "PUT" {
      r.setValue(
        json ? "application/json" : "application/octet-stream", forHTTPHeaderField: "Content-Type")
    }
    r.httpBody = data
    return r
  }
  // Server errors can echo note text, file names, credentials and stack traces.
  // Translate known validation errors without passing the response to UI or logs.
  static func rejectionReason(_ info: Object, status: Int) -> String {
    let nested = info["error"] as? Object
    let messages = [info["error"], info["message"], nested?["message"], nested?["error"],
                    info["code"], nested?["code"]].compactMap { $0 as? String }
    let text = messages.map { String($0.prefix(1024)).lowercased() }.joined(separator:" ")
    if text.contains("only resource blobs can be associated with a share") {
      return "The server only accepts a sharing ID in the URL for attachment files. Update the app and retry."
    }
    if text.contains("contains a null byte") {
      let field = text.contains("its title contains") ? "title" : text.contains("its body contains") ? "body" : "data"
      return "The item’s " + field + " contains an invisible null character that Joplin cannot store."
    }
    if text.contains("share not found") || text.contains("sharenotfound") {
      return "The server cannot find the notebook share. Check whether the notebook is still shared with this account."
    }
    if text.contains("id does not match its name") {
      return "The item ID and its sync filename disagree. Keep your local edits and recover a separate copy."
    }
    if text.contains("cannot change its type") {
      return "The server already uses this ID for a different item type. Recover a separate copy."
    }
    if text.contains("name cannot be empty") { return "The server received an empty item name." }
    if text.contains("quota") || text.contains("storage limit") || text.contains("max_total_item_size") {
      return "Your account has reached its storage limit. Free up server space and retry."
    }
    if text.contains("too large") || text.contains("max_item_size") || text.contains("maximum item size") {
      return "This item exceeds the server’s size limit. Check the size of the note and its attachments."
    }
    if text.contains("read-only") || text.contains("read only") || text.contains("readonly") {
      return "The server says this item is read-only. Ask the notebook owner for edit access."
    }
    if status == 403 || text.contains("permission denied") || text.contains("not allowed") {
      return "The server denied access. Check your account and notebook permissions."
    }
    return messages.allSatisfy { $0.isEmpty }
      ? "The server returned no explanation. Check the Joplin Server log for this upload."
      : "The server returned an unrecognized error. Check the Joplin Server log for this upload."
  }

  // Only a normalized delay is allowed past the response boundary. The
  // reserved colon cannot be supplied through a server's ordinary code token.
  static func retryDelay(_ response:HTTPURLResponse, now:Date = Date()) -> Int? {
    guard let raw = response.value(forHTTPHeaderField:"Retry-After")?.trimmingCharacters(in:.whitespaces) else { return nil }
    if let seconds = Int(raw) { return min(86400,max(0,seconds)) }
    let date = DateFormatter()
    date.locale = Locale(identifier:"en_US_POSIX")
    date.timeZone = TimeZone(secondsFromGMT:0)
    date.dateFormat = "EEE',' dd MMM yyyy HH':'mm':'ss z"
    guard let until = date.date(from:raw) else { return nil }
    return min(86400,max(0,Int(ceil(until.timeIntervalSince(now)))))
  }

  private func check(_ response: URLResponse, body: Data, writingItem: Bool = false) throws {
    guard let status = (response as? HTTPURLResponse)?.statusCode else {
      throw URLError(.badServerResponse)
    }
    if (200..<300).contains(status) { return }
    if [408,429,500,502,503,504].contains(status), let http = response as? HTTPURLResponse,
      let seconds = Self.retryDelay(http) {
      throw JoplinFault.http(status,"retry:\(seconds)")
    }
    let info = (try? Self.obj(body)) ?? [:]
    if status == 403 {
      let message = (info["error"] as? String ?? info["message"] as? String ?? "").lowercased()
      if message.contains("account is disabled") {
        throw JoplinFault.message("Joplin Server disabled this account. Check the account with your server administrator.")
      }
      if message.contains("uploading content is disabled") {
        throw JoplinFault.message("Uploads are disabled for this Joplin account. Check server account limits.")
      }
    }
    if writingItem && [400, 403, 422].contains(status) {
      throw JoplinFault.uploadRejected(status, Self.rejectionReason(info,status:status))
    }
    let code = info["code"] as? String ?? ""
    if (300..<400).contains(status) {
      throw JoplinFault.message("The server redirected the request. Enter its final HTTPS address.")
    }
    throw JoplinFault.http(status, Self.safeToken(code) ? code : "")
  }
  func login(base: URL, email: String, password: String) async throws -> JoplinCredentials {
    let payload: Object = [
      "email": email, "password": password, "platform": 5, "type": 2, "version": "3.7.24",
    ]
    let r = try request(
      base: base, token: nil, method: "POST", path: "api/sessions", query: [],
      data: JSONSerialization.data(withJSONObject: payload), json: true)
    let (bytes, response) = try await network.data(for: r)
    do { try check(response, body: bytes) }
    catch JoplinFault.http(let code, _) where code == 401 || code == 403 {
      throw JoplinFault.http(code, "LoginDenied")
    }
    let json = try Self.obj(bytes)
    guard let id = json["id"] as? String, !id.isEmpty, !id.contains(where: { $0.isNewline }),
      let user = json["user_id"] as? String, Self.safeToken(user)
    else {
      throw JoplinFault.message("The server did not return a valid Joplin session.")
    }
    return JoplinCredentials(base: base, email: email, sessionID: id, userID: user)
  }
  // An expired Joplin session can return the same 403 as a read-only share.
  // Never retry a permission failure as a login while our account is accessible.
  func sessionDenied(_ session: JoplinCredentials) async throws -> Bool {
    do {
      let user = try await object("GET", "api/users/" + session.userID, session)
      guard user["id"] as? String == session.userID else {
        throw JoplinFault.message("The server did not confirm the expected account. Sync stopped.")
      }
      return false
    } catch JoplinFault.http(let status, _) where status == 401 || status == 403 {
      return true
    }
  }

  // Only delta and item reads are retried. An interrupted write might
  // already be committed, so it must go through normal reconciliation.
  private func readSyncData(_ request: URLRequest) async throws -> (Data, URLResponse) {
    precondition(request.httpMethod == "GET")
    try Task.checkCancellation()
    do {
      let result = try await network.data(for:request)
      guard let http = result.1 as? HTTPURLResponse, [502,504].contains(http.statusCode),
            http.value(forHTTPHeaderField:"Retry-After") == nil else { return result }
    } catch let error as URLError where [.networkConnectionLost,.timedOut].contains(error.code) {
      // Retry once after a brief, cancellable delay with jitter.
    }
    try await Task.sleep(for:.milliseconds(Int.random(in:350...750)))
    try Task.checkCancellation()
    return try await network.data(for:request)
  }

  func data(
    _ method: String, _ path: String, _ session: JoplinCredentials, query: [URLQueryItem] = [],
    body: Data? = nil, json: Bool = false
  ) async throws -> Data {
    let r = try request(
      base: session.base, token: session.sessionID, method: method, path: path, query: query,
      data: body, json: json)
    let (bytes, response) = try await (method == "GET" && path.hasSuffix("/delta")
      ? readSyncData(r) : network.data(for:r))
    try check(response, body: bytes)
    return bytes
  }
  struct Validator {
    let etag: String?
    let modified: String?
    // Last-Modified has one-second resolution. Keep the conditional header
    // but also compare the content so two edits in that second stay distinct.
    var requiresReadback: Bool { etag == nil }

    init(response: HTTPURLResponse) {
      let tag = response.value(forHTTPHeaderField: "ETag")?.trimmingCharacters(in: .whitespaces)
      if let tag, tag.count >= 2, tag.first == "\"", tag.last == "\"",
          tag.utf8.dropFirst().dropLast().allSatisfy({ $0 == 33 || (35...126).contains($0) || $0 >= 128 }) {
        etag = tag
      } else {
        etag = nil
      }
      let date = response.value(forHTTPHeaderField: "Last-Modified")?.trimmingCharacters(in: .whitespaces)
      modified = date?.isEmpty == false ? date : nil
    }
  }
  func content(_ path: String, session: JoplinCredentials) async throws -> (Data, Validator) {
    var req = try request(
      base: session.base, token: session.sessionID, method: "GET", path: path, query: [], data: nil,
      json: false)
    req.cachePolicy = .reloadIgnoringLocalCacheData
    req.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
    let (bytes, response) = try await readSyncData(req)
    try check(response, body: bytes)
    guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
    return (bytes, Validator(response: http))
  }
  func writeItem(
    _ method: String, path: String, session: JoplinCredentials,
    data: Data?, previous: Validator?
  ) async throws {
    // Serialized items carry share_id in their content. Only .resource/
    // binaries use the URL parameter (see binaryRequest).
    var req = try request(
      base: session.base, token: session.sessionID, method: method, path: path, query: [],
      data: data, json: false)
    if let previous {
      if let tag = previous.etag {
        req.setValue(tag, forHTTPHeaderField: "If-Match")
      } else if let date = previous.modified {
        req.setValue(date, forHTTPHeaderField: "If-Unmodified-Since")
      }
    } else if method == "PUT" {
      req.setValue("*", forHTTPHeaderField: "If-None-Match")
    }
    let (bytes, response) = try await network.data(for: req)
    try check(response, body: bytes, writingItem:true)
  }
  func object(
    _ method: String, _ path: String, _ session: JoplinCredentials, query: [URLQueryItem] = [],
    payload: Object? = nil
  ) async throws -> Object {
    let raw = try await data(
      method, path, session, query: query,
      body: payload.map { try JSONSerialization.data(withJSONObject: $0) }, json: true)
    return raw.isEmpty ? [:] : try Self.obj(raw)
  }
  private func binaryRequest(
    _ method: String, name: String, session: JoplinCredentials, shareID: String = ""
  ) throws -> URLRequest {
    let query = shareID.isEmpty ? [] : [URLQueryItem(name: "share_id", value: shareID)]
    var r = try request(
      base: session.base, token: session.sessionID, method: method,
      path: Self.itemPath(name) + "/content", query: query, data: nil, json: false)
    r.cachePolicy = .reloadIgnoringLocalCacheData
    if settings.bool(forKey:"wifiOnlyAttachments") {
      r.allowsCellularAccess = false
      r.allowsExpensiveNetworkAccess = false
    }
    if method == "PUT" { r.setValue("*",forHTTPHeaderField:"If-None-Match") }
    return r
  }
  private func binaryFailure(_ error: Error, request: URLRequest) -> Error {
    if !request.allowsCellularAccess, let problem = error as? URLError,
       [.dataNotAllowed, .notConnectedToInternet, .internationalRoamingOff].contains(problem.code) {
      return JoplinFault.waitingForWifi
    }
    return error
  }
  func download(_ name: String, _ session: JoplinCredentials) async throws -> URL {
    let r = try binaryRequest("GET",name:name,session:session)
    let temporary: URL, response: URLResponse
    do { (temporary,response) = try await network.download(for:r,delegate:JoplinRedirectPolicy(meter:meter)) }
    catch { throw binaryFailure(error,request:r) }
    do { try check(response, body: Data()) } catch {
      try? FileManager.default.removeItem(at: temporary)
      throw error
    }
    return temporary
  }
  func upload(_ file: URL, name: String, session: JoplinCredentials, shareID: String) async throws {
    let r = try binaryRequest("PUT",name:name,session:session,shareID:shareID)
    do {
      let (body, response) = try await network.upload(for: r, fromFile: file, delegate: JoplinRedirectPolicy(meter: meter))
      try check(response, body: body, writingItem:true)
    } catch { throw binaryFailure(error,request:r) }
  }
}

/// A one-way flag shared with a system callback queue.
final class LockedFlag: @unchecked Sendable {
  private let lock = NSLock()
  private var value = false
  func set() { lock.withLock { value = true } }
  var isSet: Bool { lock.withLock { value } }
}
