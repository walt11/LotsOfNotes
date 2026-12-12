import Foundation
import SQLite3

private enum CheckError: Error { case failed(String) }
private func require(_ success: @autoclosure () throws -> Bool, _ name: String) throws {
  if try !success() { throw CheckError.failed(name) }
}
private func rejects(_ work: () throws -> Void) throws {
  do { try work() } catch { return }
  throw CheckError.failed("Expected rejection")
}

@main struct LibraryBatchChecks {
  @MainActor static func main() async throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(
      "lots-batch-" + UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    var store = try LibraryStore(directory: directory)
    let book = try store.createNotebook(title: "Studio")
    let other = try store.createNotebook(title: "Collection")
    let first = try store.createNote(
      notebookID: book.id, title: "First & <heading>", body: "<p>Draft</p>")
    let second = try store.createNote(
      notebookID: book.id, title: "Second", body: "<table><tr><td>Olá</td></tr></table>")
    let third = try store.createNote(notebookID: other.id, title: "Third", body: "<p>Other</p>")
    try store.setMembership(noteID: third.id, notebookID: book.id, included: true)
    try store.setNotePinned(id: second.id, true)
    let order = [second.id, third.id, first.id]
    try store.arrangeNotes(notebookID: book.id, orderedIDs: order, previousOrder: nil)
    try require(
      store.manualOrders[book.id] == order, "Manual order stores primary and secondary membership")
    try rejects {
      try store.arrangeNotes(notebookID: book.id, orderedIDs: [first.id], previousOrder: order)
    }
    try rejects {
      try store.arrangeNotes(notebookID: book.id, orderedIDs: order, previousOrder: nil)
    }
    try store.setLocked(noteID: third.id, locked: true)
    try require(
      store.manualOrders[book.id] == [second.id, first.id],
      "Manual order does not expose hidden IDs")
    try store.arrangeNotes(
      notebookID: book.id, orderedIDs: [first.id, second.id], previousOrder: [second.id, first.id])
    store.setUnlocked(true)
    try require(
      store.manualOrders[book.id] == [first.id, third.id, second.id], "Hidden slot survives reorder"
    )
    try store.setLocked(noteID: third.id, locked: false)
    let catalog = LibraryCatalog(store: store, space: "personal")
    try require(
      catalog.notes(.notebook(book.id), query: "", preferences: .init()).map(\.id) == [
        second.id, first.id, third.id,
      ], "Pinned section is first, remaining notes follow manual order")
    let otherCatalog = catalog.notes(.notebook(other.id), query: "", preferences: .init())
    try require(
      otherCatalog.map(\.id) == [third.id] && store.manualOrders[other.id] == nil,
      "Other notebook unaffected")
    let journal = store.pendingSyncItems()
    let peer = try LibraryStore(directory: directory.appendingPathComponent("peer"))
    try peer.applySyncPage(journal.map { .upsert($0.item) }, cursor: "1", account: "test")
    try require(
      peer.manualOrders[book.id] == [first.id, third.id, second.id],
      "Private manual order follows native sync items")
    // Simulate the preference write failing after the organization catalog's
    // manual-order tombstone has been written within the same transaction.
    let database = directory.appendingPathComponent("library.sqlite3")
    var handle: OpaquePointer?
    try require(sqlite3_open(database.path, &handle) == SQLITE_OK, "Open sort rollback fixture")
    defer { sqlite3_close(handle) }
    try require(
      sqlite3_exec(
        handle,
        "CREATE TRIGGER sort_failure BEFORE INSERT ON records WHEN NEW.collection='settings' BEGIN SELECT RAISE(ABORT,'simulated preference failure'); END",
        nil, nil, nil) == SQLITE_OK, "Install sort failure")
    store = try LibraryStore(directory: directory)
    try rejects { try store.setSort(.title, replacingOrderIn: book.id) }
    try require(
      store.manualOrders[book.id] == [first.id, third.id, second.id]
        && store.preferences.sort != .title, "Failed sort operation preserved order and preferences"
    )
    try require(
      sqlite3_exec(handle, "DROP TRIGGER sort_failure", nil, nil, nil) == SQLITE_OK,
      "Remove failure fixture")
    store = try LibraryStore(directory: directory)
    try store.setSort(.title, replacingOrderIn: book.id)
    try require(store.preferences.sort == .title, "Standard sort preference changed")
    try require(store.manualOrders[book.id] == nil, "Standard sorting clears order")

    let file = directory.appendingPathComponent("design.pdf")
    try Data("header content".utf8).write(to: file)
    let resource = try store.attachFile(file, to: first.id)
    let html =
      "<div><strong>Rich</strong><a data-lon-attachment-mode='large' href=':/" + resource.id
      + "'>Sheet</a></div>"
      + "<script>bad()</script><img src='https://example.com/a.png' alt='Remote diagram'><p onclick='unsafe()'>ok</p>"
    let saved = try store.saveNote(
      id: first.id, title: first.title, body: html, expectedUpdatedAt: first.updatedAt)
    try store.setTags(noteID: first.id, titles: ["design"])
    try store.setTags(noteID: second.id, titles: ["draft"])
    try store.setLocked(noteID: first.id, locked: true)
    store.setUnlocked(true)
    let versions = [first.id: saved.updatedAt, second.id: second.updatedAt]
    let merged = try store.mergeNotes(
      [second.id, first.id], versions: versions, title: "Assembly", spaceID: "personal")
    try require(
      merged.title == "Assembly" && merged.markupLanguage == 2 && merged.notebookID == book.id,
      "Merged note destination & format")
    try require(
      merged.body.hasPrefix("<h2>Second</h2>")
        && merged.body.contains("<hr><h2>First &amp; &lt;heading&gt;</h2>"),
      "Sections keep selection order and escaped titles")
    try require(
      merged.body.contains("Olá") && merged.body.contains("<table>")
        && merged.body.contains("<strong>Rich</strong>"), "Rich structures survive")
    try require(
      !merged.body.contains("<script") && !merged.body.contains("onclick")
        && !merged.body.contains("<img src=\"https"), "Inert merged HTML")
    try require(
      merged.body.contains("data-lon-attachment-mode=\"large\"")
        && store.localResourceURL(id: resource.id, noteID: merged.id) != nil,
      "Native attachment and preview choice preserved")
    try require(
      merged.tagIDs.count == 2 && merged.locked && store.note(id: first.id)?.body == html
        && store.note(id: second.id)?.deletedAt == 0, "Originals, inherited privacy, and tags")
    store.setUnlocked(false)
    try require(store.note(id: merged.id) == nil, "Relocking hides protected merged content")
    store.setUnlocked(true)

    let legacy = LibraryStore.newRow(
      1, title: "Legacy", body: "**Bold text**",
      fields: ["parent_id": book.id, "markup_language": "1"])
    try store.applyRemote(legacy)
    let rich = try store.mergeNotes(
      [legacy.id, second.id],
      versions: [legacy.id: legacy.libraryUpdated, second.id: second.updatedAt], title: "",
      spaceID: "personal")
    try require(
      rich.body.contains("<strong>Bold text</strong>")
        && store.note(id: legacy.id)?.markupLanguage == 1,
      "Legacy Markdown converts in the copy only")
    let missing = try store.createNote(
      notebookID: book.id, title: "Unresolved",
      body: "<a href=\":/" + LibraryStore.id() + "\">File</a>")
    try rejects {
      _ = try store.mergeNotes(
        [missing.id, second.id],
        versions: [missing.id: missing.updatedAt, second.id: second.updatedAt], title: "No",
        spaceID: "personal")
    }
    _ = try store.saveNote(
      id: second.id, title: "Changed", body: second.body, expectedUpdatedAt: second.updatedAt)
    try rejects {
      _ = try store.mergeNotes(
        [first.id, second.id], versions: versions, title: "Stale", spaceID: "personal")
    }
    let space = try store.createSpace(title: "Work")
    try store.assignNotebook(id: other.id, spaceID: space.id)
    try rejects {
      _ = try store.mergeNotes(
        [first.id, third.id], versions: [first.id: saved.updatedAt, third.id: third.updatedAt],
        title: "Private", spaceID: "personal")
    }
    try store.assignNotebook(id: other.id, spaceID: nil)
    let share = "share-fixture"
    try store.applySharedNotebook(id: other.id, shareID: share)
    let shared = try store.createNote(notebookID: other.id, title: "Shared", body: "<p>shared</p>")
    try rejects {
      _ = try store.mergeNotes(
        [first.id, shared.id], versions: [first.id: saved.updatedAt, shared.id: shared.updatedAt],
        title: "Wrong share", spaceID: "personal")
    }
    let unauthorizedResource = try store.createNote(
      notebookID: other.id, title: "Outside file", body: "<img src=':/" + resource.id + "'>")
    try rejects {
      _ = try store.mergeNotes(
        [shared.id, unauthorizedResource.id],
        versions: [
          shared.id: shared.updatedAt, unauthorizedResource.id: unauthorizedResource.updatedAt,
        ], title: "Unsafe", spaceID: "personal")
    }
    let conflict = LibraryStore.newRow(
      1, title: "Conflict", body: "<p>Conflict</p>",
      fields: ["markup_language": "2", "parent_id": book.id, "is_conflict": "1"])
    try store.applyRemote(conflict)
    try rejects {
      _ = try store.mergeNotes(
        [conflict.id, first.id],
        versions: [conflict.id: conflict.libraryUpdated, first.id: saved.updatedAt],
        title: "Unresolved note", spaceID: "personal")
    }
    try store.applySharePermissions([share: false], owned: [])
    try rejects {
      try store.arrangeNotes(
        notebookID: other.id, orderedIDs: [third.id, shared.id], previousOrder: nil)
    }
    try rejects {
      _ = try store.mergeNotes(
        [third.id, shared.id], versions: [third.id: third.updatedAt, shared.id: shared.updatedAt],
        title: "Readonly", spaceID: "personal")
    }
    store = try LibraryStore(directory: directory)
    store.setUnlocked(true)
    try require(
      store.note(id: merged.id)?.body == merged.body
        && store.localResourceURL(id: resource.id, noteID: merged.id) != nil,
      "Relaunch preserves merged note and attachment")
    try checkSelection(
      try LibraryStore(directory: directory.appendingPathComponent("selection")))
    try checkTagsAndUndo(
      try LibraryStore(directory: directory.appendingPathComponent("tags-and-undo")))
    let cold = try LibraryStore(directory: directory.appendingPathComponent("cold-shared-copy"))
    let inside = try cold.createNotebook(title: "Share")
    let outside = try cold.createNotebook(title: "Private")
    let common = LibraryStore.newRow(
      4, title: "Common.pdf", fields: ["mime": "application/pdf", "size": "14"])
    let single = LibraryStore.newRow(
      4, title: "Single.pdf", fields: ["mime": "application/pdf", "size": "14"])
    try cold.applySyncPage(
      [.upsert(common), .upsert(single)], cursor: "x", account: "shared-files")
    _ = try cold.createNote(
      notebookID: inside.id, title: "Shared preview",
      body: "<a href=':/" + common.id + "'>common</a><a href=':/" + single.id + "'>single</a>")
    _ = try cold.createNote(
      notebookID: outside.id, title: "Private preview",
      body: "<a href=':/" + common.id + "'>common</a>")
    try require(
      try cold.uncachedSharedCopySources(notebookID: inside.id, destinationShareID: "new-share")
        == [common.id,single.id].sorted(),
      "All cold resources need separate IDs across a sharing boundary")
    try cold.storeDownloadedResource(common, source: file)
    try cold.storeDownloadedResource(single, source: file)
    try require(
      try cold.uncachedSharedCopySources(notebookID: inside.id, destinationShareID: "new-share")
        .isEmpty,
      "A recovered local source needs no download")
    try await checkBackgroundCommit(directory.appendingPathComponent("batch"))
    print(
      "PASS: notebook-specific synchronized manual ordering, pinned and hidden rows, rich merge order, attachment preservation, legacy formatting, tags, retained originals, stale/permission/space guards, and durable protected results."
    )
  }

  @MainActor private static func checkBackgroundCommit(_ directory: URL) async throws {
    let store = try LibraryStore(directory:directory)
    let book = try store.createNotebook(title:"Records")
    let rows = (1...300).map { LibraryStore.newRow(1, title: "Record \($0)",
      fields: ["parent_id":book.id, "markup_language":"2"]) }
    let ids = rows.map(\.id)
    try store.transaction { state in
      for row in rows { state.items[row.id] = row; state.baseline[row.id] = row.libraryUpdated }
    }
    // Keep the worker waiting for SQLite while the main actor updates the UI.
    var lock: OpaquePointer?
    try require(sqlite3_open(directory.appendingPathComponent("library.sqlite3").path, &lock) == SQLITE_OK,
      "Open second writer")
    defer { sqlite3_close(lock) }
    try require(sqlite3_exec(lock, "BEGIN IMMEDIATE", nil, nil, nil) == SQLITE_OK, "Hold write lock")
    let task = Task { try await store.applyTrashAction(.move(ids), background:true) }
    for _ in 0..<100 where store.batchActivity == nil { try await Task.sleep(for:.milliseconds(2)) }
    try require(store.batchActivity != nil && store.notes.allSatisfy { $0.deletedAt == 0 },
      "UI can run while commit waits and cannot see a half-saved selection")
    try rejects { try store.trashNote(id:ids[0]) }
    try require(sqlite3_exec(lock, "ROLLBACK", nil, nil, nil) == SQLITE_OK, "Release second writer")
    await store.waitForBatchWrite()
    let versions = try await task.value
    try require(versions.count == ids.count && store.batchActivity == nil &&
      store.notes.allSatisfy { $0.deletedAt > 0 }, "Complete selection is visible after background write")
    try await store.applyTrashAction(.undo(versions), background:true)
    let reopened = try LibraryStore(directory:directory)
    try require(reopened.notes.count == ids.count && reopened.notes.allSatisfy { $0.deletedAt == 0 } &&
      reopened.waitingCount >= ids.count, "Undo and sync intents survive relaunch")
    _ = try reopened.createNotebook(title:"Another writer")
    do {
      try await store.applyTrashAction(.move(ids), background:true)
      throw CheckError.failed("Stale batch should fail")
    } catch LibraryError.stale {}
    try require(store.batchActivity == nil && store.notes.allSatisfy { $0.deletedAt == 0 } &&
      store.notebooks.contains { $0.title == "Another writer" }, "Stale batch rolled back and reloaded")
  }

  @MainActor private static func checkSelection(_ store: LibraryStore) throws {
    let book = try store.createNotebook(title: "Journal")
    let other = try store.createNotebook(title: "Archive")
    func add(_ title: String = "", _ body: String = "") throws -> LibraryNote {
      try store.createNote(notebookID: book.id, title: title, body: body)
    }
    func tags(_ id: String) -> Int {
      store.data.items.values.filter { $0.type == 6 && $0.fields["note_id"] == id }.count
    }
    func live(_ id: String) -> Bool { store.note(id: id).map { $0.deletedAt == 0 } ?? false }
    let one = try add("One"), two = try add("Two"), locked = try add("Locked")
    var row = store.data.items[locked.id]!
    row.fields["is_read_only"] = "1"
    try store.transaction { $0.items[locked.id] = row }
    try rejects { try store.trashNotes(ids: [one.id, locked.id]) }
    try rejects { try store.moveNotes(ids: [one.id, locked.id], to: other.id) }
    try rejects { try store.addTags(noteIDs: [one.id, locked.id], titles: ["Plans"]) }
    try require(
      live(one.id) && store.note(id: one.id)?.notebookID == book.id
        && tags(one.id) == 0, "A blocked note must leave the others unchanged")
    try store.addTags(noteIDs: [one.id, two.id, one.id], titles: ["Plans", "plans", "Summer"])
    try require(
      tags(one.id) == 2 && tags(two.id) == 2,
      "Tags reach each note once")
    try store.moveNotes(ids: [one.id, two.id], to: other.id)
    try require(
      store.note(id: one.id)?.notebookID == other.id && store.note(id: two.id)?.notebookID == other.id,
      "Move several notes")
    try store.trashNotes(ids: [one.id, two.id])
    try require(!live(one.id) && !live(two.id), "Trash several notes")
    try store.restoreNotes(ids: [one.id, two.id])
    try require(live(one.id) && live(two.id), "Undo restores every note")

    let blank = try add()
    try require(try store.discardUntouched(blank) && store.note(id: blank.id) == nil, "Discard an untouched note")
    let pinned = try add(), moved = try add(), starred = try add()
    let tagged = try add(), organized = try add(), linked = try add()
    try store.setTags(noteID: tagged.id, titles: ["Plans"])
    try store.setMembership(noteID: organized.id, notebookID: other.id, included: true)
    store.trackDraft(id: linked.id)
    store.keepDraft(id: linked.id)
    try require(try !store.discardUntouched(id: linked.id) && live(linked.id), "Keep a copied app link valid")
    let inTag = try add()
    try store.setTags(noteID: inTag.id, titles: ["Plans"])
    store.trackDraft(id: inTag.id)
    try require(try store.discardUntouched(id: inTag.id) && tags(inTag.id) == 0,
      "Discard a blank draft that has only the automatically assigned tag")
    let removedTag = try add()
    try store.setTags(noteID: removedTag.id, titles: ["Plans"])
    store.trackDraft(id: removedTag.id)
    try store.setTags(noteID: removedTag.id, titles: [])
    try require(try !store.discardUntouched(id: removedTag.id) && live(removedTag.id),
      "Removing the automatic tag is a deliberate edit")
    try store.setNotePinned(id: pinned.id, true)
    try store.setNoteShortcut(id: starred.id, true)
    try store.moveNotes(ids: [moved.id], to: other.id)
    let original = try add()
    try store.saveNote(
      id: original.id, title: "", body: "<p>Keep me</p>", expectedUpdatedAt: original.updatedAt)
    for note in [pinned, moved, starred, original, tagged, organized] {
      try require(try !store.discardUntouched(note) && live(note.id), "Keep a note that was used")
    }

    var named = original
    named.body = "Buy stamps &amp; tape<div>Ask about the venue</div>"
    try require(
      MobileNoteText.title(named) == "Buy stamps & tape"
        && MobileNoteText.rowPreview(named) == "Ask about the venue", "Name a note after its first line")
    named.body = "<p><br></p>"
    try require(MobileNoteText.title(named) == "Untitled", "Blank notes stay untitled")
    named.title = "Trip"
    named.body = "<p>Tripod and lens</p>"
    try require(
      MobileNoteText.title(named) == "Trip" && MobileNoteText.rowPreview(named) == "Tripod and lens",
      "Only whole repeated titles are hidden")
    let marks = MobileNoteText.marked("Café and cafe", words: ["cafe"]).runs.filter {
      $0.inlinePresentationIntent == .stronglyEmphasized
    }
    try require(marks.count == 2, "Mark search words with or without accents")
  }

  @MainActor private static func checkTagsAndUndo(_ store: LibraryStore) throws {
    let book = try store.createNotebook(title: "Work")
    let old = LibraryStore.newRow(1, title: "Earlier", fields: [
      "parent_id": book.id, "updated_time": "3000", "user_updated_time": "1000",
    ])
    let recent = LibraryStore.newRow(1, title: "Later", fields: [
      "parent_id": book.id, "updated_time": "2000", "user_updated_time": "",
    ])
    try store.applySyncPage([.upsert(old), .upsert(recent)], cursor: "1", account: "batch")
    func matches(_ query: String = "") -> [String] {
      LibraryCatalog(store: store, space: "personal").notes(.all, query: query, preferences: .init()).map(\.id)
    }
    func sync() throws {
      for change in store.pendingSyncItems() { try store.acknowledgeSync(token: change.token) }
    }
    try sync()
    try require(matches() == [recent.id, old.id], "Use edit date and fall back to the sync revision for older notes")
    try store.addTags(noteIDs: [old.id], titles: ["review"])
    try require(matches("is:pending") == [old.id], "Pending tag links belong to their note")
    try sync()
    try require(matches("is:pending").isEmpty, "Synced tag links leave the filter")
    try store.setTags(noteID: old.id, titles: [])
    try require(matches("is:pending") == [old.id], "Pending link deletions also identify the note")
    try sync()

    let deleted = try store.trashNotes(ids: [old.id, recent.id, old.id])
    let sent = store.pendingSyncItems()
    try require(deleted.count == 2 && sent.count == 2, "One deletion per unique ID")
    try store.undoTrash(deleted)
    try require(matches() == [recent.id, old.id] && store.note(id: old.id)?.editedAt == 1000
      && store.note(id: recent.id)?.editedAt == 2000, "Undo preserves both edit dates and row order")
    for change in sent {
      try require(store.data.pending[change.token] != nil, "An issued deletion survives the local Undo")
      try store.acknowledgeSync(token: change.token)
      let restored = store.data.pending.values.first { $0.item.id == change.item.id }
      try require(restored?.baseUpdatedAt == change.item.libraryUpdated
        && restored?.item.libraryDeleted == 0, "Late acknowledgment preserves and rebases Undo")
    }
    try sync()
    let reopened = try LibraryStore(directory: store.directory)
    try require(reopened.notes.map(\.id) == [recent.id, old.id] && reopened.note(id: old.id)?.editedAt == 1000,
      "The original edit date and order survive reopening")
    let removed = try store.trashNotes(ids: [old.id, recent.id])
    try store.restoreNote(id: old.id)
    let edited = try store.saveNote(id: old.id, title: "Rewritten", body: "Newer text",
      expectedUpdatedAt: store.note(id: old.id)!.updatedAt)
    try require(edited.editedAt == edited.updatedAt && edited.editedAt > 1000, "Real edits advance the visible date")
    try store.trashNote(id: old.id)
    try store.undoTrash(removed)
    try require(matches() == [recent.id] && store.note(id: old.id)?.body == "Newer text",
      "Undo skips a later deletion while restoring the rest of the selection")
    try store.emptyTrash(store.trashSelection(space: "personal"))
    try store.undoTrash(removed)
    try require(store.note(id: old.id) == nil && matches() == [recent.id],
      "Undo cannot recreate purged notes or touch already restored notes")
  }
}
