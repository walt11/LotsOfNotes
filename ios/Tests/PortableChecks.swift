import Foundation

private struct Failure: Error { let reason: String }
private func check(_ test: Bool, _ reason: String) throws {
  if !test { throw Failure(reason: reason) }
}
@main struct PortableChecks {
  @MainActor static func main() async throws {
    let fm = FileManager.default
    let root = fm.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? fm.removeItem(at: root) }
    let a = try LibraryStore(directory: root.appendingPathComponent("source"))
    let movie = LibraryStore.id(), photo = LibraryStore.id(), other = LibraryStore.id()
    let media = "<video><source src=':/\(movie)'><img src=':/\(other)'></video>"
      + "<source src=':/\(other)'><pre><video><source src=':/\(other)'></video></pre>"
      + "<a data-lon-image=':/\(photo)' href=':/\(other)'>Map</a>"
    let example = LibraryStore.newRow(1, body: media, fields: ["markup_language": "2"])
    try check(NoteReferences.ids(example) == [movie,photo], "only visible media references")
    let main = try a.createNotebook(title: "Trip 🚆")
    let sub = try a.createNotebook(title: "Plans", parentID: main.id)
    let name = "First (copy)"
    let target = try a.createNote(notebookID: main.id, title: name, body: "## Example")
    let note = try a.createNote(notebookID: sub.id, title: name)
    let text = root.appendingPathComponent("test.txt")
    try "Full resolution".write(to: text, atomically: true, encoding: .utf8)
    let file = try a.attachFile(text, to: note.id)
    let body =
      "[label](:/" + target.id + "#Example) [asset](:/" + file.id + ")\n\n`[literal](:/" + target.id
      + ")`"
    try a.saveNote(
      id: note.id, title: name, body: body, expectedUpdatedAt: a.note(id: note.id)!.updatedAt,
      markupLanguage: 1)
    try check(a.offlineResourceIDs(notebookID:main.id).contains(file.id),"parent pin omitted nested files")
    try a.setOffline(note.id,true)
    try check(a.offlineResourceIDs(notebookID:note.id).contains(file.id),"note pin omitted file")
    try a.setOffline(note.id,false)
    try check(a.data.activity[note.id]?.first?.action == "Saved locally","save activity")
    try a.setMembership(noteID: note.id, notebookID: main.id, included: true)
    try a.setTags(noteID: note.id, titles: ["travel"])
    try a.setNotePinned(id:note.id,true)
    try a.setNoteShortcut(id:target.id,true)
    try a.setNotebookCover("book-blue",id:main.id)
    try a.arrangeNotes(notebookID:main.id,orderedIDs:[target.id,note.id],previousOrder:nil)
    try a.setOrganization("sort.book:" + sub.id,"title:asc")
    try a.transaction { state in
      var open = state.items[note.id]!
      open.fields["is_todo"] = "1"
      open.fields["todo_due"] = "1700100000000"
      open.fields["user_created_time"] = "1700000000000"
      open.fields["user_updated_time"] = "1700010000000"
      a.enqueue(open, in: &state, touch: false)
      var done = state.items[target.id]!
      done.fields["is_todo"] = "1"
      done.fields["todo_completed"] = "1700200000000"
      a.enqueue(done, in: &state)
    }
    let folder = root.appendingPathComponent("portable")
    let pkg = try await PortableNotes.export(
      a.notes, extraBooks: [main.id], to: folder, store: a, verify: { _ in },
      markdown: { $0.body }, fetch: { _ in throw LibraryError.noLocalFile }, progress: { _ in })
    try check(pkg.notes.count == 2 && pkg.files.count == 1 && pkg.external.isEmpty, "manifest")
    for key in [pkg.notes[0].id,pkg.files[0].id,main.id] {
      let part = try pkg.prepare(from:folder,selection:key)
      defer { part.remove() }
      let restored = try LibraryStore(directory:root.appendingPathComponent(UUID().uuidString))
      try restored.importPortable(part)
      try check(restored.notes.count == (key == main.id ? 2 : 1), "selective restore scope")
      if key == pkg.files[0].id {
        guard let id=part.map[key], let note=restored.notes.first else { throw Failure(reason:"file selection") }
        try check(id != key && restored.localResourceURL(id:id,noteID:note.id) != nil,"file-only restore")
      }
    }
    let zip = root.appendingPathComponent("notes.zip")
    try CollectionArchive.compress(folder, to: zip)
    let extracted = root.appendingPathComponent("extracted")
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
    proc.arguments = ["-x", "-k", zip.path, extracted.path]
    try proc.run()
    proc.waitUntilExit()
    try check(proc.terminationStatus == 0, "ZIP extraction")
    for from in [extracted] + CommandLine.arguments.dropFirst().map({ URL(fileURLWithPath: $0) }) {
      let m = try PortableNotes.manifest(at: from)
      let verification = try m.prepare(from:from,verifyOnly:true)
      try check(verification.bodies.isEmpty,"verification retained note text")
      let staged = try fm.contentsOfDirectory(atPath:verification.temp.path)
      try check(staged.isEmpty,"verification staged files")
      verification.remove()
      let batch = try m.prepare(from: from)
      defer { batch.remove() }
      let dest = root.appendingPathComponent(UUID().uuidString)
      try LibraryStore(directory: dest).importPortable(batch)
      let b = try LibraryStore(directory: dest)
      try check(b.notes.count == 2 && b.notebooks.count == 3, "new library and parent")
      guard let one = b.notes.first(where: { $0.body.contains("[label]") }),
        let two = b.notes.first(where: { $0.id != one.id }), let mapped = batch.map[m.files[0].id],
        let url = b.localResourceURL(id: mapped, noteID: one.id)
      else { throw Failure(reason: "missing asset") }
      try check(
        one.body.contains("](:/" + two.id + "#Example)")
          && one.body.contains("](:/" + mapped + ")"), "links")
      try check(
        one.notebookIDs.contains(two.notebookID) && one.notebookID != two.notebookID, "membership")
      try check(
        b.notebooks.first(where: { $0.id == one.notebookID })?.parentID == two.notebookID, "nesting"
      )
      try check(
        b.tags.contains(where: { one.tagIDs.contains($0.id) && $0.title == "travel" }), "tag")
      try check(try Data(contentsOf: url) == Data(contentsOf: text), "attachment bytes")
      try check(one.nativeTask && !two.nativeTask, "task state")
      try check(b.data.items[one.id]?.fields["todo_due"] == "1700100000000"
        && b.data.items[two.id]?.fields["todo_completed"] == "1700200000000", "task dates")
      try check(one.pinned && two.shortcut && b.coverValues[two.notebookID] == "book-blue" &&
        b.manualOrders[two.notebookID] == [two.id,one.id] &&
        b.preferences.listSorts?["book:" + one.notebookID]?.wire == "title:asc","restored organization")
      try check(one.createdAt == 1700000000000
        && b.data.items[one.id]?.fields["user_updated_time"] == "1700010000000"
        && one.updatedAt > 1700010000000, "historical dates, fresh sync revision")
      print(
        "PASS: fresh library, nested notebooks, duplicate titles, membership, original file, link fragment and tag from "
          + from.lastPathComponent)
    }
    if let output = ProcessInfo.processInfo.environment["LOTS_PORTABLE_OUTPUT"] {
      try fm.copyItem(at: extracted, to: URL(fileURLWithPath: output))
    }
    var long = pkg
    let title = String(repeating:"x",count:129)
    long.books[0] = .init(id:pkg.books[0].id,title:title,parent:"")
    let longBatch = try long.prepare(from:folder)
    defer { longBatch.remove() }
    let restoredLong = try LibraryStore(directory:root.appendingPathComponent("long-name"))
    try restoredLong.importPortable(longBatch)
    try check(restoredLong.notebooks.contains(where:{$0.title==title}),"preserve long notebook names")
    let vectorURL = URL(fileURLWithPath:#filePath).deletingLastPathComponent().deletingLastPathComponent()
      .deletingLastPathComponent().appendingPathComponent("tests/portable-encryption.json")
    let vector = try JSONDecoder().decode([String:String].self, from:Data(contentsOf:vectorURL))
    let ciphertext = Data(base64Encoded:vector["fileBase64"]!)!
    let cipher = try PortableCipher(password:vector["password"]!,header:ciphertext)
    try check(try cipher.open(ciphertext,path:vector["path"]!) == Data(vector["plaintext"]!.utf8),"shared cipher vector")
    try check((try? cipher.open(ciphertext,path:"renamed")) == nil,"path substitution")
    let encrypted = root.appendingPathComponent("encrypted")
    try fm.copyItem(at:folder,to:encrypted)
    try pkg.encrypt(in:encrypted,password:vector["password"]!)
    try check((try? PortableNotes.readPackage(at:encrypted,password:"incorrect")) == nil,"wrong password")
    let (read,secret) = try PortableNotes.readPackage(at:encrypted,password:vector["password"]!)
    try check(read == pkg && secret != nil, "encrypted manifest")
    let encryptedRestore = try read.prepare(from:encrypted,cipher:secret)
    defer { encryptedRestore.remove() }
    try PortableNotes.testRestore(encryptedRestore)
    let damaged = encrypted.appendingPathComponent(pkg.files[0].path)
    var bytes = try Data(contentsOf:damaged)
    bytes[bytes.count - 1] ^= 1
    try bytes.write(to:damaged)
    try check((try? read.prepare(from:encrypted,cipher:secret)) == nil,"damaged encrypted attachment")
    print("PASS: renderer cipher interop, encrypted restore, tamper rejection")
    let asset = folder.appendingPathComponent(pkg.files[0].path)
    try "modified".write(to: asset, atomically: true, encoding: .utf8)
    do {
      let batch = try pkg.prepare(from: folder)
      batch.remove()
      throw Failure(reason: "accepted a changed file")
    } catch is LibraryError {}
    try fm.removeItem(at: asset)
    try fm.createSymbolicLink(at: asset, withDestinationURL: text)
    do {
      let batch = try pkg.prepare(from: folder)
      batch.remove()
      throw Failure(reason: "accepted a symbolic link")
    } catch is LibraryError {}
    print("PASS: tampering and linked files rejected")
    let deep = try LibraryStore(directory:root.appendingPathComponent("deep-library"))
    var parent: String?
    for i in 1...18 {
      parent = try deep.createNotebook(title:String(repeating:"旅📖",count:15) + String(i),parentID:parent).id
    }
    _ = try deep.createNote(notebookID:parent!,title:"At the end",body:"deep text")
    let dir = root.appendingPathComponent("deep-export")
    _ = try await PortableNotes.export(deep.notes, extraBooks:[], to:dir, store:deep, verify:{ _ in },
      markdown:{ $0.body },fetch:{ _ in throw LibraryError.noLocalFile }, progress:{ _ in })
    let package = try PortableNotes.manifest(at:dir)
    let prepared = try package.prepare(from:dir)
    defer { prepared.remove() }
    let targetStore = try LibraryStore(directory:root.appendingPathComponent("deep-restored"))
    try targetStore.importPortable(prepared)
    let restored = targetStore.notes.first!
    let chain = LibraryStore.ancestors(restored.notebookID,in:targetStore.data)
    try check(chain?.count == 19 && restored.body == "deep text", "deep export lost a parent or content")
    print("PASS: deeply nested Unicode notebook package restored with every parent")
  }
}
