import Foundation

// Display the exact grant represented in the server response. The serializer
// treats omitted write access conservatively for editing, but omission is not a
// statement that the owner sent a view-only invitation.
enum NotebookAccess: Equatable {
  case edit, view, unavailable, unknown
  var label: String {
    switch self {
    case .edit: return "Can edit"
    case .view: return "Can view"
    case .unavailable: return "No read access"
    case .unknown: return "Access not reported by server"
    }
  }
  static func bit(_ value: Any?) -> Bool? {
    guard let text = (value as? NSNumber)?.stringValue ?? value as? String else { return nil }
    return text == "1" ? true : text == "0" ? false : nil
  }
  init(_ response: [String:Any]) {
    if let read = response["can_read"] {
      guard let allowed = Self.bit(read) else { self = .unknown; return }
      if !allowed { self = .unavailable; return }
    }
    guard let write = Self.bit(response["can_write"]) else { self = .unknown; return }
    self = write ? .edit : .view
  }
}

struct JoplinInvitation: Identifiable, Equatable {
  let id, notebookTitle, sender: String
  let status: Int
  let access: NotebookAccess
  let encrypted: Bool
  let shareID: String
}
struct JoplinMember: Identifiable, Equatable {
  let id, email: String
  let status: Int
  let access: NotebookAccess
  var canWrite: Bool { access == .edit }
}

extension JoplinSync {
  typealias Object = JoplinServer.Object
  private func pageItems(_ path: String, session: JoplinCredentials, query: [URLQueryItem] = [])
    async throws -> [Object]
  {
    var items = [Object]()
    var cursor: String?
    var encountered = Set<String>()
    repeat {
      let page = try await client.object(
        "GET", path, session,
        query: query + (cursor.map { [URLQueryItem(name: "cursor", value: $0)] } ?? []))
      guard let rows = page["items"] as? [Object] else {
        throw JoplinFault.message("Invalid response for notebook access.")
      }
      items += rows
      guard JoplinServer.flag(page["has_more"]) else { return items }
      guard let next = page["cursor"] as? String, encountered.insert(next).inserted else {
        throw JoplinFault.message("Invalid notebook access cursor.")
      }
      cursor = next
    } while !Task.isCancelled
    throw CancellationError()
  }
  private func isEncryptedShare(_ share: Object, invitation: Object? = nil) -> Bool {
    if let key = share["master_key_id"] as? String, !key.isEmpty { return true }
    if let value = invitation?["master_key"] {
      if let s = value as? String { return !s.isEmpty && s != "null" }
      return !(value is NSNull)
    }
    return false
  }
  func refreshPermissions(_ session: JoplinCredentials) async throws {
    let shares = try await pageItems("api/shares", session: session)
    let invites = try await pageItems("api/share_users", session: session)
    var owners = [String: String]()
    var permissions = [String: Bool]()
    var encrypted = Set<String>()
    var inbox = [JoplinInvitation]()
    for row in shares where JoplinServer.number(row["type"]) == 3 {
      guard let id = row["id"] as? String, JoplinServer.safeToken(id),
        let folder = row["folder_id"] as? String, JoplinWire.validID(folder)
      else { continue }
      let owner = (row["user"] as? Object)?["id"] as? String ?? row["user_id"] as? String
      if owner == session.userID {
        owners[folder] = id
        permissions[id] = true
      }
      if isEncryptedShare(row) { encrypted.insert(id) }
    }
    for row in invites {
      guard let share = row["share"] as? Object, let shareID = share["id"] as? String,
        JoplinServer.safeToken(shareID),
        let id = row["id"] as? String, JoplinServer.safeToken(id)
      else { continue }
      let status = JoplinServer.number(row["status"])
      let hasKey = isEncryptedShare(share, invitation: row)
      if hasKey { encrypted.insert(shareID) }
      // Use the same strict grant bits as the role shown on screen.
      let write = NotebookAccess.bit(row["can_write"]) == true
      let read = row["can_read"] == nil || NotebookAccess.bit(row["can_read"]) == true
      if status == 1 && read { permissions[shareID] = write && !hasKey }
      let sender = share["user"] as? Object ?? [:]
      let notebook = share["folder"] as? Object
      inbox.append(
        JoplinInvitation(
          id: id,
          notebookTitle: [notebook?["title"], share["folder_title"]].compactMap { $0 as? String }
            .first { !$0.isEmpty } ?? "Notebook name unavailable",
          sender: [sender["email"], sender["full_name"]].compactMap { $0 as? String }
            .first { !$0.isEmpty } ?? "Sender unavailable",
          status: status, access: NotebookAccess(row), encrypted: hasKey, shareID: shareID))
    }
    // This app encrypts personal notes only, so it never uploads to a shared
    // notebook while encryption is on. Show those notebooks as view-only rather
    // than accepting edits that cannot be sent. Use the durable marker because
    // invitations can refresh before this launch has read the server's settings.
    if encryptionEnabled || store.syncCursor(for: "e2ee-enabled|" + session.account) == "1" {
      permissions = permissions.mapValues { _ in false }
    }
    // Missing grants stay absent. An accepted read-only grant remains visible.
    try store.applySharePermissions(
      permissions.filter { !encrypted.contains($0.key) }, owned: Set(owners.values))
    writableShares = permissions
    ownedShares = owners
    encryptedShares = encrypted
    invitations = inbox.filter { $0.status == 0 }
    let user = try await client.object("GET", "api/users/" + session.userID, session)
    sharePermissionOptions = NotebookAccess.bit(user["can_use_share_permissions"])
  }
  func checkMoveAccess(from source:String, to destination:String) async throws {
    let session = try requireSession()
    try await requireShareSupport(session)
    try await refreshPermissions(session)
    for id in [source,destination] where !id.isEmpty {
      guard writableShares[id] == true, !encryptedShares.contains(id) else {
        throw JoplinFault.message("You need edit access to both notebooks to move this note.")
      }
    }
  }
  func refreshInvitations() async throws {
    let session = try requireSession()
    try await refreshPermissions(session)
  }
  private func requireShareSupport(_ session: JoplinCredentials) async throws {
    try await checkTarget(session)
    guard !encryptionEnabled else {
      throw JoplinFault.message(
        "Manage sharing and public links for encrypted notebooks in an E2EE-capable Joplin client.")
    }
  }
  private func ownerShare(_ notebookID: String, _ session: JoplinCredentials) async throws -> String
  {
    guard JoplinWire.validID(notebookID) else {
      throw JoplinFault.message("Invalid notebook identifier.")
    }
    try await requireShareSupport(session)
    try await refreshPermissions(session)
    guard let id = ownedShares[notebookID], !encryptedShares.contains(id) else {
      throw JoplinFault.message("Only the owner can manage this notebook's sharing.")
    }
    return id
  }
  func invite(notebookID: String, email: String, canWrite: Bool, verifyScope: (() throws -> Void)? = nil) async throws {
    guard JoplinWire.validID(notebookID),
      !email.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    else { throw JoplinFault.message("Choose a notebook and enter the recipient's email.") }
    let session = try requireSession()
    try await sync()
    try await requireShareSupport(session)
    try await refreshPermissions(session)
    guard canWrite || canSetSharePermissions else {
      throw JoplinFault.message("This account does not support view-only invitations.")
    }
    let key = detachmentKey(notebookID, session)
    if store.syncCursor(for: key) != nil {
      guard ownedShares[notebookID] == nil else {
        throw JoplinFault.message("Finish stopping the previous share before inviting someone.")
      }
      // The server accepted DELETE, but its response was lost. The fresh
      // authenticated ownership list above confirms the share is gone.
      try store.setSyncCursor(nil, for: key)
    }
    try verifyScope?()
    let reviewed = try store.shareTransitionItems(notebookID:notebookID)
    let members = Set(reviewed.filter { $0.type != 4 }.map(\.id))
    let shareID: String
    if let existing = ownedShares[notebookID] {
      shareID = existing
    } else {
      let raw = try await client.data(
        "GET", JoplinServer.itemPath(notebookID + ".md") + "/content", session)
      let folder = try JoplinWire.parse(raw, expectedID: notebookID)
      guard folder.type == 2, folder.fields["share_id", default: ""].isEmpty,
        folder.fields["parent_id", default: ""].isEmpty,
        folder.fields["encryption_applied"] != "1",
        folder.fields["deleted_time", default: "0"] == "0"
      else {
        throw JoplinFault.message("Choose a top-level notebook you own to share.")
      }
      _ = try store.uncachedSharedCopySources(notebookID:notebookID,destinationShareID:"preflight")
      let created = try await client.object(
        "POST", "api/shares", session, payload: ["folder_id": notebookID, "master_key_id": ""])
      guard let id = created["id"] as? String, JoplinServer.safeToken(id),
        !isEncryptedShare(created)
      else { throw JoplinFault.message("The server could not create a compatible notebook share.") }
      shareID = id
    }
    guard !encryptedShares.contains(shareID) else {
      throw JoplinFault.message(
        "Manage this encrypted notebook using an E2EE-capable Joplin client.")
    }
    // This also resumes propagation after a failed or interrupted first invitation.
    try await prepareSharedResources(notebookID, destination: shareID)
    try verifyScope?()
    guard reviewed == (try store.shareTransitionItems(notebookID:notebookID)) else {
      throw JoplinFault.message("The notebook changed. Review its contents again.")
    }
    try store.applySharedNotebook(id: notebookID, shareID: shareID)
    let staged = try store.shareTransitionItems(notebookID:notebookID)
    try await sync()
    guard try await ownerShare(notebookID,session) == shareID,
      try store.shareTransitionItems(notebookID:notebookID) == staged else {
      throw JoplinFault.message("The notebook changed. Review its contents again.")
    }
    try await verifiedTree(notebookID,destination:shareID,expected:members,session:session)
    // Ownership checks refresh capabilities. Never silently upgrade a view
    // invitation to a server-default editing grant when that capability changes.
    guard canWrite || canSetSharePermissions else {
      throw JoplinFault.message("Access options changed. Review this invitation again.")
    }
    var payload: Object = [
      "email": email.trimmingCharacters(in: .whitespacesAndNewlines), "master_key": "null",
    ]
    if canSetSharePermissions {
      payload["can_write"] = canWrite ? 1 : 0
      payload["can_read"] = 1
    }
    _ = try await client.object(
      "POST", "api/shares/" + shareID + "/users", session, payload: payload)
  }
  private func prepareSharedResources(_ notebookID: String, destination: String) async throws {
    // Cloning one file across two permission boundaries needs original bytes.
    for id in try store.uncachedSharedCopySources(
      notebookID: notebookID, destinationShareID: destination)
    {
      _ = try await fetchAttachment(id: id)
    }
  }
  func members(notebookID: String) async throws -> [JoplinMember] {
    let session = try requireSession()
    let id = try await ownerShare(notebookID, session)
    return try await pageItems("api/shares/" + id + "/users", session: session).compactMap { row in
      guard let id = row["id"] as? String, JoplinServer.safeToken(id),
        let user = row["user"] as? Object
      else { return nil }
      return JoplinMember(
        id: id, email: user["email"] as? String ?? "", status: JoplinServer.number(row["status"]),
        access: NotebookAccess(row))
    }
  }
  func removeMember(id: String, notebookID: String) async throws {
    let session = try requireSession()
    guard try await members(notebookID: notebookID).contains(where: { $0.id == id }) else {
      throw JoplinFault.message("The member is no longer listed for this notebook.")
    }
    _ = try await client.data("DELETE", "api/share_users/" + id, session)
  }
  func setMember(id: String, notebookID: String, canWrite: Bool) async throws {
    let session = try requireSession()
    guard try await members(notebookID: notebookID).contains(where: { $0.id == id }),
      canSetSharePermissions
    else { throw JoplinFault.message("This member's access cannot be changed with this account.") }
    _ = try await client.object(
      "PATCH", "api/share_users/" + id, session,
      payload: ["can_read": 1, "can_write": canWrite ? 1 : 0])
  }
  // Only stable identifiers are persisted. A lock or permission change must
  // block access to note bodies even while a transition is waiting to resume.
  private struct Detachment: Codable {
    let share: String
    let members: Set<String>
  }

  private func detachmentKey(_ notebookID: String, _ session: JoplinCredentials) -> String {
    "detaching|" + session.account + "|" + notebookID
  }

  private func verifiedTree(
    _ notebookID: String, destination: String, expected: Set<String>, session: JoplinCredentials
  ) async throws {
    let tree = try store.shareTransitionItems(notebookID: notebookID)
    let ids = Set(tree.map(\.id))
    guard expected.isSubset(of: ids),
      !store.pendingSyncItems().contains(where: { ids.contains($0.item.id) })
    else {
      throw JoplinFault.message("The notebook changed or is still waiting to sync. Check the changes before continuing.")
    }
    for item in tree {
      try Task.checkCancellation()
      guard item.libraryShare == destination,
        let remote = try await remoteItem(item.id, session),
        remote.libraryShare == destination, item.matchesRemote(remote)
      else {
        throw JoplinFault.message("A note or attachment is still changing. Sync the notebook and try again.")
      }
    }
    guard try store.shareTransitionItems(notebookID: notebookID) == tree else {
      throw JoplinFault.message("The notebook changed during review. Check its contents again.")
    }
  }

  func stopSharing(notebookID: String) async throws {
    let session = try requireSession()
    guard JoplinWire.validID(notebookID) else { throw LibraryError.invalidID }
    let key = detachmentKey(notebookID, session)
    let saved = try store.syncCursor(for: key).map {
      try JSONDecoder().decode(Detachment.self, from: Data($0.utf8))
    }
    // Drain any unfinished branch first. A prior retry might have detached
    // only the root. Never use that alone as permission to delete a share.
    try await sync()
    try await requireShareSupport(session)
    if saved != nil, ownedShares[notebookID] == nil {
      // The server can accept DELETE and lose the response before we clear
      // the local marker. A fresh authenticated list confirms the outcome.
      try store.setSyncCursor(nil, for: key)
      return
    }
    let id = try await ownerShare(notebookID, session)
    guard saved == nil || saved?.share == id else {
      throw JoplinFault.message("This is a different share. Review the notebook owner and members again.")
    }
    let tree = try store.shareTransitionItems(notebookID: notebookID)
    let members = Set(tree.filter { $0.type != 4 }.map(\.id))
    let transition = saved ?? Detachment(share: id, members: members)
    guard transition.members.isSubset(of: members) else {
      throw JoplinFault.message("A notebook member moved or was removed. Check the notebook before stopping sharing.")
    }
    guard let root = try await remoteItem(notebookID, session), root.type == 2,
      root.libraryShare == id || root.libraryShare.isEmpty else { throw LibraryError.scope }
    if root.libraryShare == id {
      try await prepareSharedResources(notebookID, destination: "")
    }
    guard try store.shareTransitionItems(notebookID: notebookID) == tree else {
      throw JoplinFault.message("The notebook changed during preparation. Review its contents again.")
    }
    if saved == nil {
      let encoded = try JSONEncoder().encode(transition)
      try store.setSyncCursor(String(decoding: encoded, as: UTF8.self), for: key)
    }
    if root.libraryShare == id {
      try store.applySharedNotebook(id: notebookID, shareID: "")
      try await sync()
    }
    guard try await ownerShare(notebookID, session) == id else { throw LibraryError.scope }
    try await verifiedTree(notebookID, destination: "", expected: transition.members, session: session)
    _ = try await client.data("DELETE", "api/shares/" + id, session)
    try await refreshPermissions(session)
    guard ownedShares[notebookID] != id else {
      throw JoplinFault.message("The server has not confirmed that sharing stopped. Retry from Sharing.")
    }
    try store.setSyncCursor(nil, for: key)
  }
  func respond(invitation: JoplinInvitation, accept: Bool) async throws {
    let session = try requireSession()
    try await requireShareSupport(session)
    try await refreshPermissions(session)
    guard let current = invitations.first(where: { $0.id == invitation.id }) else {
      throw JoplinFault.message("This invitation is no longer pending.")
    }
    guard current == invitation else {
      throw JoplinFault.message("The invitation changed. Refresh and review it again.")
    }
    if accept && current.encrypted {
      throw JoplinFault.message(
        "Accept this encrypted invitation in an E2EE-capable Joplin client.")
    }
    _ = try await client.object(
      "PATCH", "api/share_users/" + current.id, session, payload: ["status": accept ? 1 : 2])
    try await sync()
  }
  private func publishedShares(_ noteID: String, _ session: JoplinCredentials) async throws
    -> [String]
  {
    guard JoplinWire.validID(noteID) else { throw JoplinFault.message("Invalid note identifier.") }
    return try await pageItems(
      "api/shares", session: session, query: [URLQueryItem(name: "item", value: noteID)]
    ).compactMap { row in
      guard JoplinServer.number(row["type"]) == 1, row["note_id"] as? String == noteID,
        let id = row["id"] as? String, JoplinServer.safeToken(id)
      else { return nil }
      return id
    }
  }
  func publish(noteID: String) async throws -> URL {
    let session = try requireSession()
    try await requireShareSupport(session)
    try await sync()
    guard JoplinWire.validID(noteID) else { throw JoplinFault.message("Invalid note identifier.") }
    let raw = try await client.data(
      "GET", JoplinServer.itemPath(noteID + ".md") + "/content", session)
    let note = try JoplinWire.parse(raw, expectedID: noteID)
    let share = note.fields["share_id", default: ""]
    guard note.type == 1, note.fields["is_locked"] != "1", note.fields["encryption_applied"] != "1",
      note.fields["encryption_cipher_text", default: ""].isEmpty,
      note.fields["deleted_time", default: "0"] == "0",
      share.isEmpty || (ownedShares.values.contains(share) && !encryptedShares.contains(share))
    else {
      throw JoplinFault.message("Choose an unlocked note you own to publish.")
    }
    let shares = try await publishedShares(noteID, session)
    let id: String
    if let existing = shares.first {
      id = existing
    } else {
      let created = try await client.object(
        "POST", "api/shares", session, payload: ["note_id": noteID, "recursive": 0])
      guard let token = created["id"] as? String, JoplinServer.safeToken(token) else {
        throw JoplinFault.message("The server did not return a public link.")
      }
      id = token
    }
    return session.base.appendingPathComponent("shares").appendingPathComponent(id)
  }
  func stopPublishing(noteID: String) async throws {
    let session = try requireSession()
    for id in try await publishedShares(noteID, session) {
      _ = try await client.data("DELETE", "api/shares/" + id, session)
    }
  }
}
