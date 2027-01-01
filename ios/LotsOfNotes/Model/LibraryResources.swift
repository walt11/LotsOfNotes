import CryptoKit
import Foundation
import JavaScriptCore
import UniformTypeIdentifiers

@MainActor enum NoteReferences {
  // Tokenize complete quoted attribute values so text in alt/title cannot grant a file.
  static let tokens = try! NSRegularExpression(
    pattern: #"(?is)<!--.*?(?:-->|$)|</?[a-z][\w:-]*+(?:[^<>"']++|"[^"]*+"|'[^']*+')*+>"#)
  static let tag = try! NSRegularExpression(pattern: #"(?i)^<(/?)([a-z][\w:-]*)"#)
  static let attributes = try! NSRegularExpression(
    pattern: #"(?is)\s+([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?"#)
  static let hidden = Set([
    "script", "style", "pre", "code", "template", "textarea", "iframe", "object", "svg", "math",
    "noscript", "head", "button", "select", "canvas",
  ])
  private static let voidElements = Set(["area","base","br","col","embed","hr","img","input","link",
    "meta","param","source","track","wbr"])
  // Use the same packaged Markdown parser as the editor. A JavaScriptCore
  // context has no DOM, filesystem, or network bindings. Only the packaged
  // library is evaluated; note contents are supplied as ordinary arguments.
  static let renderMarkdown: JSValue? = {
    guard let url = Bundle.main.url(forResource: "marked.min", withExtension: "js"),
      let library = try? String(contentsOf: url, encoding: .utf8), let context = JSContext()
    else { return nil }
    context.evaluateScript(library)
    return context.evaluateScript(
      "(source) => marked.parse(source, { mangle: false, headerIds: false })")
  }()
  static func renderedBody(_ item: JoplinSyncItem) -> String? {
    if item.fields["markup_language"] == "2" { return item.body }
    guard let html = renderMarkdown?.call(withArguments: [item.body]), html.isString else {
      return nil
    }
    return html.toString()
  }
  static func ids(_ item: JoplinSyncItem, includeAliases: Bool = false) -> Set<String> {
    var result = Set<String>()
    guard let source = renderedBody(item) else { return [] }
    let text = source as NSString
    var ignored: [String] = []
    for match in tokens.matches(in: source, range: NSRange(location: 0, length: text.length)) {
      let raw = text.substring(with: match.range)
      let element = raw as NSString
      let all = NSRange(location: 0, length: element.length)
      guard let name = tag.firstMatch(in: raw, range: all) else { continue }
      let label = element.substring(with: name.range(at: 2)).lowercased()
      if element.substring(with: name.range(at: 1)) == "/" {
        if let i = ignored.lastIndex(of: label) { ignored.removeSubrange(i...) }
        continue
      }
      // Only a direct source of a visible player is an alternate media link.
      // A stray source or a hidden fallback must not authorize a local file.
      let player = label == "video" || label == "audio"
      let directSource = label == "source" && ignored.count == 1
        && (ignored.first == "video" || ignored.first == "audio")
      let visible = ignored.isEmpty
      if (player || hidden.contains(label) || !visible) && !Self.voidElements.contains(label)
        && !raw.hasSuffix("/>") { ignored.append(label) }
      guard directSource || (visible && (player || ["a","img","span"].contains(label))) else { continue }
      var attrs: [String: String] = [:]
      for attribute in attributes.matches(
        in: raw, range: NSRange(location: name.range.length, length: all.length - name.range.length)
      ) {
        let key = element.substring(with: attribute.range(at: 1)).lowercased()
        if let value = (2...4).map({ attribute.range(at: $0) }).first(where: {
          $0.location != NSNotFound
        }), attrs[key] == nil {
          attrs[key] = element.substring(with: value)
        }
      }
      let targets: [String?]
      if label == "img" || ((label == "a" || label == "span") && attrs["data-lon-image"]?.isEmpty == false) {
        let resource = attrs["data-resource-id"].flatMap { JoplinWire.validID($0) ? ":/" + $0 : nil }
        targets = [attrs["data-lon-image"], resource, attrs["src"], attrs["data-lon-href"], attrs["href"]]
      } else if label == "a" {
        targets = [attrs["data-lon-href"], attrs["href"]]
      } else if ["video","audio","source"].contains(label) {
        targets = [attrs["src"]]
      } else { continue }
      for case let target? in targets where !target.isEmpty {
        if target.hasPrefix(":/") {
          let id = String(target.dropFirst(2).prefix(while: { $0 != "#" })).lowercased()
          if JoplinWire.validID(id) { result.insert(id) }
        }
        if !includeAliases { break }
      }
    }
    return result
  }

  // Use the real parser to locate references in the original source. Each
  // occurrence gets a unique temporary ID. Only occurrences recognized as
  // destinations are rewritten, preserving prose, code, alt text and spacing.
  private static let idToken = try! NSRegularExpression(pattern: #"(?i)[a-f0-9]{32}"#)
  static func remap(_ item: JoplinSyncItem, using replacements: [String:String]) throws -> String {
    guard !replacements.isEmpty, item.type == 1 else { return item.body }
    let before = ids(item)
    let affected = before.intersection(replacements.keys)
    guard !affected.isEmpty else { return item.body }
    let body = NSMutableString(string:item.body)
    var markers = [(NSRange,String,String)]()
    for match in idToken.matches(in:item.body, range:NSRange(location:0,length:body.length)) {
      let old = body.substring(with:match.range).lowercased()
      guard affected.contains(old), let new = replacements[old], JoplinWire.validID(new) else { continue }
      let marker = LibraryStore.id()
      markers.append((match.range,marker,new))
      body.replaceCharacters(in:match.range,with:marker)
    }
    var probe = item
    probe.body = body as String
    let realTargets = ids(probe,includeAliases:true)
    let rewritten = NSMutableString(string:item.body)
    for (range,marker,new) in markers where realTargets.contains(marker) {
      rewritten.replaceCharacters(in:range,with:new)
    }
    probe.body = rewritten as String
    guard ids(probe) == Set(before.map { replacements[$0] ?? $0 }) else {
      throw LibraryError.disk("Some attachment links could not be copied safely. Review them before sharing.")
    }
    return probe.body
  }
}

extension LibraryStore {
  func resourceIDs(in item: JoplinSyncItem) -> Set<String> {
    let language = item.fields["markup_language"]
    if let old = referenceCache[item.id], old.body == item.body && old.language == language {
      return old.ids
    }
    let ids = NoteReferences.ids(item)
    // Bodies share their storage with the library. Only the IDs take space.
    if referenceCache.count >= 8192 { referenceCache.removeAll(keepingCapacity: true) }
    referenceCache[item.id] = (item.body, language, ids)
    return ids
  }
  /// Every reference spells out the ID. Skip parsing the notes without it.
  static func mentions(_ id: String, in item: JoplinSyncItem) -> Bool {
    let id = Array(id.utf8).map { $0 | 0x20 }
    var body = item.body
    return body.withUTF8 { text in
      guard id.count > 1, text.count >= id.count, let start = text.baseAddress else { return false }
      // An ID is hexadecimal. Setting this bit lowercases letters and keeps digits.
      let last = text.count - id.count
      var i = 0
      while i <= last {
        if start[i] | 0x20 == id[0], start[i + 1] | 0x20 == id[1],
          id.indices.allSatisfy({ start[i + $0] | 0x20 == id[$0] }) { return true }
        i += 1
      }
      return false
    }
  }
  func backlinks(noteID: String) -> [LibraryNote] {
    guard canRead(noteID: noteID) else { return [] }
    return notes.filter {
      $0.id != noteID && $0.deletedAt == 0
        && data.items[$0.id].map { Self.mentions(noteID, in: $0) && resourceIDs(in: $0).contains(noteID) } == true
    }
  }
  static func resourceRow(_ url: URL, name: String, id: String, share: String) throws
    -> JoplinSyncItem
  {
    guard JoplinWire.validID(id), url.isFileURL else { throw LibraryError.invalidID }
    let info = try url.resourceValues(forKeys: [
      .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey,
    ])
    guard info.isRegularFile == true, info.isSymbolicLink != true else {
      throw LibraryError.noLocalFile
    }
    let clean = (name as NSString).lastPathComponent
    let ext = (clean as NSString).pathExtension.lowercased()
    let mime = UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
    return Self.newRow(
      4, title: clean,
      fields: [
        "mime": mime, "file_extension": safeExtension(ext), "size": String(info.fileSize ?? -1),
        "blob_updated_time": String(Self.now()), "share_id": share,
      ], id: id)
  }
  private static func safeExtension(_ value: String) -> String {
    guard !value.isEmpty, value.utf8.count <= 20,
      value.utf8.allSatisfy({
        (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0)
      })
    else { return "" }
    return value
  }
  func blobPath(_ item: JoplinSyncItem) -> URL? {
    guard item.type == 4, JoplinWire.validID(item.id) else { return nil }
    let version = Int64(item.fields["blob_updated_time"] ?? "") ?? item.libraryUpdated
    let ext = Self.safeExtension(
      item.fields["file_extension"] ?? UTType(mimeType: item.fields["mime"] ?? "")?
        .preferredFilenameExtension ?? "")
    return resourceDirectory.appendingPathComponent(
      item.id + "-" + String(version) + (ext.isEmpty ? "" : "." + ext))
  }
  private func readableBlob(_ item: JoplinSyncItem) -> URL? {
    guard !item.hiddenByEncryption, let url = blobPath(item),
      let info = try? url.resourceValues(forKeys: [
        .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey,
      ]),
      info.isRegularFile == true, info.isSymbolicLink != true
    else { return nil }
    if let size = Int(item.fields["size"] ?? ""), size > 0, info.fileSize != size { return nil }
    return url
  }
  var digestDirectory:URL { directory.appendingPathComponent("resource-digests",isDirectory:true) }
  private func fingerprint(_ url:URL) -> URL { digestDirectory.appendingPathComponent(url.lastPathComponent) }

  nonisolated static func blobDigest(_ url:URL) throws -> Data {
    let file = try FileHandle(forReadingFrom:url)
    defer { try? file.close() }
    var hash = SHA256()
    while let block = try file.read(upToCount:1<<20), !block.isEmpty {
      try Task.checkCancellation()
      hash.update(data:block)
    }
    return Data(hash.finalize())
  }
  private func checkFingerprint(_ digest:Data, url:URL) throws -> Bool {
    let record = fingerprint(url)
    if FileManager.default.fileExists(atPath:record.path) { return try Data(contentsOf:record) == digest }
    // Older cache entries had only a size check. Establish a local baseline
    // without ever writing file contents or names to diagnostics.
    try FileManager.default.createDirectory(at:digestDirectory,withIntermediateDirectories:true)
    try digest.write(to:record, options:.atomic)
    return true
  }
  func verifyCachedBlob(id:String) async throws -> Bool {
    guard let item = data.items[id], let url = readableBlob(item) else { return false }
    let task = Task.detached(priority:.utility) { try Self.blobDigest(url) }
    let digest = try await withTaskCancellationHandler(operation:{ try await task.value },onCancel:{ task.cancel() })
    guard data.items[id] == item, readableBlob(item) == url else { throw LibraryError.stale }
    return try checkFingerprint(digest,url:url)
  }
  func installBlob(_ source: URL, for item: JoplinSyncItem) throws {
    guard let target = blobPath(item) else { throw LibraryError.invalidID }
    let stage = resourceDirectory.appendingPathComponent("staged-" + Self.id())
    defer { try? FileManager.default.removeItem(at: stage) }
    let info = try source.resourceValues(forKeys: [
      .isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey,
    ])
    guard info.isRegularFile == true, info.isSymbolicLink != true else {
      throw LibraryError.noLocalFile
    }
    if let size = Int(item.fields["size"] ?? ""), size > 0 && size != info.fileSize {
      throw LibraryError.noLocalFile
    }
    try Self.requireSpace(at:resourceDirectory,bytes:Int64(info.fileSize ?? 0))
    try FileManager.default.copyItem(at: source, to: stage)
    guard try checkFingerprint(Self.blobDigest(stage),url:target) else {
      throw LibraryError.disk("This attachment does not match the previously saved copy. The original has been kept.")
    }
    // The source document may have been created years before it was opened here.
    try FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: stage.path)
    let handle = try FileHandle(forWritingTo: stage)
    try handle.synchronize()
    try handle.close()
    if FileManager.default.fileExists(atPath: target.path) {
      _ = try FileManager.default.replaceItemAt(target, withItemAt: stage)
    } else {
      try FileManager.default.moveItem(at: stage, to: target)
    }
    inTransactionFiles?.insert(target)
  }
  func authorizedResource(id: String, noteID: String) -> JoplinSyncItem? {
    guard canRead(noteID: noteID), let note = data.items[noteID], let resource = data.items[id],
      resource.type == 4,
      !resource.hiddenByEncryption, resource.libraryDeleted == 0,
      resource.libraryShare == note.libraryShare
    else { return nil }
    let grant = picks[id]
    guard
      grant?.note == noteID && grant?.version == note.libraryUpdated
        || resourceIDs(in: note).contains(id)
    else { return nil }
    return resource
  }
  func resource(id: String, noteID: String) -> LibraryResource? {
    guard let item = authorizedResource(id: id, noteID: noteID) else { return nil }
    return Self.projection(item)
  }
  static func projection(_ row: JoplinSyncItem) -> LibraryResource {
    .init(
      id: row.id, title: row.title, mime: row.fields["mime"] ?? "application/octet-stream",
      size: Int64(row.fields["size"] ?? "") ?? -1)
  }
  func localResourceURL(id: String, noteID: String) -> URL? {
    guard let url = authorizedResource(id: id, noteID: noteID).flatMap(readableBlob) else { return nil }
    recordAttachmentUse(url)
    return url
  }
  private func recordAttachmentUse(_ url: URL) {
    let last = try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
    if let last, Date().timeIntervalSince(last) < 60 { return }
    try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: url.path)
  }
  func showAttachments(in noteID: String?, viewer: UUID) {
    let previous = attachmentViewers[viewer]
    guard previous != noteID else { return }
    attachmentViewers[viewer] = noteID
    // Refresh on exit, too, for notes that stayed open for several days.
    for id in [previous, noteID].compactMap({ $0 }) {
      guard let note = data.items[id], canRead(noteID: id) else { continue }
      for resource in resourceIDs(in: note) { _ = localResourceURL(id: resource, noteID: id) }
    }
  }
  private func pinTree(_ pins:Set<String>) -> Set<String> {
    guard !pins.isEmpty else { return [] }
    let children = Dictionary(grouping:data.items.values.filter { $0.type == 2 },by:{ $0.libraryParent })
    var all=pins, queue=Array(pins)
    while let id=queue.popLast() {
      for book in children[id] ?? [] where all.insert(book.id).inserted { queue.append(book.id) }
    }
    return all
  }
  func readablePin(_ id:String) -> Bool {
    data.items[id]?.type == 1 ? canRead(noteID:id) : canRead(notebookID:id)
  }
  func offlineResourceIDs(notebookID: String) -> Set<String> {
    let included = pinTree([notebookID])
    var result = Set<String>()
    for note in visibleNotes where note.deletedAt == 0 &&
      (included.contains(note.id) || included.contains(note.notebookID) || note.notebookIDs.contains(where:included.contains)) {
      guard let source = data.items[note.id] else { continue }
      for id in resourceIDs(in:source) where authorizedResource(id:id,noteID:note.id) != nil {
        result.insert(id)
      }
    }
    return result
  }
  private func protectedCacheIDs() -> Set<String> {
    let pins = pinTree(data.settings.offlineBooks ?? [])
    // Include locked members even while their normal projection is hidden.
    let extra = pins.isEmpty ? [:] : LibraryOrganization(data).memberships
    var kept = Set<String>()
    for merge in data.settings.pendingMerges?.values ?? [:].values {
      kept.formUnion(merge.files.keys)
    }
    for draft in data.settings.sourceDrafts?.values ?? [:].values {
      let row = Self.newRow(1,body:draft.body,fields:["markup_language":"1"])
      kept.formUnion(NoteReferences.ids(row))
    }
    for row in data.items.values where row.type == 1 {
      if row.fields["is_conflict"] == "1" || pins.contains(row.id) || pins.contains(row.libraryParent) ||
          extra[row.id]?.contains(where:{ pins.contains($0.key) && $0.value == row.libraryShare }) == true {
        kept.formUnion(resourceIDs(in:row))
      }
    }
    return kept
  }
  // Retire only private staging entries with no surviving owner or other
  // references. Files remain until normal age-based cleanup after commit.
  static func retireStagedFiles(in state: inout LibraryState) {
    for (id, owner) in state.settings.stagedFiles ?? [:] where state.items[owner] == nil {
      guard state.baseline[id] == nil, state.items[id]?.type == 4,
        !state.items.values.contains(where: { $0.type == 1 && $0.body.localizedCaseInsensitiveContains(id) }),
        !state.history.values.contains(where: { $0.body.localizedCaseInsensitiveContains(id) }),
        state.settings.sourceDrafts?.values.contains(where: { $0.body.localizedCaseInsensitiveContains(id) }) != true,
        !state.pending.values.contains(where: { $0.item.id == id || $0.item.body.localizedCaseInsensitiveContains(id) })
      else { continue }
      state.settings.stagedFiles?.removeValue(forKey:id)
      state.items.removeValue(forKey:id)
    }
  }
  func cacheSchedule() -> [(name:String, date:Date)] {
    let days = UserDefaults.standard.integer(forKey:"cacheRetentionDays")
    var kept = protectedCacheIDs(), readable = Set<String>()
    for row in data.items.values where row.type == 1 {
      let files = resourceIDs(in: row)
      if attachmentViewers.values.contains(row.id) {
        kept.formUnion(files)
      } else if row.libraryDeleted == 0 && canRead(noteID:row.id) && !isProtected(noteID:row.id) { readable.formUnion(files) }
    }
    return readable.subtracting(kept).compactMap { id -> (name:String,date:Date)? in
      guard let row = data.items[id], row.type == 4, !row.hiddenByEncryption,
            data.baseline[id] == row.libraryUpdated, !data.pending.values.contains(where: { $0.item.id == id }),
            data.settings.stagedFiles?[id] == nil, let file = readableBlob(row),
            let date = try? file.resourceValues(forKeys:[.contentModificationDateKey]).contentModificationDate else { return nil }
      return (row.title,date.addingTimeInterval(Double(days > 0 ? days : 7)*86400))
    }.sorted { $0.date < $1.date }
  }
  @discardableResult
  func offloadUnusedAttachments(now: Date = Date(), verify: ((JoplinSyncItem) async -> Bool)? = nil) async -> Int {
    let days = UserDefaults.standard.integer(forKey:"cacheRetentionDays")
    let cutoff = now.addingTimeInterval(-Double(days > 0 ? days : 7) * 86400)
    if data.settings.stagedFiles?.values.contains(where:{ data.items[$0] == nil }) == true {
      try? transaction(local:false,project:false) { Self.retireStagedFiles(in:&$0) }
    }
    let cacheGeneration = cachePolicyVersion
    let kept = protectedCacheIDs()
    let directory = resourceDirectory
    let candidates = await Task.detached(priority: .utility) {
      let files = (try? FileManager.default.contentsOfDirectory(
        at: directory, includingPropertiesForKeys: [.contentModificationDateKey],
        options: .skipsHiddenFiles)) ?? []
      return files.filter { file in
        guard let date = try? file.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate
        else { return false }
        return date <= cutoff
      }.map(\.lastPathComponent)
    }.value
    var removed = 0
    for (index, filename) in candidates.enumerated() {
      if index.isMultiple(of: 24) { await Task.yield() }
      if Task.isCancelled { break }
      let id = String(filename.prefix(32))
      guard !kept.contains(id), JoplinWire.validID(id), cacheGeneration == cachePolicyVersion else { continue }
      if data.items[id].flatMap(blobPath)?.lastPathComponent != filename {
        let url = directory.appendingPathComponent(filename)
        guard filename.range(of: #"^[a-f0-9]{32}-[0-9]+(\.[a-zA-Z0-9]+)?$"#,options:.regularExpression) != nil,
          data.settings.stagedFiles?[id] == nil,
          !data.pending.values.contains(where: { $0.item.id == id || $0.item.body.contains(id) }),
          !data.history.values.contains(where: { $0.body.contains(id) }),
          data.settings.sourceDrafts?.values.contains(where: { $0.body.contains(id) }) != true,
          !attachmentViewers.values.contains(where: { data.items[$0]?.body.contains(id) == true }),
          let attrs = try? url.resourceValues(forKeys:[.contentModificationDateKey,.isRegularFileKey,.isSymbolicLinkKey]),
          attrs.isRegularFile == true, attrs.isSymbolicLink == false, (attrs.contentModificationDate ?? now) <= cutoff else { continue }
        do { try FileManager.default.removeItem(at:url); try? FileManager.default.removeItem(at:fingerprint(url)); removed += 1 } catch {}
        continue
      }
      if let verify {
        guard let item=data.items[id], data.baseline[id] == item.libraryUpdated,
          data.settings.stagedFiles?[id] == nil, await verify(item),
          !Task.isCancelled, data.items[id] == item, cacheGeneration == cachePolicyVersion else { continue }
      }
      guard let item = data.items[id], item.type == 4,
        data.baseline[id] == item.libraryUpdated, item.libraryUpdated > 0,
        !data.pending.values.contains(where: { $0.item.id == id }),
        data.settings.stagedFiles?[id] == nil,
        item.libraryShare.isEmpty || data.settings.shareAccess?[item.libraryShare] != nil,
        !attachmentViewers.values.contains(where: { note in
          data.items[note].map { resourceIDs(in: $0).contains(id) } ?? false
        }),
        let url = readableBlob(item), url.lastPathComponent == filename,
        let current = try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
        current <= cutoff
      else { continue }
      // A successful resource sync records the baseline only after its binary and
      // metadata have been accepted. Never enqueue a deletion for cached bytes.
      do { try FileManager.default.removeItem(at: url); removed += 1 } catch { continue }
    }
    if removed > 0 { objectWillChange.send() }
    return removed
  }
  func attachFile(_ url: URL, to noteID: String) throws -> LibraryResource {
    let note = try writableNote(noteID)
    let access = url.startAccessingSecurityScopedResource()
    defer { if access { url.stopAccessingSecurityScopedResource() } }
    let item = try Self.resourceRow(
      url, name: url.lastPathComponent, id: Self.id(), share: note.libraryShare)
    try transaction(local: false) { state in
      try installBlob(url, for: item)
      state.items[item.id] = item
      if state.settings.stagedFiles == nil { state.settings.stagedFiles = [:] }
      state.settings.stagedFiles?[item.id] = noteID
    }
    picks[item.id] = (noteID, note.libraryUpdated)
    return Self.projection(item)
  }
  func syncResourceURL(id: String) -> URL? { data.items[id].flatMap(readableBlob) }
  func canFetchResource(id: String) -> Bool {
    guard let item = data.items[id], !item.hiddenByEncryption else { return false }
    if attachmentViewers.values.contains(where: {
      data.items[$0]?.libraryDeleted == 0 && authorizedResource(id: id, noteID: $0) != nil
    }) { return true }
    return notes.contains { $0.deletedAt == 0 && authorizedResource(id: id, noteID: $0.id) != nil }
  }
  func storeDownloadedResource(_ remote: JoplinSyncItem, source: URL) throws {
    let id = remote.id
    guard canFetchResource(id: id), let item = data.items[id], remote.type == 4,
      item.libraryShare == remote.libraryShare, blobPath(item) == blobPath(remote),
      item.fields["size"] == remote.fields["size"],
      !data.pending.values.contains(where: { $0.item.id == id }), data.settings.stagedFiles?[id] == nil else {
      throw LibraryError.unavailable
    }
    try installBlob(source, for: item)
    objectWillChange.send()
  }
  func bodyForDestination(
    _ source: JoplinSyncItem, to destination: JoplinSyncItem, in state: inout LibraryState
  ) throws -> String {
    var replacements = [String:String]()
    if source.libraryShare != destination.libraryShare {
      for id in NoteReferences.ids(source) {
        if state.items[id]?.type == 1 { continue }
        guard let original = authorizedResource(id: id, noteID: source.id),
          let url = readableBlob(original)
        else { throw LibraryError.noLocalFile }
        let resource = try Self.resourceRow(
          url, name: original.title, id: Self.id(), share: destination.libraryShare)
        try installBlob(url, for: resource)
        enqueue(resource, in: &state)
        replacements[id] = resource.id
      }
    }
    return try NoteReferences.remap(source,using:replacements)
  }
  @discardableResult func duplicate(
    _ source: JoplinSyncItem, to destination: JoplinSyncItem, in state: inout LibraryState
  ) throws -> String {
    let copy = Self.newRow(
      1, title: source.title, body: try bodyForDestination(source,to:destination,in:&state),
      fields: [
        "parent_id": destination.id,
        "markup_language": source.fields["markup_language"] ?? "1",
        "share_id": destination.libraryShare,
      ])
    enqueue(copy, in: &state)
    if isProtected(noteID: source.id) { state.settings.locks.insert(copy.id) }
    return copy.id
  }
  func hasImportedCapture(_ sourceID: String) -> Bool { data.settings.captures.contains(sourceID) }
  @discardableResult func importCapturedNote(
    sourceID: String, notebookID: String? = nil, title: String, body: String,
    attachments: [(id: String, url: URL, name: String)]
  ) throws -> LibraryNote {
    guard !applicationLocked else { throw LibraryError.unavailable }
    guard JoplinWire.validID(sourceID), Set(attachments.map(\.id)).count == attachments.count,
      attachments.allSatisfy({ JoplinWire.validID($0.id) && $0.id != sourceID })
    else { throw LibraryError.invalidID }
    if data.settings.captures.contains(sourceID) {
      guard let result = note(id: sourceID) else { throw LibraryError.unavailable }
      return result
    }
    guard data.items[sourceID] == nil, attachments.allSatisfy({ data.items[$0.id] == nil }) else {
      throw LibraryError.invalidID
    }
    let destination: JoplinSyncItem
    if let id = notebookID {
      let chosen = try writableNotebook(id)
      guard chosen.libraryShare.isEmpty, !isProtected(notebookID: id) else {
        throw LibraryError.destination
      }
      destination = chosen
    } else {
      let personal = Set(visibleNotebooks.filter { ($0.spaceID ?? "personal") == "personal" }.map(\.id))
      destination =
        data.items.values.sorted { $0.id < $1.id }.first { row in
          personal.contains(row.id) && row.type == 2 && row.title == "Inbox" && row.libraryShare.isEmpty
            && row.libraryParent.isEmpty && !isProtected(notebookID: row.id)
            && (try? writableNotebook(row.id)) != nil
        } ?? Self.newRow(2, title: "Inbox")
    }
    try transaction { state in
      if state.items[destination.id] == nil { enqueue(destination, in: &state) }
      var html = body
      for file in attachments {
        let item = try Self.resourceRow(file.url, name: file.name, id: file.id, share: "")
        try installBlob(file.url, for: item)
        enqueue(item, in: &state)
        let label = item.title.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(
          of: "<", with: "&lt;"
        ).replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
        if item.fields["mime"]?.hasPrefix("image/") == true {
          html += "<p><img src=\":/" + item.id + "\" alt=\"" + label + "\"></p>"
        } else {
          html += "<p><a href=\":/" + item.id + "\">" + label + "</a></p>"
        }
      }
      let row = Self.newRow(
        1, title: title, body: html, fields: ["parent_id": destination.id, "markup_language": "2"],
        id: sourceID)
      enqueue(row, in: &state)
      state.settings.captures.insert(sourceID)
    }
    guard let result = note(id: sourceID) else { throw LibraryError.unavailable }
    return result
  }
}
