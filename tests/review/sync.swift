@main struct Review {
  @MainActor static func main() async throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let store = try LibraryStore(directory: root)
    let c = URLSessionConfiguration.ephemeral
    c.protocolClasses = [ProtocolFixture.self]
    let s = JoplinCredentials(
      base: URL(string: "https://sync.example.test/base")!, email: "qa", sessionID: token,
      userID: "user1")
    try store.setSyncCursor(s.account, for: "mobile-account")
    let sync = JoplinSync(
      store: store, client: JoplinServer(network: URLSession(configuration: c)),
      readCredentials: { s }, writeCredentials: { _ in })
    let folder = JoplinSyncItem(
      id: folderID, type: 2, title: "Notes", body: "", fields: ["updated_time": "1000"])
    var note = JoplinSyncItem(
      id: noteID, type: 1, title: "Fixture", body: "starting text",
      fields: ["updated_time": "1000", "parent_id": folderID, "markup_language": "2"])
    ProtocolFixture.content[folderID + ".md"] = try JoplinWire.encode(folder)
    ProtocolFixture.content[noteID + ".md"] = try JoplinWire.encode(note)
    try await sync.sync()
    try store.saveNote(id: noteID, title: note.title, body: "offline edit", expectedUpdatedAt: 1000)
    note.body = "remote edit"
    note.fields["updated_time"] = "2000"
    ProtocolFixture.content[noteID + ".md"] = try JoplinWire.encode(note)
    try await sync.sync()
    let conflict = store.notes.first { $0.isConflict }!
    precondition(conflict.readOnly)
    do { try store.saveNote(
      id: conflict.id, title: "my corrected note", body: "edited again",
      expectedUpdatedAt: conflict.updatedAt)
      fatalError("Conflict edit was accepted")
    } catch {}
    try await sync.sync()
    print(
      "conflict readOnly", conflict.readOnly, "visible", store.notes.count, "after edit",
      store.note(id: conflict.id)!.body, "outbox", store.pendingSyncItems().count, "remote copy",
      ProtocolFixture.content[conflict.id + ".md"] != nil, "status", sync.status)
    if let sample = store.note(id: noteID) {
      var task = sample
      task.body = "<ul class='joplin-checklist'><li>pending</li></ul>"
      precondition(MobileNoteText.hasToDo(task))
      print("class-only To-do detected", MobileNoteText.hasToDo(task))
    }
    store.setUnlocked(true)
    try store.setLocked(noteID: noteID, locked: true)
    try store.setTemplate(noteID: noteID, true)
    store.setUnlocked(false)
    print(
      "template after relock, original visible", store.note(id: noteID) != nil, "templates",
      store.templates.map { $0.body })
    store.setUnlocked(true)
    let div = try store.createNotebook(title: "A shared")
    try store.applySharedNotebook(id: div.id, shareID: "share-A")
    let catalog = LibraryCatalog(store: store, space: "personal")
    print("fallback share:", Selection(scope: .all).activeNotebook(catalog)?.shareID ?? "-")
    let f = root.appendingPathComponent("sample.txt")
    try Data("test".utf8).write(to: f)
    let file = try store.attachFile(f, to: noteID)
    let path = store.syncResourceURL(id: file.id)!
    try store.saveNote(
      id: noteID, title: "new", body: "<a href=\":/" + file.id + "\">example</a>",
      expectedUpdatedAt: 2000)
    for ch in store.pendingSyncItems() { try store.acknowledgeSync(token: ch.token) }
    try store.applyRemoteDeletion(id: file.id, type: 4)
    let count = await store.offloadUnusedAttachments(now: Date().addingTimeInterval(9 * 86400))
    print(
      "deleted metadata, old binary still on disk",
      FileManager.default.fileExists(atPath: path.path), "evicted", count)
    let normal = try store.createNote(notebookID: folderID, title: "Good")
    do {
      try store.createNotebook(title: "bad\nname")
      fatalError("Invalid notebook name accepted")
    } catch { print("Rejected invalid name", error.localizedDescription) }
    let invalid = JoplinSyncItem(id:LibraryStore.id(),type:2,title:"bad\nlegacy",body:"",fields:[:])
    let child = JoplinSyncItem(id:LibraryStore.id(),type:1,title:"Child",body:"",fields:["parent_id":invalid.id])
    try store.transaction { state in
      store.enqueue(invalid,in:&state)
      store.enqueue(child,in:&state)
    }
    do { try await sync.sync(); fatalError("Malformed queue reported clean") }
    catch { print("Legacy invalid item isolated",error.localizedDescription) }
    precondition(ProtocolFixture.content[invalid.id + ".md"] == nil)
    precondition(ProtocolFixture.content[child.id + ".md"] == nil)
    precondition(ProtocolFixture.content[normal.id + ".md"] != nil)
    print("valid note uploaded", true)
    for noHeader in [false, true] {
      let racing = try LibraryStore(
        directory: root.appendingPathComponent("simulate-" + String(noHeader)))
      ProtocolFixture.noValidator = noHeader
      ProtocolFixture.guardedWrites = 0
      ProtocolFixture.content[noteID + ".md"] = try JoplinWire.encode(note)
      try racing.setSyncCursor(s.account, for: "mobile-account")
      let client = JoplinSync(
        store: racing, client: JoplinServer(network: URLSession(configuration: c)),
        readCredentials: { s }, writeCredentials: { _ in })
      try await client.sync()
      try racing.saveNote(
        id: noteID, title: note.title, body: "my new change", expectedUpdatedAt: 2000)
      var competing = note
      competing.body = "other writer"
      competing.fields["updated_time"] = noHeader ? "2000" : "3000"
      if noHeader {
        ProtocolFixture.afterNextRead[noteID + ".md"] = try JoplinWire.encode(competing)
      } else {
        ProtocolFixture.race[noteID + ".md"] = try JoplinWire.encode(competing)
      }
      do { try await client.sync() } catch { print("write refused", error.localizedDescription) }
      print(
        "ETag", !noHeader, "guarded", ProtocolFixture.guardedWrites, "races remaining",
        ProtocolFixture.race.count, "status", client.status, "server body",
        try JoplinWire.parse(ProtocolFixture.content[noteID + ".md"]!, expectedID: noteID).body,
        "local bodies", racing.notes.map { $0.body })
      let persisted = try JoplinWire.parse(ProtocolFixture.content[noteID + ".md"]!, expectedID: noteID)
      precondition(persisted.body == "other writer" && racing.notes.contains {
        $0.isConflict && $0.body == "my new change"
      })
      if noHeader {
        let current = racing.note(id: noteID)!
        try racing.saveNote(id: noteID, title: current.title, body: "retry my edit",
          expectedUpdatedAt: current.updatedAt)
        ProtocolFixture.dropNextWrite.insert(noteID + ".md")
        do { try await client.sync(); fatalError("unconfirmed upload acknowledged") } catch {}
        precondition(racing.waitingCount > 0 && ProtocolFixture.dropNextWrite.isEmpty)
        try await client.sync()
        let saved = try JoplinWire.parse(ProtocolFixture.content[noteID + ".md"]!, expectedID: noteID)
        precondition(racing.waitingCount == 0 && saved.body == "retry my edit")
        print("No validator: simultaneous edit preserved, unconfirmed write retained, retry saved")
      }
    }
    ProtocolFixture.noValidator = false
    let disconnected = try LibraryStore(directory: root.appendingPathComponent("testrewind"))
    try disconnected.applyRemote(folder)
    try disconnected.applyRemote(note)
    try disconnected.saveNote(
      id: note.id, title: note.title, body: "local", expectedUpdatedAt: 2000)
    note.fields["updated_time"] = "1000"
    note.body = "restored backup"
    ProtocolFixture.content[noteID + ".md"] = try JoplinWire.encode(note)
    try disconnected.setSyncCursor("end", for: s.account)
    try disconnected.setSyncCursor(s.account, for: "mobile-account")
    let sync2 = JoplinSync(
      store: disconnected, client: JoplinServer(network: URLSession(configuration: c)),
      readCredentials: { s }, writeCredentials: { _ in })
    for _ in 0..<3 { do { try await sync2.sync(); fatalError("rollback ignored") } catch {} }
    print(
      "older remote", sync2.status, "queued", disconnected.pendingSyncItems().count, "server body",
      try JoplinWire.parse(ProtocolFixture.content[noteID + ".md"]!, expectedID: noteID).body)
    // Sharing a formerly private notebook containing a deleted note.
    let sharing = try LibraryStore(directory: root.appendingPathComponent("share"))
    let book = try sharing.createNotebook(title: "Planned share")
    let trash = try sharing.createNote(notebookID: book.id, title: "Removed before the invite")
    let asset = try sharing.attachFile(f, to: trash.id)
    try sharing.saveNote(
      id: trash.id, title: trash.title, body: "<a href=':/" + asset.id + "'>attachment</a>",
      expectedUpdatedAt: trash.updatedAt)
    try sharing.trashNote(id: trash.id)
    for change in sharing.pendingSyncItems() { try sharing.acknowledgeSync(token: change.token) }
    do { try sharing.applySharedNotebook(id: book.id, shareID: "share-A"); fatalError("trash queued") } catch {}
    let newScope = sharing.pendingSyncItems().filter { $0.item.libraryShare == "share-A" }
    print(
      "trash queued for share",
      newScope.contains { $0.item.id == trash.id && $0.item.libraryDeleted > 0 },
      "attachment queued", newScope.contains { $0.item.id == asset.id })
    // Local rename and remote move are independent operations.
    let moves = try LibraryStore(directory: root.appendingPathComponent("moves"))
    let parent = JoplinSyncItem(
      id: otherID, type: 2, title: "Parent", body: "", fields: ["updated_time": "1000"])
    try moves.applyRemote(folder)
    try moves.applyRemote(parent)
    try moves.renameNotebook(id: folderID, title: "Local title")
    var moved = folder
    moved.fields["parent_id"] = parent.id
    moved.fields["updated_time"] = "2000"
    try moves.applyRemote(moved)
    let rebased = moves.pendingSyncItems().first { $0.item.id == folder.id }?.item
    print(
      "rename rebased onto remote move", rebased?.title ?? "no queued row",
      "remote parent preserved", rebased?.libraryParent == parent.id)
    precondition(rebased?.libraryParent==parent.id)
    let fresh = try moves.createNote(notebookID:folder.id,title:"Cross device")
    try moves.setNotePinned(id:fresh.id,true)
    try moves.setNoteShortcut(id:fresh.id,true)
    try moves.saveSearch(space:"personal",query:"Cross device")
    let other=try LibraryStore(directory:root.appendingPathComponent("second"))
    try other.applySyncPage(moves.data.items.values.map{.upsert($0)},cursor:"1",account:"qa")
    precondition(other.note(id:fresh.id)?.pinned == true && other.note(id:fresh.id)?.shortcut == true && other.searches.first?.query=="Cross device")
    print("catalog settings replicated")
    let revived = try LibraryStore(directory: root.appendingPathComponent("revival"))
    try revived.applyRemote(folder)
    try revived.applyRemote(note)
    try revived.saveNote(id: note.id, title: note.title, body: "offline", expectedUpdatedAt: 1000)
    try revived.applySyncPage(
      [.remove(note.id), .remove(folder.id)], cursor: "x", account: "sample")
    precondition(revived.notes.contains{$0.isConflict})
    print(
      "after parent deleted", revived.notes.count, "visible,",
      revived.data.items.values.filter { $0.fields["is_conflict"] == "1" }.count,
      "conflict in database, history count:", revived.revisions(noteID: note.id).count)
  }
}
