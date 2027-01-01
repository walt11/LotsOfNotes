// Run with ios/Tests/run-store-tests.sh. Uses a fresh real SQLite library and real files.
import Foundation
import SQLite3

private enum TestError: Error { case failed(String) }
private func check(_ value: @autoclosure () throws -> Bool, _ message: String) throws {
  if try !value() { throw TestError.failed(message) }
}
private func rejects(_ action: () throws -> Void) throws {
  do { try action() } catch { return }
  throw TestError.failed("Expected guarded operation to throw")
}
@main struct StoreTests {
  @MainActor static func main() async throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(
      "lots-store-test-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    do {
      let path = directory.appendingPathComponent("shared-move")
      let db = try LibraryStore(directory:path)
      let home = try db.createNotebook(title:"Home")
      let a = try db.createNotebook(title:"Team A"), b = try db.createNotebook(title:"Team B")
      try db.applySharedNotebook(id:a.id,shareID:"teamA")
      try db.applySharedNotebook(id:b.id,shareID:"teamB")
      let target = db.notebooks.first { $0.id == a.id }!
      let temp = path.appendingPathComponent("test.txt")
      try "attachment".write(to:temp,atomically:true,encoding:.utf8)
      let draft = try db.createNote(notebookID:home.id,title:"Move me")
      let file = try db.attachFile(temp,to:draft.id)
      let original = try db.saveNote(id:draft.id,title:draft.title,
          body:"<p><a href=\":/\(file.id)\">test</a><code>:/\(file.id)</code></p>",expectedUpdatedAt:draft.updatedAt)
      try rejects { try db.moveNote(id:original.id,to:a.id) }
      try db.applySharePermissions(["teamA":false,"teamB":true])
      try rejects { try db.moveReviewedNote(original,to:target) }
      try db.applySharePermissions(["teamA":true,"teamB":true])
      var prior=file.id
      for destination in [a,b,home] {
        let current=db.note(id:draft.id)!
        let book=db.notebooks.first { $0.id == destination.id }!
        try db.moveReviewedNote(current,to:book)
        let moved=db.note(id:draft.id)!
        let fresh=db.resourceIDs(in:db.data.items[draft.id]!).first!
        try check(moved.notebookID==book.id && moved.shareID==book.shareID && fresh != prior &&
          moved.body.contains("<code>:/\(file.id)</code>") && db.authorizedResource(id:prior,noteID:draft.id)==nil &&
          db.authorizedResource(id:fresh,noteID:draft.id) != nil, "Move changed the wrong references")
        try check(try String(contentsOf:db.syncResourceURL(id:fresh)!,encoding:.utf8)=="attachment","Lost attachment")
        try check(db.pendingSyncItems().contains { $0.item.id == fresh && $0.item.libraryShare == book.shareID },"File not queued")
        prior=fresh
      }
      try check(try LibraryStore(directory:path).note(id:draft.id)?.notebookID==home.id,"Move did not persist")
      try rejects { try db.moveReviewedNote(original,to:target) }
      print("PASS: private to shared, between shares and back, file copies, permissions, stale review and reopen")
    }
    do {
      let folder = directory.appendingPathComponent("md-tests")
      let library = try LibraryStore(directory: folder)
      let book = try library.createNotebook(title:"Markdown QA")
      let file = folder.appendingPathComponent("Résumé.md")
      let second = folder.appendingPathComponent("Résumé.MARKDOWN")
      let source = "---\ntags: [work]\n---\n\n# Title\n\n- [x] item  \n  today 📒\n"
      try source.write(to:file, atomically:true, encoding:.utf8)
      try "\u{feff}Second".write(to:second, atomically:true, encoding:.utf8)
      let docs = try MarkdownDocument.read([file,second])
      try rejects { _ = try library.importMarkdown(docs,notebookID:book.id,expectedShare:"changed") }
      try check(library.notes.isEmpty, "Unexpected private import into a changed share")
      let notes = try library.importMarkdown(docs, notebookID:book.id, expectedShare:"")
      try check(notes.count == 2 && notes[0].id != notes[1].id &&
        notes.allSatisfy { $0.markupLanguage == 1 && $0.title == "Résumé" && $0.notebookID == book.id } &&
        notes[0].body == source && notes[1].body == "Second", "Markdown import lost content or format")
      try check(try checkPending(library, notes[0].id).item.fields["markup_language"] == "1","Wrong sync format")
      try Data([0xFF,0]).write(to:second)
      try rejects { _ = try MarkdownDocument.read([file,second]) }
      try rejects { _ = try MarkdownDocument.read([folder.appendingPathComponent("script.html")]) }
      print("PASS: Markdown multi-file import, UTF-8 validation, preserved source, duplicate titles and queued sync.")
    }
    do {
      let dir = directory.appendingPathComponent("trash-tests")
      let test = try LibraryStore(directory: dir)
      let saved = try test.createNotebook(title: "Outside")
      let kept = try test.createNote(notebookID: saved.id, title:"Keep")
      let more = try test.createSpace(title: "Elsewhere")
      try test.assignNotebook(id:saved.id,spaceID:more.id)
      let otherTrash = try test.createNote(notebookID:saved.id,title:"Other trash")
      try test.trashNote(id: otherTrash.id)
      let root = try test.createNotebook(title: "Example")
      let child = try test.createNotebook(title: "Child", parentID: root.id)
      let sample = try test.createNote(notebookID:child.id,title:"Delete")
      try test.setTags(noteID:sample.id,titles:["Example"])
      for change in test.pendingSyncItems() { try test.acknowledgeSync(token: change.token) }
      try test.trashNotebook(id:root.id)
      let old = test.trashSelection(space:"personal")
      try check(old.notes.count == 1 && old.books.count == 2, "Empty Trash counts")
      try test.restoreNotebook(id:root.id)
      try rejects { try test.emptyTrash(old) }
      try check(test.note(id:sample.id)?.deletedAt == 0, "Stale confirmation deleted a restored note")
      try test.trashNotebook(id:root.id)
      try test.setLocked(noteID:sample.id,locked:true)
      test.setUnlocked(false)
      try rejects { try test.emptyTrash(test.trashSelection(space:"personal")) }
      test.setUnlocked(true)
      try test.emptyTrash(test.trashSelection(space:"personal"))
      let reload = try LibraryStore(directory: dir)
      try check(reload.data.items[child.id] == nil && reload.data.items[root.id] == nil &&
        reload.note(id:sample.id) == nil && reload.note(id:kept.id) != nil &&
        reload.note(id:otherTrash.id)!.deletedAt > 0, "Purge must respect Trash scope and persist")
      let queue = reload.pendingSyncItems()
      try check(queue.count == 4 && queue.allSatisfy(\.deleted) && queue.first?.item.type == 6,
        "Expected deletion queue for the tag link, note and two notebooks")
      print("PASS: scoped Empty Trash, protected descendants, stale confirmation and synced deletion queue.")
    }
    do {
      let dir = directory.appendingPathComponent("move-protection")
      let test = try LibraryStore(directory: dir)
      let top = try test.createNotebook(title:"Protected")
      let inside = try test.createNotebook(title:"Nested",parentID:top.id)
      let nestedNote = try test.createNote(notebookID:inside.id,title:"Nested record")
      let dest = try test.createNotebook(title:"Destination")
      let local = try test.createNote(notebookID:top.id,title:"Local move")
      let remote = try test.createNote(notebookID:top.id,title:"Remote move")
      let orphan = try test.createNote(notebookID:top.id,title:"Reparented after deletion")
      for change in test.pendingSyncItems() { try test.acknowledgeSync(token:change.token) }
      try test.setLocked(notebookID:top.id,locked:true)
      test.setUnlocked(true)
      try test.moveNote(id:local.id,to:dest.id)
      try test.moveNotebook(id:inside.id,parentID:dest.id)
      test.setUnlocked(false)
      var moved = test.data.items[remote.id]!
      moved.fields["parent_id"] = dest.id
      moved.fields["updated_time"] = String(moved.libraryUpdated + 1)
      try test.applyRemote(moved)
      try test.applyRemoteDeletion(id:top.id,type:2)
      var reparented = test.data.items[orphan.id]!
      reparented.fields["parent_id"] = dest.id
      reparented.fields["updated_time"] = String(reparented.libraryUpdated + 1)
      try test.applyRemote(reparented)
      let reopened = try LibraryStore(directory:dir)
      try check(reopened.notes.isEmpty && reopened.visibleNotebooks.map(\.id) == [dest.id],
        "Moving a protected note or notebook must not disclose it on relock or restart")
      reopened.setUnlocked(true)
      try check(reopened.notes.count == 4 && reopened.isProtected(noteID:nestedNote.id),
        "Unlock should reveal all moved items")
      try reopened.setLocked(noteID:local.id,locked:false)
      reopened.setUnlocked(false)
      try check(reopened.notes.map(\.id) == [local.id], "Inherited lock should be removable after moving")
      print("PASS: Device protection survives local and remote moves and parent removal on a separate page.")
    }
    do {
      let test = try LibraryStore(directory:directory.appendingPathComponent("tag-sync"))
      let book = try test.createNotebook(title:"Tags")
      let row = try test.createNote(notebookID:book.id,title:"Test")
      let missingID = LibraryStore.id()
      let join = LibraryStore.newRow(6,fields:["note_id":row.id,"tag_id":missingID])
      try test.applyRemote(join)
      try test.setTags(noteID:row.id,titles:["Visible"])
      let previous = test.tagSnapshot(noteID:row.id)
      try test.applyRemote(LibraryStore.newRow(5,title:"Remote",id:missingID))
      try check(test.data.items[join.id] != nil && test.tags.count == 2, "Links must survive a delayed tag")
      try rejects { try test.setTags(noteID:row.id,titles:["Visible"],expectedTags:previous) }
      let resolved = test.tagSnapshot(noteID:row.id)
      try test.setTags(noteID:row.id,titles:["Remote","Fresh"],expectedTags:resolved)
      try rejects { try test.setTags(noteID:row.id,titles:["Updated"],expectedTags:resolved) }
      try check(test.tags.count == 2 && test.tags.contains { $0.title == "fresh" }, "Stale tag editor deleted another edit")
      print("PASS: Delayed tag metadata and concurrent tag edits survive editing.")
    }
    var store = try LibraryStore(directory: directory)
    let root = try store.createNotebook(title: "Research")
    let child = try store.createNotebook(title: "Drafts", parentID: root.id)
    let other = try store.createNotebook(title: "References")
    let space = try store.createSpace(title: "Lab")
    try store.assignNotebook(id: root.id, spaceID: space.id)
    try check(
      store.notebooks.first(where: { $0.id == child.id })?.spaceID == space.id,
      "Nested inherited space")
    try rejects { try store.moveNotebook(id: root.id, parentID: child.id) }
    let note = try store.createNote(notebookID: child.id, title: "Rich", body: "<p>Original</p>")
    let firstSend = try checkPending(store, note.id)
    let saved = try store.saveNote(
      id: note.id, title: "Rich", body: "<p><strong>Changed</strong></p>",
      expectedUpdatedAt: note.updatedAt)
    try store.acknowledgeSync(token: firstSend.token)
    try check(
      try checkPending(store, note.id).baseUpdatedAt == firstSend.item.libraryUpdated,
      "Late acknowledgement rebases a subsequent edit")
    try rejects {
      _ = try store.saveNote(
        id: note.id, title: "stale", body: "stale", expectedUpdatedAt: note.updatedAt)
    }
    try store.setTags(noteID: note.id, titles: ["Work", "Lab", "work"])
    try store.setMembership(noteID: note.id, notebookID: other.id, included: true)
    try store.setNoteShortcut(id: note.id, true)
    try store.setNotePinned(id: note.id, true)
    try store.setPreferences(.init(sort: .title, descending: false, showPreview: false))
    store = try LibraryStore(directory: directory)
    try check(
      store.note(id: note.id)?.body == saved.body
        && store.note(id: note.id)?.notebookIDs == [other.id],
      "Rich body and memberships survive reopening")
    try check(
      store.note(id: note.id)?.tagIDs.count == 2 && store.note(id: note.id)?.shortcut == true
        && store.note(id: note.id)?.pinned == true, "Tags, shortcut and pin persisted")
    try check(
      store.revisions(noteID: note.id).contains(where: { $0.body == note.body })
        && store.preferences.sort == .title, "Persistent revision and preferences")
    try store.setLocked(notebookID: root.id, locked: true)
    try check(
      store.note(id: note.id) == nil && !store.tags.contains(where: { $0.title == "work" }),
      "Parent lock hides tags and records")
    store = try LibraryStore(directory: directory)
    try check(
      store.visibleNotebooks.allSatisfy { $0.id != child.id }, "Session does not unlock on restart")
    store.setUnlocked(true)
    try store.setLocked(notebookID: root.id, locked: false)
    try store.trashNote(id: note.id)
    try store.trashNotebook(id: root.id)
    try store.restoreNotebook(id: root.id)
    try check(
      store.note(id: note.id)!.deletedAt > 0,
      "Restoring a folder does not restore an independently trashed note")
    try store.restoreNote(id: note.id)

    let file = directory.appendingPathComponent("diagram.txt")
    try Data("an offline file".utf8).write(to: file)
    let attachment = try store.attachFile(file, to: note.id)
    try check(
      store.localResourceURL(id: attachment.id, noteID: note.id) != nil
        && !store.pendingSyncItems().contains { $0.item.id == attachment.id },
      "Picked resource is available in editor before publishing")
    var current = store.note(id: note.id)!
    let body = "<p><a href=\":/" + attachment.id + "\">diagram</a></p>"
    current = try store.saveNote(
      id: current.id, title: current.title, body: body, expectedUpdatedAt: current.updatedAt)
    try check(
      store.pendingSyncItems().contains { $0.item.id == attachment.id },
      "Saved attachment queues with its note")
    try check(
      store.localResourceURL(id: attachment.id, noteID: current.id) != nil,
      "Committed resource remains available")
    let spoof = try store.createNote(
      notebookID: other.id, title: "Code",
      body: "<code><a href=\":/" + attachment.id + "\">example</a></code><a title=' href=\":/"
        + attachment.id + "\" ' href='https://example.com'>web</a>")
    try check(
      store.resource(id: attachment.id, noteID: spoof.id) == nil,
      "Only genuine references authorize bytes")
    try store.setTemplate(noteID: note.id, true)
    let template = store.templates.first!
    let fromTemplate = try store.createFromTemplate(id: template.id, notebookID: other.id)
    try check(
      fromTemplate.id != template.id && fromTemplate.body == current.body,
      "Template copy preserves rich body")
    for entry in store.pendingSyncItems() { try store.acknowledgeSync(token: entry.token) }
    _ = try store.checkpoint(noteID: note.id)
    let remote = JoplinSyncItem(
      id: note.id, type: 1, title: "Server", body: "<p>Remote</p>",
      fields: [
        "updated_time": String(current.updatedAt + 100000), "parent_id": child.id,
        "markup_language": "2",
      ])
    _ = try store.saveNote(
      id: current.id, title: "Mine", body: "my unsent edit", expectedUpdatedAt: current.updatedAt)
    try store.applyRemote(remote)
    try check(
      store.note(id: note.id)?.body == remote.body
        && store.notes.contains { $0.isConflict && $0.body == "my unsent edit" },
      "Divergent note retains both versions")
    try store.applyRemote(remote)
    try check(
      store.notes.filter(\.isConflict).count == 1, "Repeating an inbound delta is idempotent")
    let conflict = store.notes.first(where: \.isConflict)!
    try store.trashNote(id:conflict.id)
    try check(store.syncIssues == 0 && store.note(id:note.id)?.body == remote.body,
      "Only the local conflict should move to Trash")
    try store.restoreNote(id:conflict.id)
    try check(store.syncIssues == 1 && store.note(id:conflict.id)?.body == "my unsent edit" &&
      !store.pendingSyncItems().contains(where: { $0.item.id == conflict.id }), "Conflict recovery must stay local")
    let old = store.revisions(noteID: note.id).first(where: { $0.body == current.body })!
    let restored = try store.restoreRevision(
      id: old.id, noteID: note.id, expectedUpdatedAt: remote.libraryUpdated)
    try check(restored.body == current.body, "Real history restore")
    let sharedID = UUID().uuidString
    try store.applySharedNotebook(id: other.id, shareID: sharedID)
    try store.applySharePermissions([sharedID: false])
    try check(store.note(id: fromTemplate.id)?.readOnly == true, "Read-only grant")
    try rejects { _ = try store.createNote(notebookID: other.id, title: "Unauthorized") }
    try rejects { try store.setMembership(noteID: note.id, notebookID: other.id, included: true) }
    try store.applySharePermissions([sharedID: true], owned: [])
    try rejects { try store.applySharedNotebook(id: other.id, shareID: "") }
    try store.applySharePermissions([:])
    try check(store.note(id: fromTemplate.id) == nil, "Revocation hides local shared content")
    try store.applySharePermissions([sharedID: true], owned: [sharedID])
    try store.applySharedNotebook(id: other.id, shareID: "")
    try check(
      store.note(id: fromTemplate.id)?.shareID.isEmpty == true, "Only owner can detach a notebook")
    let capture = LibraryStore.id()
    let blob = LibraryStore.id()
    let captured = try store.importCapturedNote(
      sourceID: capture, title: "Capture", body: "<p>Hello</p>",
      attachments: [(blob, file, "test.txt")])
    try check(
      captured.id == capture && store.localResourceURL(id: blob, noteID: capture) != nil,
      "Stable native capture and resource identity")
    store = try LibraryStore(directory: directory)
    _ = try store.importCapturedNote(
      sourceID: capture, title: "Capture", body: "<p>Hello</p>",
      attachments: [(blob, file, "test.txt")])
    try check(
      store.visibleNotes.filter { $0.id == capture }.count == 1,
      "Capture acknowledgement survives relaunch")
    let legacy = LibraryStore.newRow(
      1, title: "Stock Markdown", body: "[Diagram][ref]\n\n[ref]: :/" + blob,
      fields: ["parent_id": root.id, "markup_language": "1"])
    try store.applyRemote(legacy)
    try check(
      store.resource(id: blob, noteID: legacy.id) != nil,
      "Reference-style Markdown links use the editor's bundled parser")
    var codeOnly = legacy
    codeOnly.body =
      "`[diagram](:/" + blob + ")`\n\n<!-- [diagram](:/" + blob + ") -->\n\ngarbage](:/" + blob
      + ")"
    codeOnly.fields["updated_time"] = String(legacy.libraryUpdated + 1)
    try store.applyRemote(codeOnly)
    try check(
      store.resource(id: blob, noteID: legacy.id) == nil,
      "Literal Markdown and code examples do not grant file access")
    let peer = try LibraryStore(directory: directory)
    let oldCapture = peer.note(id: capture)!
    _ = try store.saveNote(
      id: capture, title: "First scene", body: oldCapture.body,
      expectedUpdatedAt: oldCapture.updatedAt)
    try rejects {
      _ = try peer.saveNote(
        id: capture, title: "Stale second scene", body: "stale",
        expectedUpdatedAt: oldCapture.updatedAt)
    }
    try check(
      peer.note(id: capture)?.title == "First scene",
      "A stale scene reloads the winning durable version")
    let missing = LibraryStore.newRow(
      4, title: "Encrypted.txt",
      fields: [
        "size": "15", "mime": "text/plain",
        "file_extension": "txt", "blob_updated_time": "123", "encryption_blob_encrypted": "1",
      ])
    let inbound = LibraryStore.newRow(
      1, title: "Remote file", body: "<img src=\":/" + missing.id + "\">",
      fields: ["parent_id": root.id, "markup_language": "2"])
    try store.applySyncPage(
      [.upsert(missing), .upsert(inbound)], cursor: "delta-1", account: "server/u")
    try check(
      store.canFetchResource(id: missing.id)
        && store.localResourceURL(id: missing.id, noteID: inbound.id) == nil,
      "Inbound encrypted metadata permits explicit download without creating local bytes")
    store.setApplicationLocked(true)
    try check(
      store.visibleNotes.isEmpty && store.templates.isEmpty
        && !store.canFetchResource(id: missing.id), "App lock hides notes and resources")
    try rejects { try store.storeDownloadedResource(missing, source: file) }
    try rejects {
      _ = try store.importCapturedNote(
        sourceID: LibraryStore.id(), title: "Locked", body: "", attachments: [])
    }
    store.setApplicationLocked(false)
    try store.storeDownloadedResource(missing, source: file)
    try check(
      store.localResourceURL(id: missing.id, noteID: inbound.id) != nil,
      "Verified decrypted bytes are cached for offline reads")
    let broken = JoplinSyncItem(id: "invalid", type: 1, title: "", body: "", fields: [:])
    try rejects {
      try store.applySyncPage(
        [.remove(inbound.id), .upsert(broken)], cursor: "broken", account: "server/u")
    }
    try check(
      store.syncCursor(for: "server/u") == "delta-1" && store.note(id: inbound.id) != nil,
      "A failed page rolls back items and cursor")
    try store.setSyncCursor("delta-2", for: "server/u")
    try check(
      try LibraryStore(directory: directory).syncCursor(for: "server/u") == "delta-2",
      "Delta cursor survives relaunch")
    // A SQLite write failure rolls back both the note and outbox and never publishes a phantom edit.
    var external: OpaquePointer?
    try check(
      sqlite3_open(directory.appendingPathComponent("library.sqlite3").path, &external)
        == SQLITE_OK, "Open SQLite fixture")
    defer { sqlite3_close(external) }
    try check(
      sqlite3_exec(
        external,
        "CREATE TRIGGER simulate_disk_error BEFORE INSERT ON records WHEN NEW.collection='items' BEGIN SELECT RAISE(ABORT,'simulated write failure'); END",
        nil, nil, nil) == SQLITE_OK, "Install failure fixture")
    store = try LibraryStore(directory: directory)
    let size = store.pendingSyncItems().count
    try rejects { _ = try store.createNote(notebookID: child.id, title: "Must roll back") }
    try check(
      !store.notes.contains { $0.title == "Must roll back" }
        && size == store.pendingSyncItems().count, "Failed commit preserves prior state")
    let failedCapture = LibraryStore.id()
    let failedBlob = LibraryStore.id()
    try rejects {
      _ = try store.importCapturedNote(
        sourceID: failedCapture, title: "Interrupted", body: "",
        attachments: [(failedBlob, file, "note.txt")])
    }
    let names = try FileManager.default.contentsOfDirectory(atPath: store.resourceDirectory.path)
    try check(
      !store.hasImportedCapture(failedCapture)
        && !names.contains(where: { $0.hasPrefix(failedBlob) }),
      "A failed capture leaves no receipt or partial files")
    try await attachmentCacheChecks(directory.appendingPathComponent("cache-checks"))
    print(
      "PASS: SQLite reopen, atomic journal/rollback, concurrent edits and sync conflicts, history, local locks, shared access, capture deduplication, tags, spaces, memberships, templates, and safe attachment access."
    )
  }
  @MainActor private static func attachmentCacheChecks(_ directory: URL) async throws {
    do {
      let folder = directory.appendingPathComponent("md-tests")
      let library = try LibraryStore(directory: folder)
      let book = try library.createNotebook(title:"Markdown QA")
      let file = folder.appendingPathComponent("Résumé.md")
      let second = folder.appendingPathComponent("Résumé.MARKDOWN")
      let source = "---\ntags: [work]\n---\n\n# Title\n\n- [x] item  \n  today 📒\n"
      try source.write(to:file, atomically:true, encoding:.utf8)
      try "\u{feff}Second".write(to:second, atomically:true, encoding:.utf8)
      let docs = try MarkdownDocument.read([file,second])
      try rejects { _ = try library.importMarkdown(docs,notebookID:book.id,expectedShare:"changed") }
      try check(library.notes.isEmpty, "Unexpected private import into a changed share")
      let notes = try library.importMarkdown(docs, notebookID:book.id, expectedShare:"")
      try check(notes.count == 2 && notes[0].id != notes[1].id &&
        notes.allSatisfy { $0.markupLanguage == 1 && $0.title == "Résumé" && $0.notebookID == book.id } &&
        notes[0].body == source && notes[1].body == "Second", "Markdown import lost content or format")
      try check(try checkPending(library, notes[0].id).item.fields["markup_language"] == "1","Wrong sync format")
      try Data([0xFF,0]).write(to:second)
      try rejects { _ = try MarkdownDocument.read([file,second]) }
      try rejects { _ = try MarkdownDocument.read([folder.appendingPathComponent("script.html")]) }
      print("PASS: Markdown multi-file import, UTF-8 validation, preserved source, duplicate titles and queued sync.")
    }
    var store = try LibraryStore(directory: directory)
    let notebook = try store.createNotebook(title: "Files")
    let remote = LibraryStore.newRow(4, title: "Remote.txt", fields: [
      "mime": "text/plain", "size": "4", "blob_updated_time": "12", "file_extension": "txt"
    ])
    let note = try store.createNote(notebookID: notebook.id, title: "Attachment cache",
      body: "<a href=':/" + remote.id + "'>Remote</a>")
    let file = directory.appendingPathComponent("test.txt")
    try Data("test".utf8).write(to: file)
    try store.applyRemote(remote)
    try store.storeDownloadedResource(remote, source: file)
    let url = try unwrapFile(store.syncResourceURL(id: remote.id))
    func makeOld(_ url: URL) throws {
      try FileManager.default.setAttributes([.modificationDate: Date(timeIntervalSinceNow: -8 * 86400)], ofItemAtPath: url.path)
    }
    let staged = try store.attachFile(file, to: note.id)
    let pending = try store.attachFile(file, to: note.id)
    _ = try store.saveNote(id: note.id, title: note.title, body: note.body + "<a href=':/" + pending.id + "'>Pending</a>",
      expectedUpdatedAt: note.updatedAt)
    try makeOld(try unwrapFile(store.syncResourceURL(id: staged.id)))
    try makeOld(try unwrapFile(store.syncResourceURL(id: pending.id)))
    try makeOld(url)
    let viewer = UUID()
    store.showAttachments(in: note.id, viewer: viewer)
    try makeOld(url)
    var removed = await store.offloadUnusedAttachments()
    try check(removed == 0, "An attachment in an open note stays cached")
    store.showAttachments(in: nil, viewer: viewer)
    removed = await store.offloadUnusedAttachments()
    try check(removed == 0, "Closing a note starts a fresh retention period")
    let originalQueue = Set(store.pendingSyncItems().map(\.token))
    try makeOld(url)
    store = try LibraryStore(directory: directory)
    removed = await store.offloadUnusedAttachments()
    try check(removed == 1 && store.syncResourceURL(id: remote.id) == nil,
      "A reopened library offloads a synced file after seven unused days")
    try check(store.syncResourceURL(id: pending.id) != nil && store.syncResourceURL(id: staged.id) != nil,
      "Background cleanup preserves staged files and pending uploads")
    try check(store.resource(id: remote.id, noteID: note.id) != nil
      && Set(store.pendingSyncItems().map(\.token)) == originalQueue, "Offloading leaves the note, metadata and sync queue intact")
    var wrong = remote
    wrong.fields["blob_updated_time"] = "13"
    try rejects { try store.storeDownloadedResource(wrong, source: file) }
    try store.storeDownloadedResource(remote, source: file)
    try check(try Data(contentsOf: unwrapFile(store.localResourceURL(id: remote.id, noteID: note.id))) == Data("test".utf8),
      "A matching re-download restores offline access")
    try store.acknowledgeSync(token: checkPending(store, pending.id).token)
    try makeOld(try unwrapFile(store.syncResourceURL(id: pending.id)))
    removed = await store.offloadUnusedAttachments()
    try check(removed == 1 && store.syncResourceURL(id: pending.id) == nil,
      "An uploaded original becomes eligible only after sync acknowledges it")
    print("PASS: persisted attachment expiry, active-note protection, pending and staged files, safe re-download, and acknowledged uploads")
  }
  private static func unwrapFile(_ url: URL?) throws -> URL {
    guard let url else { throw TestError.failed("Expected a local attachment") }
    return url
  }
  @MainActor private static func checkPending(_ store: LibraryStore, _ id: String) throws
    -> LibrarySyncChange
  {
    guard let change = store.pendingSyncItems().first(where: { $0.item.id == id }) else {
      throw TestError.failed("Missing outbox change")
    }
    return change
  }
}
