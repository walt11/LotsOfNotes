import Foundation

struct MarkdownDocument: Sendable {
  let title: String
  let body: String

  static func read(_ files: [URL]) throws -> [MarkdownDocument] {
    var total = 0
    return try files.map { url in
      guard url.isFileURL, ["md", "markdown"].contains(url.pathExtension.lowercased()) else {
        throw LibraryError.disk("Choose .md or .markdown files.")
      }
      let values = try url.resourceValues(forKeys:[.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
      guard values.isRegularFile == true, values.isSymbolicLink != true,
            let size = values.fileSize, size <= 16 * 1024 * 1024 else {
        throw LibraryError.disk("Choose Markdown files of 16 MB or less.")
      }
      total += size
      guard total <= 64 * 1024 * 1024 else { throw LibraryError.disk("Import up to 64 MB at a time.") }
      let data = try Data(contentsOf:url)
      guard data.count == size, var text = String(data:data,encoding:.utf8), !text.contains("\0") else {
        throw LibraryError.disk("\(url.lastPathComponent) must be UTF-8 text.")
      }
      if text.first == "\u{feff}" { text.removeFirst() }
      let name = url.deletingPathExtension().lastPathComponent.components(separatedBy:.newlines)
        .joined(separator:" ").trimmingCharacters(in:.whitespacesAndNewlines)
      return MarkdownDocument(title:name.isEmpty ? "Untitled" : name, body:text)
    }
  }
}

struct TrashSelection: Equatable {
  let space: String
  let notes, books: [String: Int64]
  var isEmpty: Bool { notes.isEmpty && books.isEmpty }
}

extension LibraryStore {
  func trashSelection(space: String) -> TrashSelection {
    let books = visibleNotebooks.filter { ($0.spaceID ?? "personal") == space }
    let owners = Set(books.map(\.id))
    let notes = visibleNotes.filter { $0.deletedAt > 0 && owners.contains($0.notebookID) }
    return TrashSelection(space: space,
      notes: Dictionary(uniqueKeysWithValues: notes.map { ($0.id, $0.updatedAt) }),
      books: Dictionary(uniqueKeysWithValues: books.filter { $0.deletedAt > 0 }.map {
        ($0.id, data.items[$0.id]?.libraryUpdated ?? 0)
      }))
  }

  func emptyTrash(_ confirmed: TrashSelection) throws {
    guard !confirmed.isEmpty, confirmed == trashSelection(space: confirmed.space) else {
      throw LibraryError.trashChanged
    }
    let folders = Set(confirmed.books.keys), notes = Set(confirmed.notes.keys)
    let ids = folders.union(notes)
    var items: [JoplinSyncItem] = []
    for id in ids {
      guard let item = data.items[id], item.libraryDeleted > 0 else { throw LibraryError.trashContents }
      if notes.contains(id) { _ = try writableNote(id, trash: true) }
      else { _ = try writableNotebook(id, trash: true) }
      items.append(item)
    }
    for item in data.items.values {
      // Never cascade into a locked, recently restored or out-of-space child.
      if [1, 2].contains(item.type), folders.contains(item.libraryParent), !ids.contains(item.id) {
        if let reason = notebookTrashIssue(id:item.libraryParent,restoring:true) {
          throw LibraryError.trashBlocked(reason)
        }
        throw LibraryError.trashContents
      }
      if item.type == 6, let noteID = item.fields["note_id"], notes.contains(noteID) {
        guard !item.hiddenByEncryption, item.fields["is_read_only"] != "1",
              item.libraryShare.isEmpty || data.settings.shareAccess?[item.libraryShare] == true
        else { throw LibraryError.readOnly }
        items.append(item)
      }
    }
    // Commit all local removals and the outbound deletion queue together.
    // Attachment resources may still be referenced by other notes.
    try transaction(recoverySnapshot:items.count > 1) { state in
      for row in items { enqueue(row, in: &state, deleted: true) }
      state.history = state.history.filter { !notes.contains($0.value.noteID) }
      state.settings.pinned.subtract(ids)
      state.settings.shortcuts.subtract(ids)
      state.settings.locks.subtract(ids)
      state.settings.offlineBooks?.subtract(folders)
      for id in ids {
        state.settings.changedFields?.removeValue(forKey: id)
        state.settings.sourceDrafts?.removeValue(forKey:id)
      }
      Self.retireStagedFiles(in:&state)
    }
  }

  @discardableResult func createNotebook(
    title: String, parentID: String? = nil, spaceID: String? = nil
  ) throws -> LibraryNotebook {
    guard !applicationLocked else { throw LibraryError.unavailable }
    let name = try Self.name(title)
    let parent = try parentID.map { try writableNotebook($0) }
    if let spaceID, !spaces.contains(where: { $0.id == spaceID }) { throw LibraryError.destination }
    let row = Self.newRow(
      2, title: name,
      fields: ["parent_id": parent?.id ?? "", "share_id": parent?.libraryShare ?? ""])
    try transaction { state in
      enqueue(row, in: &state)
      if let spaceID { try setOrganization("place." + row.id, spaceID, in: &state) }
    }
    guard let book = notebooks.first(where: { $0.id == row.id }) else {
      throw LibraryError.unavailable
    }
    return book
  }
  func renameNotebook(id: String, title: String) throws {
    var row = try writableNotebook(id)
    row.title = try Self.name(title)
    try transaction { state in
      if state.settings.changedFields == nil { state.settings.changedFields = [:] }
      state.settings.changedFields?[id,default:[]].insert("title")
      enqueue(row, in:&state)
    }
  }
  func moveNotebook(id: String, parentID: String?) throws {
    var row = try writableNotebook(id)
    let parent = try parentID.map { try writableNotebook($0) }
    if let parent, Self.ancestors(parent.id, in: data)?.contains(where: { $0.id == id }) == true {
      throw LibraryError.cycle
    }
    guard row.libraryShare == (parent?.libraryShare ?? "") else { throw LibraryError.scope }
    row.fields["parent_id"] = parentID ?? ""
    try transaction { state in
      if state.settings.changedFields == nil { state.settings.changedFields = [:] }
      state.settings.changedFields?[id,default:[]].insert("parent_id")
      enqueue(row, in:&state)
    }
  }
  // Count reasons, never the titles or contents of inaccessible descendants.
  func notebookTrashIssue(id: String, restoring: Bool = false) -> String? {
    guard !applicationLocked, let book = data.items[id], book.type == 2 else {
      return "Unlock the library and refresh this notebook."
    }
    var groups = [String:Int]()
    for row in data.items.values where row.type == 1 || row.type == 2 {
      let parent = row.type == 2 ? row.id : row.libraryParent
      guard let chain = Self.ancestors(parent,in:data), chain.contains(where: { $0.id == id }),
        restoring ? row.libraryDeleted == book.libraryDeleted : row.libraryDeleted == 0 else { continue }
      let reason: String
      if row.fields["is_locked"] == "1" {
        reason = "Locked in Joplin. Unlock in Joplin and sync again."
      } else if row.hiddenByEncryption {
        reason = "Encrypted. Unlock Joplin encryption in Sync settings, then sync again."
      } else if !isUnlocked && data.settings.locks.contains(row.id) {
        reason = "Protected on this device. Unlock protected items first."
      } else if !isUnlocked && chain.contains(where:{ data.settings.locks.contains($0.id) }) {
        reason = "Protected by a parent. Unlock the parent notebook first."
      } else if !restoring && row.type == 1 && row.fields["is_conflict"] == "1" {
        reason = "Conflict copy. Review conflicts in Sync and recovery before deleting this notebook."
      } else if row.fields["is_read_only"] == "1" ||
          chain.contains(where:{$0.fields["is_read_only"] == "1"}) ||
          !row.libraryShare.isEmpty && data.settings.shareAccess?[row.libraryShare] != true {
        reason = "Read only. Ask the owner for edit access, then sync."
      } else if row.type == 1 ? !canRead(noteID:row.id) : !canRead(notebookID:row.id) {
        reason = "Unavailable. Sync and review notebook access."
      } else { continue }
      groups[reason, default:0] += 1
    }
    guard !groups.isEmpty else { return nil }
    return groups.keys.sorted().map { "\(groups[$0] ?? 0) · \($0)" }.joined(separator:"\n")
  }
  private func setNotebookTrash(_ id: String, restoring: Bool) throws {
    if let issue = notebookTrashIssue(id:id,restoring:restoring) { throw LibraryError.trashBlocked(issue) }
    let book = try writableNotebook(id, trash: restoring)
    let time =
      restoring
      ? book.libraryDeleted
      : max(Self.now(), (data.items.values.map(\.libraryDeleted).max() ?? 0) + 1)
    guard !restoring || time > 0 else { return }
    if restoring && !book.libraryParent.isEmpty { _ = try writableNotebook(book.libraryParent) }
    let descendants = data.items.values.filter { row in
      let folder = row.type == 2 ? row.id : row.libraryParent
      return [1, 2].contains(row.type)
        && Self.ancestors(folder, in: data)?.contains(where: { $0.id == id }) == true
        && (restoring ? row.libraryDeleted == time : row.libraryDeleted == 0)
    }
    for row in descendants {
      if row.type == 1 {
        _ = try writableNote(row.id, trash: true)
      } else {
        _ = try writableNotebook(row.id, trash: true)
      }
    }
    try transaction { state in
      for var row in descendants {
        if row.type == 2 {
          if state.settings.changedFields == nil { state.settings.changedFields = [:] }
          state.settings.changedFields?[row.id,default:[]].insert("deleted_time")
        }
        row.fields["deleted_time"] = String(restoring ? 0 : time)
        enqueue(row, in: &state)
      }
    }
  }
  func trashNotebook(id: String) throws { try setNotebookTrash(id, restoring: false) }
  func restoreNotebook(id: String) throws { try setNotebookTrash(id, restoring: true) }
  // Commit the entire selection and its sync queue in the same SQLite transaction.
  func importMarkdown(_ documents: [MarkdownDocument], notebookID: String, expectedShare: String) throws -> [LibraryNote] {
    guard !documents.isEmpty else { return [] }
    let destination = try writableNotebook(notebookID)
    guard destination.libraryShare == expectedShare else { throw LibraryError.scope }
    let rows = documents.map { document in
      Self.newRow(1, title:document.title, body:document.body,
        fields:["markup_language":"1","parent_id":destination.id,"share_id":destination.libraryShare])
    }
    try Self.requireSpace(at:directory,bytes:documents.reduce(Int64(0)) { $0 + 3 * Int64($1.body.utf8.count) })
    try transaction(recoverySnapshot:true) { state in
      for row in rows { enqueue(row, in:&state) }
    }
    return rows.compactMap { note(id:$0.id) }
  }

  @discardableResult func createNote(notebookID: String, title: String = "", body: String = "")
    throws -> LibraryNote
  {
    let parent = try writableNotebook(notebookID)
    let row = Self.newRow(
      1, title: title, body: body,
      fields: ["markup_language": "2", "parent_id": parent.id, "share_id": parent.libraryShare])
    try transaction { enqueue(row, in: &$0) }
    guard let note = note(id: row.id) else { throw LibraryError.unavailable }
    return note
  }
  static func revision(
    _ row: JoplinSyncItem, in state: inout LibraryState, coalesce: Bool = false,
    preserve: Bool = false
  ) {
    guard row.type == 1, !row.hiddenByEncryption else { return }
    let existing = state.history.values.filter { $0.noteID == row.id }.sorted {
      $0.updatedAt > $1.updatedAt
    }
    if coalesce, let first = existing.first, row.libraryUpdated - first.updatedAt < 60_000,
      first.markupLanguage == Int(row.fields["markup_language"] ?? "1")
    {
      return
    }
    let key = row.id + "-" + String(row.libraryUpdated)
    state.history[key] = .init(
      id: key, noteID: row.id, title: row.title, body: row.body,
      markupLanguage: Int(row.fields["markup_language"] ?? "") ?? 1, updatedAt: row.libraryUpdated,
      preserve: preserve || state.history[key]?.preserve == true)
    for prior in existing.filter({ $0.preserve != true }).dropFirst(150) {
      state.history.removeValue(forKey: prior.id)
    }
  }
  func saveEditorNote(from displayed: LibraryNote, title:String, body:String, format:Int,
                      typing:Bool = false) throws -> LibraryNote {
    func commit() throws -> LibraryNote {
      guard let current = note(id:displayed.id), current.sameEditorContent(as:displayed)
      else { throw LibraryError.stale }
      return try saveNote(id:current.id,title:title,body:body,expectedUpdatedAt:current.updatedAt,
                          markupLanguage:format,typing:typing)
    }
    let version = data.databaseVersion
    do { return try commit() }
    catch LibraryError.stale where version != data.databaseVersion {
      // Another SQLite writer advanced the library. transaction reloaded
      // it, so recheck the displayed content and permissions exactly once.
      return try commit()
    }
  }

  @discardableResult func saveNote(
    id: String, title: String, body: String, expectedUpdatedAt: Int64, markupLanguage: Int? = nil,
    preserveCurrent: Bool = false, clearSourceDraft: Bool = false, typing: Bool = false
  ) throws -> LibraryNote {
    var row = try writableNote(id)
    guard row.fields["is_conflict"] != "1" else { throw LibraryError.unavailable }
    guard row.libraryUpdated == expectedUpdatedAt else { throw LibraryError.stale }
    let format = markupLanguage ?? Int(row.fields["markup_language"] ?? "") ?? 1
    guard [1, 2].contains(format) else { throw LibraryError.unavailable }
    if row.title == title && row.body == body
      && Int(row.fields["markup_language"] ?? "1") == format, let existing = note(id: id)
    {
      if clearSourceDraft { try transaction(local:false,project:false,scope:.settings) { $0.settings.sourceDrafts?.removeValue(forKey:id) } }
      return existing
    }
    try transaction(changedBody: id, typing: typing, scope: .edit(id)) { state in
      if clearSourceDraft { state.settings.sourceDrafts?.removeValue(forKey:id) }
      // A local edit can supersede the exact result shown for confirmation.
      // This narrow commit skips the sync-page reconciliation pass.
      if let merges = state.settings.pendingMerges {
        for (copyID, merge) in merges where id == copyID || id == merge.currentID {
          state.settings.pendingMerges?.removeValue(forKey:copyID)
        }
      }
      let changingFormat = format != (Int(row.fields["markup_language"] ?? "1") ?? 1)
      Self.revision(
        row, in: &state, coalesce: !changingFormat && !preserveCurrent,
        preserve: changingFormat || preserveCurrent)
      guard !title.contains(where: { $0.isNewline }) else { throw LibraryError.invalidName }
      row.title = title
      row.body = body
      row.fields["markup_language"] = String(format)
      let staged = state.settings.stagedFiles ?? [:]
      for resourceID in resourceIDs(in: row) where staged[resourceID] == id {
        if let resource = state.items[resourceID] { enqueue(resource, in: &state) }
        state.settings.stagedFiles?.removeValue(forKey: resourceID)
      }
      enqueue(row, in: &state)
    }
    picks = picks.filter { $0.value.note != id }
    guard let saved = note(id: id) else { throw LibraryError.unavailable }
    return saved
  }
  @discardableResult func checkpoint(noteID: String) throws -> LibraryRevision {
    let row = try writableNote(noteID)
    try transaction(local: false) { Self.revision(row, in: &$0, preserve: true) }
    guard let revision = data.history[noteID + "-" + String(row.libraryUpdated)] else {
      throw LibraryError.unavailable
    }
    return revision
  }
  func revisions(noteID: String) -> [LibraryRevision] {
    guard canRead(noteID: noteID) else { return [] }
    return data.history.values.filter { $0.noteID == noteID }.sorted { $0.updatedAt > $1.updatedAt }
  }
  @discardableResult func restoreRevision(id: String, noteID: String, expectedUpdatedAt: Int64)
    throws -> LibraryNote
  {
    guard canRead(noteID: noteID), let old = data.history[id], old.noteID == noteID else {
      throw LibraryError.unavailable
    }
    return try saveNote(
      id: noteID, title: old.title, body: old.body, expectedUpdatedAt: expectedUpdatedAt,
      markupLanguage: old.markupLanguage, preserveCurrent: true)
  }
  // Only the reviewed move path may cross a sharing boundary. Revalidate
  // after downloads so a stale confirmation cannot expose a different edit.
  func filesForMove(_ note: LibraryNote, to book: LibraryNotebook) throws -> [String] {
    let row = try writableNote(note.id)
    let target = try writableNotebook(book.id)
    guard note.sameEditorContent(as: self.note(id:note.id)), notebooks.contains(book),
          note.shareID != book.shareID, target.libraryShare == book.shareID,
          row.libraryShare == note.shareID, !note.isConflict, !note.readOnly,
          !Self.isTemplates(target) else { throw LibraryError.stale }
    guard !isProtected(noteID:note.id) else {
      throw LibraryError.moveBlocked("Remove the note or notebook lock before changing who can access this note.")
    }
    guard data.settings.sourceDrafts?[note.id] == nil else {
      throw LibraryError.moveBlocked("Finish the Markdown draft before moving this note.")
    }
    return try resourceIDs(in:row).compactMap { id in
      if data.items[id]?.type == 1 { return nil }
      guard authorizedResource(id:id,noteID:note.id) != nil else { throw LibraryError.noLocalFile }
      return syncResourceURL(id:id) == nil ? id : nil
    }
  }
  func moveReviewedNote(_ note: LibraryNote, to book: LibraryNotebook) throws {
    guard try filesForMove(note,to:book).isEmpty else { throw LibraryError.noLocalFile }
    let original = try writableNote(note.id), target = try writableNotebook(book.id)
    try transaction { state in
      var moved = original
      moved.body = try bodyForDestination(original,to:target,in:&state)
      moved.fields["parent_id"] = target.id
      moved.fields["share_id"] = target.libraryShare
      moved.fields["is_shared"] = target.libraryShare.isEmpty ? "0" : "1"
      enqueue(moved,in:&state)
    }
  }
  func moveNote(id: String, to notebookID: String) throws {
    var row = try writableNote(id)
    let target = try writableNotebook(notebookID)
    guard row.libraryShare == target.libraryShare else { throw LibraryError.scope }
    row.fields["parent_id"] = target.id
    let recovering = row.fields["is_conflict"] == "1"
    if recovering {
      row.fields["is_conflict"] = "0"
      row.fields.removeValue(forKey:"conflict_original_id")
      row.title += " (recovered)"
    }
    try transaction { state in
      if recovering {
        if state.baseline[target.id] == nil { enqueue(target,in:&state) }
        for fileID in resourceIDs(in: row) {
          guard let owner = state.settings.stagedFiles?[fileID],
            owner == id || owner == data.items[id]?.fields["conflict_original_id"] else { continue }
          guard let file = state.items[fileID], file.type == 4, file.libraryShare == row.libraryShare,
            syncResourceURL(id:fileID) != nil else { throw LibraryError.noLocalFile }
          enqueue(file,in:&state)
          state.settings.stagedFiles?.removeValue(forKey:fileID)
        }
      }
      enqueue(row,in:&state)
    }
  }
  func trashNote(id: String) throws {
    var row = try writableNote(id)
    row.fields["deleted_time"] = String(Self.now())
    try transaction { enqueue(row, in: &$0) }
  }
  func restoreNote(id: String) throws {
    var row = try writableNote(id, trash: true)
    _ = try writableNotebook(row.libraryParent)
    row.fields["deleted_time"] = "0"
    try transaction { enqueue(row, in: &$0) }
  }
  func setNotePinned(id: String, _ value: Bool) throws {
    guard canRead(noteID: id) else { throw LibraryError.unavailable }
    try transaction {
      try setOrganization("pin."+id,value ? "1" : nil,in:&$0)
      if value { $0.settings.pinned.insert(id) } else { $0.settings.pinned.remove(id) }
    }
  }
  func setNoteShortcut(id: String, _ value: Bool) throws {
    guard canRead(noteID: id) else { throw LibraryError.unavailable }
    try shortcut(id, value)
  }
  func setNotebookShortcut(id: String, _ value: Bool) throws {
    guard canRead(notebookID: id) else { throw LibraryError.unavailable }
    try shortcut(id, value)
  }
  private func shortcut(_ id: String, _ value: Bool) throws {
    try transaction {
      try setOrganization("star."+id,value ? "1" : nil,in:&$0)
      if value { $0.settings.shortcuts.insert(id) } else { $0.settings.shortcuts.remove(id) }
    }
  }
  func tagSnapshot(noteID: String) -> [String:String] {
    guard let current = note(id:noteID) else { return [:] }
    return Dictionary(uniqueKeysWithValues: tags.compactMap {
      current.tagIDs.contains($0.id) ? ($0.id,$0.title) : nil
    })
  }
  func manageTag(id:String, expectedTitle:String, replacement:String?, expectedIDs:Set<String>) throws {
    guard var tag = data.items[id], tag.type == 5, !tag.hiddenByEncryption, tag.libraryDeleted == 0,
          tag.fields["is_read_only"] != "1", !expectedIDs.isEmpty else { throw LibraryError.unavailable }
    let joins = data.items.values.filter { $0.type == 6 && $0.fields["tag_id"] == id }
    guard tag.title == expectedTitle, Set(joins.compactMap { $0.fields["note_id"] }) == expectedIDs,
          joins.allSatisfy({ !$0.hiddenByEncryption && $0.fields["is_read_only"] != "1" && $0.libraryDeleted == 0 })
    else { throw LibraryError.stale }
    for noteID in expectedIDs { _ = try writableNote(noteID) }
    if let replacement {
      tag.title = try Self.name(replacement).lowercased()
      guard !tags.contains(where:{ $0.title.lowercased() == tag.title }) else { throw LibraryError.stale }
    }
    try transaction { state in
      if replacement == nil { for join in joins { enqueue(join,in:&state,deleted:true) } }
      enqueue(tag,in:&state,deleted:replacement == nil)
    }
  }

  func setTags(noteID: String, titles: [String], expectedTags: [String:String]? = nil) throws {
    _ = try writableNote(noteID)
    if let expectedTags, tagSnapshot(noteID:noteID) != expectedTags { throw LibraryError.stale }
    let names = Set(try titles.map { try Self.name($0).lowercased() })
    try transaction { state in
      let joins = state.items.values.filter { $0.type == 6 && $0.fields["note_id"] == noteID }
      var current: Set<String> = []
      for join in joins {
        // A delta page can deliver a link before the tag or its decryption key.
        // Never turn edits to visible tags into deletes of unresolvable links.
        guard !join.hiddenByEncryption, join.libraryDeleted == 0,
          let tag = state.items[join.fields["tag_id"] ?? ""], tag.type == 5,
          !tag.hiddenByEncryption, tag.libraryDeleted == 0 else { continue }
        let name = tag.title.lowercased()
        if names.contains(name), current.insert(name).inserted { continue }
        guard join.fields["is_read_only"] != "1",
          join.libraryShare.isEmpty || data.settings.shareAccess?[join.libraryShare] == true
        else { throw LibraryError.readOnly }
        enqueue(join, in: &state, deleted: true)
      }
      for name in names.subtracting(current) {
        let tag: JoplinSyncItem
        if let existing = state.items.values.first(where: {
          $0.type == 5 && !$0.hiddenByEncryption && $0.libraryDeleted == 0 && $0.title.lowercased() == name
        }) {
          tag = existing
        } else {
          tag = Self.newRow(5, title: name)
          enqueue(tag, in: &state)
        }
        enqueue(Self.newRow(6, fields: ["note_id": noteID, "tag_id": tag.id]), in: &state)
      }
    }
  }
  func setTemplate(noteID: String, _ value: Bool) throws {
    let source = try writableNote(noteID)
    if !value {
      guard templates.contains(where: { $0.id == noteID }) else { return }
      try trashNote(id: noteID)
      return
    }
    if templates.contains(where: { $0.id == noteID }) { return }
    try transaction { state in
      let destination: JoplinSyncItem
      if let existing = state.items.values.first(where: {
        Self.isTemplates($0) && (try? writableNotebook($0.id)) != nil
      }) {
        destination = existing
      } else {
        let marker =
          "{\"net.lotsofnotes.mac-desktop\":{\"templateCatalog\":{\"v\":1,\"t\":"
          + String(Self.now()) + "}}}"
        destination = Self.newRow(2, title: "Templates", fields: ["user_data": marker])
        enqueue(destination, in: &state)
      }
      try duplicate(source, to: destination, in: &state)
    }
  }
  @discardableResult func createFromTemplate(id: String, notebookID: String) throws -> LibraryNote {
    guard templates.contains(where: { $0.id == id }), var source = data.items[id] else {
      throw LibraryError.unavailable
    }
    let target = try writableNotebook(notebookID)
    var created = ""
    let now = Date()
    for (token,value) in [("{{date}}",now.formatted(date:.numeric,time:.omitted)),
                          ("{{time}}",now.formatted(date:.omitted,time:.shortened)),
                          ("{{datetime}}",now.formatted(date:.numeric,time:.shortened))] {
      source.title = source.title.replacingOccurrences(of:token,with:value,options:.caseInsensitive)
      source.body = source.body.replacingOccurrences(of:token,with:value,options:.caseInsensitive)
    }
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.calendar = Calendar(identifier: .gregorian)
    for token in ["YYYY","yyyy","YY","MMMM","MMM","MM","M","DD","dd","D","EEEE","EEE","HH","H","hh","h","mm","m","ss","s","a"] {
      let placeholder = "{{" + token + "}}"
      guard source.title.contains(placeholder) || source.body.contains(placeholder) else { continue }
      formatter.dateFormat = ["YYYY":"yyyy","YY":"yy","DD":"dd","D":"d"][token] ?? token
      let value = formatter.string(from: now)
      source.title = source.title.replacingOccurrences(of: placeholder, with: value)
      source.body = source.body.replacingOccurrences(of: placeholder, with: value)
    }
    try transaction { state in created = try duplicate(source, to: target, in: &state) }
    guard let note = note(id: created) else { throw LibraryError.unavailable }
    return note
  }
}

extension LibraryStore {
  /// Pass the ID of an earlier copy to update it as more of the same edit arrives.
  @discardableResult func preserveFailedEdit(id:String,title:String,text:String,format:Int,
                                             clearSourceDraft:Bool = false, updating copyID:String? = nil) throws -> String {
    var row = try writableNote(id)
    guard [1,2].contains(format) else { throw LibraryError.unavailable }
    let existing = copyID.flatMap { data.items[$0] }.flatMap {
      $0.fields["is_conflict"] == "1" && $0.fields["conflict_original_id"] == id && $0.libraryDeleted == 0 ? $0.id : nil
    }
    row.id = existing ?? Self.id()
    row.title = title.components(separatedBy:.newlines).joined(separator:" ")
    row.body = text
    row.fields["markup_language"] = String(format)
    row.fields["is_conflict"] = "1"
    row.fields["conflict_original_id"] = id
    try transaction { state in
      if clearSourceDraft { state.settings.sourceDrafts?.removeValue(forKey:id) }
      if isProtected(noteID:id) { state.settings.locks.insert(row.id) }
      Self.transferStaging(from:id,to:row,in:&state)
      enqueue(row,in:&state)
    }
    return row.id
  }
  func setOffline(_ id:String,_ flag:Bool) throws {
    guard readablePin(id) else { throw LibraryError.unavailable }
    try transaction(local:false) { state in
      if state.settings.offlineBooks == nil { state.settings.offlineBooks = [] }
      if flag { state.settings.offlineBooks?.insert(id) } else { state.settings.offlineBooks?.remove(id) }
    }
  }
}
