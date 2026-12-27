import CommonCrypto
import CryptoKit
import Foundation
import JavaScriptCore

// Share only the link/path grammar with the desktop renderer. JavaScriptCore
// gets JSON values and the bundled pure script, never a bridge or note code.
private final class PackageFormat {
  private let context: JSContext
  private let call: JSValue
  init() throws {
    guard let url = Bundle.main.url(forResource: "portable-format", withExtension: "js"),
      let js = JSContext()
    else { throw PortableNotes.bad }
    js.evaluateScript(try String(contentsOf: url, encoding: .utf8))
    guard let fn = js.evaluateScript("LotsPortableFormat.calls"), !fn.isUndefined else {
      throw PortableNotes.bad
    }
    context = js
    call = fn
  }
  func run<T: Decodable>(_ method: String, _ args: [Any], as: T.Type) throws -> T {
    let input = try JSONSerialization.data(withJSONObject: args)
    context.exception = nil
    guard let raw = call.call(withArguments: [method, String(decoding: input, as: UTF8.self)]),
      context.exception == nil, raw.isString, let value = raw.toString()
    else { throw PortableNotes.bad }
    return try JSONDecoder().decode(T.self, from: Data(value.utf8))
  }
}

struct PortableNotes: Codable, Equatable {
  struct Book: Codable, Equatable {
    let id, title, parent: String
    var shortcut: Bool?
    var cover, sort: String?
    var order: [String]?
  }
  struct ToDo: Codable, Equatable { let due, completed: Int64 }
  struct Page: Codable, Equatable {
    let id, title: String
    let books, tags: [String]
    let language: Int
    var createdAt, editedAt: Int64?
    var task: ToDo?
    var pinned, shortcut: Bool?
    var path = "", sourceHash = "", hash = ""
  }
  struct Asset: Codable, Equatable {
    let id, title: String
    var path = "", hash = ""
  }
  struct ViewText: Decodable {
    let body: String
    let external: [String]
  }
  var format = "LotsOfNotes/1"
  var books = [Book](), notes = [Page](), files = [Asset]()
  var external = [String]()
  var missingFiles: Int?
  var attachmentsIncluded: Bool?
  static var bad: LibraryError {
    .disk(
      "Invalid or incomplete package. Choose the folder containing LotsOfNotes.json and its original files."
    )
  }
  static var changed: LibraryError {
    .disk(
      "The note or file changed. Use the original package or import edited Markdown separately.")
  }
  static func digest(_ data: Data) -> String { hex(SHA256.hash(data: data)) }
  static func hex(_ bytes: SHA256.Digest) -> String {
    bytes.map { String(format: "%02x", $0) }.joined()
  }
  static func fileDigest(_ url: URL) throws -> String {
    let stream = try FileHandle(forReadingFrom: url)
    defer { try? stream.close() }
    var h = SHA256()
    while let data = try stream.read(upToCount: 1 << 20), !data.isEmpty {
      try Task.checkCancellation()
      h.update(data: data)
    }
    return hex(h.finalize())
  }
  func object() throws -> Any { try JSONSerialization.jsonObject(with: JSONEncoder().encode(self)) }
  // Never use an archive path as a destination or let it cross a symlink.
  private static func file(_ root: URL, _ relative: String, limit: Int = 64 << 20) throws -> URL {
    let parts = relative.components(separatedBy: "/")
    var url = root
    for part in parts {
      guard !part.isEmpty, !part.hasPrefix("."), !part.contains("\\"), !part.contains(":") else {
        throw bad
      }
      url = url.appendingPathComponent(part)
      let info = try url.resourceValues(forKeys: [.isSymbolicLinkKey, .isAliasFileKey])
      guard info.isSymbolicLink != true, info.isAliasFile != true else { throw bad }
    }
    let attrs = try FileManager.default.attributesOfItem(atPath: url.path)
    guard attrs[.type] as? FileAttributeType == .typeRegular,
      (attrs[.referenceCount] as? NSNumber)?.intValue == 1,
      let size = attrs[.size] as? NSNumber, size.intValue <= limit
    else { throw bad }
    return url
  }
  static func manifest(at root: URL) throws -> PortableNotes {
    let bytes = try Data(contentsOf: file(root, "LotsOfNotes.json", limit: 16 << 20))
    let manifest = try JSONDecoder().decode(Self.self, from: bytes)
    guard try PackageFormat().run("validate", [manifest.object()], as: Bool.self) else { throw bad }
    return manifest
  }
  struct Prepared {
    let manifest: PortableNotes
    let map: [String: String], bodies: [String: String]
    let temp: URL
    func remove() { try? FileManager.default.removeItem(at: temp) }
  }
  func prepare(from root: URL, verifyOnly: Bool = false, selection: String = "", cipher: PortableCipher? = nil) throws -> Prepared {
    guard !selection.isEmpty, !verifyOnly else { return try stage(root, cipher:cipher, verifyOnly:verifyOnly) }
    let fmt = try PackageFormat()
    guard try fmt.run("validate", [object()], as: Bool.self) else { throw Self.bad }
    var part = try fmt.run("subset", [object(),selection], as: Self.self)
    if files.contains(where: { $0.id == selection }) {
      return try part.stage(root, cipher:cipher, verifyOnly:false, fileID:selection)
    }
    var used = Set<String>()
    for page in part.notes {
      try Task.checkCancellation()
      let data = try Self.readFile(root, "Source/" + page.id + ".txt", cipher)
      guard Self.digest(data) == page.sourceHash, let source = String(data:data, encoding:.utf8)
        else { throw Self.changed }
      used.formUnion(try fmt.run("references", [source,page.language], as:[String].self))
    }
    part.files.removeAll { !used.contains($0.id) }
    return try part.stage(root, cipher:cipher, verifyOnly:false)
  }
  private func stage(_ root: URL, cipher:PortableCipher?, verifyOnly: Bool, fileID:String? = nil) throws -> Prepared {
    let fmt = try PackageFormat()
    guard try fmt.run("validate", [object()], as: Bool.self) else { throw Self.bad }
    let manager = FileManager.default
    let temp = manager.temporaryDirectory.appendingPathComponent(
      "Import-" + UUID().uuidString, isDirectory: true)
    try manager.createDirectory(
      at: temp, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
    #if os(iOS)
    try manager.setAttributes([.protectionKey:FileProtectionType.complete],ofItemAtPath:temp.path)
    #endif
    var keep = false
    defer { if !keep { try? manager.removeItem(at: temp) } }
    var map = [String: String]()
    var bodies = [String: String]()
    for key in books.map(\.id) + notes.map(\.id) + files.map(\.id) { map[key] = LibraryStore.id() }
    for f in files {
      try Task.checkCancellation()
      let url = try Self.file(root, f.path, limit: Int(UInt32.max) - 1)
      let size = try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? 0
      if !verifyOnly { try LibraryStore.requireSpace(at:temp,bytes:Int64(size)) }
      if let cipher {
        let bytes = try Self.readFile(root, f.path, cipher)
        guard Self.digest(bytes) == f.hash else { throw Self.changed }
        if !verifyOnly { try bytes.write(to:temp.appendingPathComponent(f.id),options:.withoutOverwriting) }
        continue
      }
      if verifyOnly {
        guard try Self.fileDigest(url) == f.hash else { throw Self.changed }
        continue
      }
      let copy = temp.appendingPathComponent(f.id)
      try manager.copyItem(at: url, to: copy)
      guard try Self.fileDigest(Self.file(temp, f.id, limit: Int(UInt32.max) - 1)) == f.hash else {
        throw Self.changed
      }
    }
    var total = 0
    for page in notes {
      try Task.checkCancellation()
      if let fileID, let fresh = map[fileID] {
        bodies[page.id] = "[Open attachment](:/\(fresh))"
        continue
      }
      let bytes = try Self.readFile(root, "Source/" + page.id + ".txt", cipher)
      total += bytes.count
      guard total <= 256 << 20 else {
        throw LibraryError.disk(
          "Import smaller collections. This package has over 256 MiB of note text.")
      }
      guard Self.digest(bytes) == page.sourceHash,
        try Self.digest(Self.readFile(root, page.path, cipher)) == page.hash,
        let source = String(data: bytes, encoding: .utf8)
      else { throw Self.changed }
      let restored = try fmt.run("restore", [source, page.language, map], as: String.self)
      if !verifyOnly { bodies[page.id] = restored }
    }
    keep = true
    return Prepared(manifest: self, map: map, bodies: bodies, temp: temp)
  }
  @MainActor static func export(
    _ selection: [LibraryNote], extraBooks: Set<String>, to folder: URL, store: LibraryStore,
    verify: (LibraryNote) throws -> Void, markdown: (LibraryNote) async throws -> String,
    fetch: (String) async throws -> Void, progress: (Int) -> Void
  ) async throws -> PortableNotes {
    var package = Self()
    var recorded = Set<String>()
    var files = [String: LibraryNote]()
    let fm = FileManager.default
    let fmt = try PackageFormat()
    let allBooks = Dictionary(uniqueKeysWithValues: store.notebooks.map { ($0.id, $0) })
    let allTags = Dictionary(uniqueKeysWithValues: store.tags.map { ($0.id, $0.title) })
    let selectedIDs = Set(selection.map(\.id))
    func include(_ id: String, depth: Int = 0) throws {
      if recorded.contains(id) { return }
      guard depth < 64, let b = allBooks[id], b.deletedAt == 0, b.shareID.isEmpty,
        !store.isProtected(notebookID: id),
        store.canRead(notebookID: id)
      else { throw LibraryError.disk("Portable export requires unprotected private notebooks.") }
      if let parent = b.parentID, !parent.isEmpty { try include(parent, depth: depth + 1) }
      let order = store.manualOrders[id]?.filter { selectedIDs.contains($0) }
      package.books.append(.init(id: id, title: b.title, parent: b.parentID ?? "",
        shortcut: b.shortcut ? true : nil, cover: store.coverValues[id],
        sort: store.preferences.listSorts?[LibraryPreferences.notebookSortKey(id)]?.wire,
        order: order?.isEmpty == false ? order : nil))
      recorded.insert(id)
    }
    // A hidden Joplin row must not turn a whole-book export into a silently partial backup.
    for id in extraBooks.sorted() { try include(id) }
    if !extraBooks.isEmpty
      && store.data.items.values.contains(where: {
        ($0.type == 1 || $0.type == 2) && $0.libraryDeleted == 0
          && extraBooks.contains($0.libraryParent) && $0.hiddenByEncryption
      })
    {
      throw LibraryError.disk(
        "A locked item is inside this notebook. Unlock it in Joplin or export selected notes.")
    }
    for n in selection {
      try verify(n)
      guard n.deletedAt == 0, n.shareID.isEmpty, !n.isConflict, !store.isProtected(noteID: n.id),
        let row = store.data.items[n.id]
      else {
        throw LibraryError.disk(
          "Choose private notes without locks or conflicts for portable export.")
      }
      let bookIDs = [n.notebookID] + n.notebookIDs.sorted()
      for id in bookIDs { try include(id) }
      let editedAt = Int64(row.fields["user_updated_time"] ?? "") ?? 0
      let task = row.fields["is_todo"] == "1"
        ? ToDo(due: Int64(row.fields["todo_due"] ?? "") ?? 0,
          completed: Int64(row.fields["todo_completed"] ?? "") ?? 0) : nil
      package.notes.append(
        .init(
          id: n.id, title: n.title, books: bookIDs,
          tags: n.tagIDs.compactMap { allTags[$0] }.sorted(), language: n.markupLanguage,
          createdAt: n.createdAt > 0 ? n.createdAt : nil,
          editedAt: editedAt > 0 ? editedAt : (n.updatedAt > 0 ? n.updatedAt : nil), task: task,
          pinned: n.pinned ? true : nil, shortcut: n.shortcut ? true : nil))
      for id in store.resourceIDs(in: row).sorted() where files[id] == nil {
        if store.data.items[id]?.type == 1 { continue }
        guard let r = store.resource(id: id, noteID: n.id) else {
          throw LibraryError.disk(
            "A referenced file is unavailable. Sync and review the note before exporting.")
        }
        files[id] = n
        let title = (r.title as NSString).lastPathComponent.replacingOccurrences(of: ":", with: "-")
          .replacingOccurrences(of: "\\", with: "-")
        package.files.append(
          .init(id: id, title: title.isEmpty || title.hasPrefix(".") ? "Attachment" : title))
      }
    }
    let paths = try fmt.run("paths", [package.object()], as: [String: String].self)
    for name in ["Notes", "Assets", "Source"] {
      try fm.createDirectory(
        at: folder.appendingPathComponent(name), withIntermediateDirectories: true)
    }
    for index in package.files.indices {
      try Task.checkCancellation()
      let id = package.files[index].id
      guard let n = files[id], let path = paths[id] else { throw bad }
      try verify(n)
      if try await !store.verifyCachedBlob(id:id) { try await fetch(id) }
      try verify(n)
      guard let source = store.localResourceURL(id: id, noteID: n.id) else {
        throw LibraryError.noLocalFile
      }
      let size = Int64(try source.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? 0)
      guard size <= Int64.max / 3 else { throw bad }
      try LibraryStore.requireSpace(at:folder, bytes:size * 3)
      let dest = folder.appendingPathComponent(path)
      package.files[index].path = path
      let initial = store.data.items[id]
      let hash = try await Task.detached(priority: .utility) {
        try FileManager.default.copyItem(at: source, to: dest)
        return try Self.fileDigest(dest)
      }.value
      guard store.data.items[id] == initial else { throw LibraryError.stale }
      package.files[index].hash = hash
      try verify(n)
    }
    var outside = Set<String>()
    var total = 0
    for (i, n) in selection.enumerated() {
      try Task.checkCancellation()
      try verify(n)
      let text = try await markdown(n)
      try verify(n)
      guard let path = paths[n.id] else { throw bad }
      let view = try fmt.run("render", [text, path, paths], as: ViewText.self)
      outside.formUnion(view.external)
      let dest = folder.appendingPathComponent(path)
      try fm.createDirectory(
        at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
      let data = Data(view.body.utf8)
      let source = Data(n.body.utf8)
      total += source.count
      guard total <= 256 << 20, source.count <= 64 << 20, data.count <= 64 << 20 else {
        throw LibraryError.disk(
          "This collection is too large to restore. Export smaller collections.")
      }
      try data.write(to: dest, options: .withoutOverwriting)
      try source.write(
        to: folder.appendingPathComponent("Source/" + n.id + ".txt"), options: .withoutOverwriting)
      package.notes[i].path = path
      package.notes[i].hash = digest(data)
      package.notes[i].sourceHash = digest(source)
      progress(i + 1)
    }
    package.external = outside.sorted()
    let current = Dictionary(uniqueKeysWithValues: store.notebooks.map { ($0.id, $0) })
    guard
      recorded.allSatisfy({ id in
        store.canRead(notebookID: id) && !store.isProtected(notebookID: id)
          && current[id] == allBooks[id]
      })
    else { throw LibraryError.stale }
    guard try fmt.run("validate", [package.object()], as: Bool.self) else { throw bad }
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
    let manifest = try encoder.encode(package)
    guard manifest.count <= 16 << 20 else {
      throw LibraryError.disk("Export smaller collections so the manifest fits.")
    }
    try manifest.write(
      to: folder.appendingPathComponent("LotsOfNotes.json"), options: .withoutOverwriting)
    return package
  }
}

extension LibraryStore {
  // The interactive editor limits new names to 128 characters. Preserve
  // longer synced names already validated against the portable schema.
  private static func importedName(_ text: String) throws -> String {
    guard !text.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty,
          !text.contains(where: { $0.isNewline }), !text.contains("\0"),
          text.utf16.count <= 8192 else { throw LibraryError.invalidName }
    return text
  }
  // Every destination has a fresh ID. Files, joins, memberships, and outbound
  // changes are committed with the notes. A failure rolls the batch back.
  @discardableResult func importPortable(_ batch: PortableNotes.Prepared) throws -> String {
    guard !applicationLocked else { throw LibraryError.unavailable }
    try Self.requireSpace(at:directory)
    let pkg = batch.manifest
    let map = batch.map
    let allowed = Set(map.values)
    let root = Self.newRow(2, title: "Imported notes " + String(Self.id().prefix(6)))
    try transaction(recoverySnapshot:true) { state in
      guard map.values.allSatisfy({ state.items[$0] == nil }) else { throw LibraryError.invalidID }
      enqueue(root, in: &state)
      for b in pkg.books {
        guard let id = map[b.id], let parent = b.parent.isEmpty ? root.id : map[b.parent] else {
          throw PortableNotes.bad
        }
        enqueue(
          Self.newRow(2, title: try Self.importedName(b.title), fields: ["parent_id": parent], id: id),
          in: &state)
      }
      for b in pkg.books {
        guard let id = map[b.id] else { throw PortableNotes.bad }
        if let cover = b.cover { try setOrganization("cover." + id, cover, in:&state) }
        if let sort = b.sort { try setOrganization("sort.book:" + id, sort, in:&state) }
        if let order = b.order, !order.isEmpty {
          try setOrganization("order." + id, order.compactMap { map[$0] }.joined(separator:","), in:&state)
        }
        if b.shortcut == true { try setOrganization("star." + id, "1", in:&state) }
      }
      for f in pkg.files {
        guard let id = map[f.id] else { throw PortableNotes.bad }
        let url = batch.temp.appendingPathComponent(f.id)
        let row = try Self.resourceRow(url, name: f.title, id: id, share: "")
        try installBlob(url, for: row)
        enqueue(row, in: &state)
      }
      var tags = [String: String]()
      for t in state.items.values
      where t.type == 5 && !t.hiddenByEncryption && t.libraryDeleted == 0 && t.libraryShare.isEmpty
      {
        tags[t.title.lowercased()] = t.id
      }
      for n in pkg.notes {
        guard let id = map[n.id], let body = batch.bodies[n.id], let key = n.books.first,
          let parent = map[key]
        else { throw PortableNotes.bad }
        var fields = ["parent_id": parent, "markup_language": String(n.language)]
        if let created = n.createdAt {
          fields["created_time"] = String(created)
          fields["user_created_time"] = String(created)
        }
        if let edited = n.editedAt { fields["user_updated_time"] = String(edited) }
        if let task = n.task {
          fields["is_todo"] = "1"
          fields["todo_due"] = String(task.due)
          fields["todo_completed"] = String(task.completed)
        }
        let note = Self.newRow(1, title: n.title, body: body, fields: fields, id: id)
        guard NoteReferences.ids(note, includeAliases: true).isSubset(of: allowed) else {
          throw PortableNotes.bad
        }
        // newRow already supplied a current sync revision. Keep the separate
        // original user timestamp so a second export preserves it too.
        enqueue(note, in: &state, touch: false)
        if n.pinned == true { try setOrganization("pin." + id, "1", in:&state) }
        if n.shortcut == true { try setOrganization("star." + id, "1", in:&state) }
        for book in n.books.dropFirst() {
          guard let other = map[book] else { throw PortableNotes.bad }
          try setOrganization("member." + id + "." + other, "", in: &state)
        }
        for name in Set(try n.tags.map { try Self.importedName($0).lowercased() }) {
          if tags[name] == nil {
            let row = Self.newRow(5, title: name)
            enqueue(row, in: &state)
            tags[name] = row.id
          }
          if let tagID = tags[name] {
            enqueue(Self.newRow(6, fields: ["tag_id": tagID, "note_id": id]), in: &state)
          }
        }
      }
    }
    return root.title
  }
}


// One KDF per package. Each file authenticates its exact portable path and has
// its own nonce. Keep passwords and derived keys out of settings and the ZIP.
struct PortableCipher {
  static let magic = Data("LONENC01".utf8)
  static let maxSize = 64 << 20
  private let salt: Data
  private let key: SymmetricKey
  static var invalid: LibraryError {
    .disk("Unable to open this encrypted backup. Check the password and file integrity.")
  }

  init(password: String, header: Data? = nil) throws {
    guard !password.isEmpty else { throw Self.invalid }
    let bytes: Data
    if let header {
      guard header.count >= 52, header.starts(with: Self.magic) else { throw Self.invalid }
      bytes = header.subdata(in: 8..<24)
    } else {
      bytes = SymmetricKey(size: .bits128).withUnsafeBytes { Data($0) }
    }
    var raw = [UInt8](repeating: 0, count: 32)
    defer { _ = raw.withUnsafeMutableBytes { $0.initializeMemory(as: UInt8.self, repeating: 0) } }
    let status = password.withCString { ptr in
      bytes.withUnsafeBytes { buf in
        CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), ptr, password.utf8.count,
          buf.bindMemory(to: UInt8.self).baseAddress, 16, CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
          600_000, &raw, 32)
      }
    }
    guard status == kCCSuccess else { throw Self.invalid }
    key = SymmetricKey(data: raw)
    salt = bytes
  }
  func open(_ data: Data, path: String) throws -> Data {
    guard data.count >= 52, data.starts(with: Self.magic + salt) else { throw Self.invalid }
    do {
      let box = try AES.GCM.SealedBox(combined: data.dropFirst(24))
      return try AES.GCM.open(box, using: key, authenticating: Data(path.utf8))
    } catch { throw Self.invalid }
  }
  func seal(_ data: Data, path: String) throws -> Data {
    guard let sealed = try AES.GCM.seal(data, using: key, authenticating: Data(path.utf8)).combined
      else { throw Self.invalid }
    return Self.magic + salt + sealed
  }
}

extension PortableNotes {
  static func readPackage(at root: URL, password: String) throws -> (PortableNotes, PortableCipher?) {
    let path = "LotsOfNotes.json"
    let bytes = try Data(contentsOf: file(root, path, limit: (16 << 20) + 52))
    if !bytes.starts(with: PortableCipher.magic) {
      guard password.isEmpty else { throw PortableCipher.invalid }
      return (try manifest(at:root), nil)
    }
    let cipher = try PortableCipher(password: password, header: bytes)
    let manifest = try JSONDecoder().decode(Self.self, from: cipher.open(bytes, path:path))
    guard try PackageFormat().run("validate", [manifest.object()], as: Bool.self) else { throw bad }
    return (manifest, cipher)
  }
  private static func readFile(_ root:URL, _ path:String, _ cipher:PortableCipher?) throws -> Data {
    let data = try Data(contentsOf: file(root, path, limit: PortableCipher.maxSize + (cipher == nil ? 0 : 52)))
    return try cipher?.open(data, path:path) ?? data
  }
  func encrypt(in root:URL, password:String) throws {
    let cipher = try PortableCipher(password:password)
    let paths = files.map(\.path) + notes.map(\.path) + notes.map { "Source/" + $0.id + ".txt" } + ["LotsOfNotes.json"]
    for path in paths {
      try Task.checkCancellation()
      let url = try Self.file(root, path, limit: Int(UInt32.max))
      guard (try url.resourceValues(forKeys:[.fileSizeKey]).fileSize ?? Int.max) <= PortableCipher.maxSize
        else { throw LibraryError.disk("Encrypted backups on this device support files up to 64 MiB each.") }
      let sealed = try cipher.seal(Data(contentsOf:url), path:path)
      try sealed.write(to:url, options:.atomic)
    }
  }
  // Test the actual database import path, including resource installation, in
  // an unconnected library that is never published to widgets or sync.
  @MainActor static func testRestore(_ batch:Prepared) throws {
    let scratch = batch.temp.appendingPathComponent("restore-"+UUID().uuidString)
    defer { try? FileManager.default.removeItem(at:scratch) }
    try LibraryStore(directory:scratch).importPortable(batch)
    let reopened = try LibraryStore(directory:scratch)
    for note in batch.manifest.notes {
      guard let id = batch.map[note.id], let row = reopened.data.items[id],
        row.type == 1, row.body == batch.bodies[note.id], row.title == note.title else { throw changed }
    }
    for file in batch.manifest.files {
      guard let id = batch.map[file.id], let url = reopened.syncResourceURL(id:id),
        try fileDigest(url) == file.hash else { throw changed }
    }
  }
}
