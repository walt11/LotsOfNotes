import Foundation
import Security

struct JoplinCredentials: Codable, Sendable {
  let base: URL
  let email: String
  let sessionID: String
  let userID: String
  // Joplin Server ends every session after 12 hours. The password stays in this
  // device's Keychain so the app can start a new one, as Joplin's own apps do.
  var password: String? = nil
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

private final class JoplinRedirectPolicy: NSObject, URLSessionTaskDelegate {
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
  /// The session to use in place of one that was already renewed.
  var currentSession: (@MainActor (JoplinCredentials) -> JoplinCredentials)?
  /// Replaces an expired session, or returns nil if the session is still valid.
  var renewSession: (@MainActor (JoplinCredentials) async throws -> JoplinCredentials?)?
  init(network: URLSession? = nil, settings: UserDefaults = .standard) {
    self.settings = settings
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.urlCredentialStorage = nil
    config.urlCache = nil
    config.timeoutIntervalForRequest = 40
    config.timeoutIntervalForResource = 600
    self.network =
      network
      ?? URLSession(configuration: config, delegate: JoplinRedirectPolicy(), delegateQueue: nil)
  }
  /// Same connection, with its own session renewal.
  func separate() -> JoplinServer { JoplinServer(network: network, settings: settings) }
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
    guard var parts = URLComponents(url: base, resolvingAgainstBaseURL: false) else {
      throw URLError(.badURL)
    }
    parts.path += "/" + path
    if !query.isEmpty { parts.queryItems = query }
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
  private func check(_ response: URLResponse, body: Data) throws {
    guard let status = (response as? HTTPURLResponse)?.statusCode else {
      throw URLError(.badServerResponse)
    }
    if (200..<300).contains(status) { return }
    let info = (try? Self.obj(body)) ?? [:]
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
    try check(response, body: bytes)
    let json = try Self.obj(bytes)
    guard let id = json["id"] as? String, !id.isEmpty, !id.contains(where: { $0.isNewline }),
      let user = json["user_id"] as? String, Self.safeToken(user)
    else {
      throw JoplinFault.message("The server did not return a valid Joplin session.")
    }
    return JoplinCredentials(base: base, email: email, sessionID: id, userID: user, password: password)
  }
  /// The server answers 403 for both an expired session and a refused item.
  /// Reading your own account only fails when the session is no longer valid.
  func sessionExpired(_ session: JoplinCredentials) async throws -> Bool {
    let r = try request(
      base: session.base, token: session.sessionID, method: "GET",
      path: "api/users/" + session.userID, query: [], data: nil, json: true)
    let (bytes, response) = try await network.data(for: r)
    do { try check(response, body: bytes) } catch JoplinFault.http(let status, _)
      where status == 401 || status == 403
    { return true }
    return false
  }
  private func authorized<T>(
    _ session: JoplinCredentials, _ send: (JoplinCredentials) async throws -> T
  ) async throws -> T {
    let active = await currentSession?(session) ?? session
    do { return try await send(active) } catch JoplinFault.http(let status, let code)
      where status == 401 || status == 403
    {
      guard let renewed = try await renewSession?(active) else {
        throw JoplinFault.http(status, code)
      }
      return try await send(renewed)
    }
  }
  func data(
    _ method: String, _ path: String, _ session: JoplinCredentials, query: [URLQueryItem] = [],
    body: Data? = nil, json: Bool = false
  ) async throws -> Data {
    try await authorized(session) { session in
      let r = try request(
        base: session.base, token: session.sessionID, method: method, path: path, query: query,
        data: body, json: json)
      let (bytes, response) = try await network.data(for: r)
      try check(response, body: bytes)
      return bytes
    }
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
    try await authorized(session) { session in
      var req = try request(
        base: session.base, token: session.sessionID, method: "GET", path: path, query: [],
        data: nil, json: false)
      req.cachePolicy = .reloadIgnoringLocalCacheData
      req.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
      let (bytes, response) = try await network.data(for: req)
      try check(response, body: bytes)
      guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
      return (bytes, Validator(response: http))
    }
  }
  func writeItem(
    _ method: String, path: String, session: JoplinCredentials, query: [URLQueryItem] = [],
    data: Data?, previous: Validator?
  ) async throws {
    try await authorized(session) { session in
      var req = try request(
        base: session.base, token: session.sessionID, method: method, path: path, query: query,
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
      try check(response, body: bytes)
    }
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
    try await authorized(session) { session in
      let r = try binaryRequest("GET",name:name,session:session)
      let temporary: URL, response: URLResponse
      do { (temporary,response) = try await network.download(for:r) }
      catch { throw binaryFailure(error,request:r) }
      do { try check(response, body: Data()) } catch {
        try? FileManager.default.removeItem(at: temporary)
        throw error
      }
      return temporary
    }
  }
  func upload(_ file: URL, name: String, session: JoplinCredentials, shareID: String) async throws {
    try await authorized(session) { session in
      let r = try binaryRequest("PUT",name:name,session:session,shareID:shareID)
      do {
        let (body, response) = try await network.upload(for: r, fromFile: file)
        try check(response, body: body)
      } catch { throw binaryFailure(error,request:r) }
    }
  }
}
