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
  @MainActor static func main() throws {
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
    print(
      "PASS: notebook-specific synchronized manual ordering, pinned and hidden rows, rich merge order, attachment preservation, legacy formatting, tags, retained originals, stale/permission/space guards, and durable protected results."
    )
  }
}
