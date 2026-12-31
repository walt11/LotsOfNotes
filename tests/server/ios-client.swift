// The iOS sync engine and store as a command-line client. Reads one JSON command
// per line and answers with one line. Used only against a disposable server.
import Foundation

@main @MainActor struct Client {
  static var store: LibraryStore!, sync: JoplinSync!, keychain: JoplinCredentials?

  static func open(_ path: String) throws {
    store = try LibraryStore(directory: URL(fileURLWithPath: path))
    let defaults = UserDefaults(suiteName: "server-tests." + UUID().uuidString)!
    sync = JoplinSync(store: store, client: JoplinServer(settings: defaults), defaults: defaults,
      stallLimit: .seconds(Double(ProcessInfo.processInfo.environment["LOTS_STALL"] ?? "") ?? 300),
      readCredentials: { keychain }, writeCredentials: { keychain = $0 }, deleteCredentials: { keychain = nil })
  }

  static func run(_ c: [String: Any]) async throws -> Any {
    let id = c["id"] as? String ?? "", text = c["text"] as? String ?? "", parent = c["parent"] as? String ?? ""
    switch c["op"] as? String {
    case "open":
      if let url = URL(string: c["url"] as? String ?? ""), let session = c["session"] as? String {
        keychain = JoplinCredentials(base: url, email: c["email"] as? String ?? "", sessionID: session, userID: c["user"] as? String ?? "")
      }
      try open(c["path"] as? String ?? "")
    case "connect":
      try await sync.connect(serverURL: c["url"] as? String ?? "", email: c["email"] as? String ?? "",
        password: c["password"] as? String ?? "", remember: c["remember"] as? Bool ?? false)
      return ["user": sync.credentials?.userID ?? "", "session": sync.credentials?.sessionID ?? ""]
    case "sync": try await sync.sync()
    case "unlock": try await sync.unlockEncryption(password: text)
    case "approve":
      guard let review = sync.deletionReview else { throw LibraryError.stale }
      try await sync.approveDeletions(review)
    case "book": return try store.createNotebook(title: text, parentID: parent.isEmpty ? nil : parent).id
    case "note": return try store.createNote(notebookID: parent, title: c["title"] as? String ?? "", body: text).id
    case "edit":
      guard let note = store.note(id: id) else { throw LibraryError.unavailable }
      _ = try store.saveNote(id: id, title: c["title"] as? String ?? note.title, body: c["text"] as? String ?? note.body,
        expectedUpdatedAt: note.updatedAt, markupLanguage: note.markupLanguage)
    case "move": try store.moveNote(id: id, to: parent)
    case "trash": try store.trashNote(id: id)
    case "restore": try store.restoreNote(id: id)
    case "empty":
      let trash = store.trashSelection(space: "personal")
      if !trash.isEmpty { try store.emptyTrash(trash) }
    case "renameBook": try store.renameNotebook(id: id, title: text)
    case "moveBook": try store.moveNotebook(id: id, parentID: parent.isEmpty ? nil : parent)
    case "trashBook": try store.trashNotebook(id: id)
    case "tag": try store.setTags(noteID: id, titles: (c["tags"] as? [String]) ?? [])
    case "pin": try store.setNotePinned(id: id, c["on"] as? Bool ?? true)
    case "star": try store.setNoteShortcut(id: id, c["on"] as? Bool ?? true)
    case "cover": try store.setNotebookCover(text, id: id)
    case "attach": return try store.attachFile(URL(fileURLWithPath: text), to: id).id
    case "fetch": return try Data(contentsOf: try await sync.fetchAttachment(id: id)).base64EncodedString()
    case "invite": try await sync.invite(notebookID: id, email: text, canWrite: c["write"] as? Bool ?? true)
    case "invitations":
      try await sync.refreshInvitations()
      return sync.invitations.count
    case "accept":
      try await sync.refreshInvitations()
      for invitation in sync.invitations { try await sync.respond(invitation: invitation, accept: true) }
    case "dump":
      let rows = store.data.items.values.map { ["id": $0.id, "type": $0.type, "title": $0.title, "body": $0.body, "fields": $0.fields] as [String: Any] }
      return ["items": rows, "waiting": store.waitingCount, "conflicts": store.syncIssues, "status": sync.status,
        "paused": sync.pausedItems, "error": sync.lastError ?? "", "pinned": store.notes.filter(\.pinned).map(\.id),
        "starred": store.notes.filter(\.shortcut).map(\.id), "covers": store.coverValues]
    default: throw LibraryError.unavailable
    }
    return true
  }

  static func main() async {
    setvbuf(stdout, nil, _IOLBF, 0)
    while let line = await Task.detached(operation: { readLine() }).value {
      var reply: [String: Any]
      do {
        let command = try JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] ?? [:]
        reply = ["value": try await run(command)]
      } catch { reply = ["error": error.localizedDescription] }
      if let data = try? JSONSerialization.data(withJSONObject: reply) { print(String(decoding: data, as: UTF8.self)) }
      else { print("{\"error\":\"unserializable reply\"}") }
    }
  }
}
