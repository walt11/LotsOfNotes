import Foundation
import libxml2.HTMLparser

enum LibraryBatchError: LocalizedError {
  case selection, changed, incompatible, unresolved, render
  var errorDescription: String? {
    switch self {
    case .selection: return "Select at least two different notes to merge."
    case .changed: return "The list changed. Reopen it to use the latest order."
    case .incompatible: return "Choose writable notes from the same space and notebook share."
    case .unresolved: return "A linked item is unavailable. Sync the notes and try again."
    case .render: return "One of the selected notes could not be read."
    }
  }
}

extension LibraryStore {
  func arrangeNotes(notebookID: String, orderedIDs: [String], previousOrder: [String]?) throws {
    _ = try writableNotebook(notebookID)
    let visible = Set(
      visibleNotes.filter {
        $0.deletedAt == 0 && ($0.notebookID == notebookID || $0.notebookIDs.contains(notebookID))
      }.map(\.id))
    guard visible.count == orderedIDs.count, visible == Set(orderedIDs),
      manualOrders[notebookID] == previousOrder
    else { throw LibraryBatchError.changed }

    // A protected note can be absent from this view. Keep its place in the
    // private catalog when the visible notes are rearranged.
    var ids = orderedIDs.makeIterator()
    let raw = LibraryOrganization(data).orders[notebookID] ?? []
    var ordered = raw.compactMap { id in visible.contains(id) ? ids.next() : id }
    while let id = ids.next() { ordered.append(id) }
    try transaction {
      try setOrganization("order." + notebookID, ordered.joined(separator: ","), in: &$0)
      // A reset reactivates the saved arrangement on every client.
      try setOrganization("sort.book:" + notebookID, nil, in: &$0)
      $0.settings.preferences.resetSort(for:LibraryPreferences.notebookSortKey(notebookID))
    }
  }

  func clearManualOrder(notebookID: String) throws {
    _ = try writableNotebook(notebookID)
    guard manualOrders[notebookID] != nil else { return }
    try transaction { try setOrganization("order." + notebookID, nil, in: &$0) }
  }

  func setSort(_ sort: LibrarySort, replacingOrderIn notebookID: String?) throws {
    let ordered = notebookID.flatMap { manualOrders[$0] == nil ? nil : $0 }
    if let ordered { _ = try writableNotebook(ordered) }
    try transaction { state in
      if let ordered { try setOrganization("order." + ordered, nil, in: &state) }
      state.settings.preferences.sort = sort
      state.settings.preferences.descending = preferences.descending
      try setOrganization("sort.default", state.settings.preferences.sortRule(for:nil).wire, in:&state)
    }
  }

  func canMerge(_ note: LibraryNote, in spaceID: String) -> Bool {
    guard canRead(noteID: note.id), note.deletedAt == 0, !note.isConflict, !note.readOnly,
      [1, 2].contains(note.markupLanguage), !templateNotebookIDs.contains(note.notebookID),
      let book = visibleNotebooks.first(where: { $0.id == note.notebookID })
    else { return false }
    return !book.readOnly && book.deletedAt == 0 && (book.spaceID ?? "personal") == spaceID
  }

  /// A new note inherits the first source's primary notebook. Originals,
  /// attachment identities and inbound links to the originals remain intact.
  @discardableResult func mergeNotes(
    _ ids: [String], versions: [String: Int64], title: String, spaceID: String
  ) throws -> LibraryNote {
    guard ids.count >= 2 && Set(ids).count == ids.count else { throw LibraryBatchError.selection }
    let sources = try ids.map { id -> JoplinSyncItem in
      let row = try writableNote(id)
      guard let note = note(id: id), canMerge(note, in: spaceID) else {
        throw LibraryBatchError.incompatible
      }
      guard versions[id] == row.libraryUpdated else { throw LibraryError.stale }
      return row
    }
    let first = sources[0]
    let destination = try writableNotebook(first.libraryParent)
    guard sources.allSatisfy({ $0.libraryShare == destination.libraryShare }) else {
      throw LibraryBatchError.incompatible
    }
    let cleanTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !cleanTitle.contains(where: \.isNewline) else { throw LibraryError.invalidName }
    return try mergeSources(sources, destination: destination, cleanTitle: cleanTitle)
  }

  func mergedConflictCopyID(_ draftID: String) -> String? {
    guard let id = data.settings.pendingMerges?.first(where:{ $0.value.draftID == draftID })?.key,
          canRead(noteID:draftID), let copy = note(id:id), copy.deletedAt == 0 else { return nil }
    return id
  }

  func canMergeConflict(_ draft: LibraryNote, current: LibraryNote) -> Bool {
    guard draft.isConflict, !current.isConflict, draft.id != current.id,
          data.baseline[draft.id] == nil,
          !data.pending.values.contains(where:{ $0.item.id == draft.id }),
          data.items[draft.id]?.fields["conflict_original_id"] == current.id,
          data.settings.pendingMerges?.values.contains(where:{ $0.draftID == draft.id }) != true,
          let book = visibleNotebooks.first(where: { $0.id == current.notebookID }),
          let draftBook = visibleNotebooks.first(where: { $0.id == draft.notebookID }),
          draftBook.spaceID == book.spaceID,
          !templateNotebookIDs.contains(draft.notebookID),
          canMerge(current, in:book.spaceID ?? "personal") else { return false }
    return [draft,current].allSatisfy { snapshot in
      snapshot.shareID.isEmpty && snapshot.deletedAt == 0 && [1,2].contains(snapshot.markupLanguage)
        && note(id:snapshot.id) == snapshot && data.settings.sourceDrafts?[snapshot.id] == nil
        && (try? writableNote(snapshot.id)) != nil
    }
  }

  /// Create a third note. Both snapshots stay intact through failures, restarts
  /// and conflicting responses. Only confirmation can retire the local conflict.
  @discardableResult func mergeConflict(_ draft: LibraryNote, current: LibraryNote) throws -> LibraryNote {
    guard canMergeConflict(draft,current:current) else { throw LibraryError.stale }
    let sources = try [current,draft].map { try writableNote($0.id) }
    let destination = try writableNotebook(current.notebookID)
    let title = current.title.isEmpty ? "Merged note" : current.title + " (merged)"
    return try mergeSources(sources,destination:destination,cleanTitle:title,recovery:true)
  }

  private func mergeSources(_ sources: [JoplinSyncItem], destination: JoplinSyncItem,
      cleanTitle: String, recovery: Bool = false) throws -> LibraryNote {
    var fragments: [String] = []
    var allTags = Set<String>()
    var files = Set<String>()
    for source in sources {
      guard let html = NoteReferences.renderedBody(source) else { throw LibraryBatchError.render }
      let fragment = try MergeHTML.copy(html, anchorPrefix: "note-" + source.id + "-")
      var parsed = source
      parsed.fields["markup_language"] = "2"
      parsed.body = fragment
      let targets = resourceIDs(in: parsed)
      if recovery && targets != resourceIDs(in:source) { throw LibraryBatchError.unresolved }
      for target in targets {
        if let item = data.items[target], item.type == 1 && canRead(noteID: target) { continue }
        guard resource(id: target, noteID: source.id) != nil else {
          throw LibraryBatchError.unresolved
        }
        files.insert(target)
      }
      let heading = MergeHTML.escape(source.title.isEmpty ? "Untitled" : source.title)
      fragments.append("<h2>" + heading + "</h2>" + fragment)
      allTags.formUnion(note(id: source.id)?.tagIDs ?? [])
    }
    let result = Self.newRow(
      1, title: cleanTitle.isEmpty ? "Merged note" : cleanTitle,
      body: fragments.joined(separator: "<hr>"),
      fields: [
        "parent_id": destination.id, "share_id": destination.libraryShare, "markup_language": "2",
      ])
    try transaction { state in
      if recovery {
        let current = sources[0], draft = sources[1]
        var fingerprints: [String:String] = [:]
        for id in files {
          guard let file = state.items[id], file.libraryShare.isEmpty else { throw LibraryError.scope }
          if let owner = state.settings.stagedFiles?[id] {
            guard owner == draft.id || owner == current.id, syncResourceURL(id:id) != nil else {
              throw LibraryBatchError.unresolved
            }
            enqueue(file,in:&state)
            state.settings.stagedFiles?.removeValue(forKey:id)
          } else if state.baseline[id] != file.libraryUpdated {
            guard state.pending.values.contains(where:{ $0.item.id == id && !$0.deleted }),
                  syncResourceURL(id:id) != nil else { throw LibraryBatchError.unresolved }
          }
          fingerprints[id] = state.items[id]?.syncDigest
        }
        for row in sources { Self.revision(row, in:&state, preserve:true) }
        if state.settings.pendingMerges == nil { state.settings.pendingMerges = [:] }
        state.settings.pendingMerges?[result.id] = LibraryPendingMerge(
          draftID:draft.id,currentID:current.id,draftDigest:draft.syncDigest,
          currentDigest:current.syncDigest,mergedDigest:result.syncDigest,files:fingerprints)
      }
      enqueue(result, in: &state, touch: !recovery)
      if sources.contains(where: { isProtected(noteID: $0.id) }) {
        state.settings.locks.insert(result.id)
      }
      for id in allTags.sorted()
      where state.items[id]?.type == 5 && state.items[id]?.hiddenByEncryption == false {
        enqueue(Self.newRow(6, fields: ["note_id": result.id, "tag_id": id]), in: &state)
      }
    }
    guard let note = note(id: result.id) else { throw LibraryError.unavailable }
    return note
  }

  static func finishConfirmedMerges(in state: inout LibraryState) {
    guard let pending = state.settings.pendingMerges, !pending.isEmpty else { return }
    for (id,merge) in pending {
      guard let result = state.items[id], result.hasDigest(merge.mergedDigest),
            let current = state.items[merge.currentID], current.hasDigest(merge.currentDigest),
            var draft = state.items[merge.draftID], draft.hasDigest(merge.draftDigest),
            draft.fields["is_conflict"] == "1",
            merge.files.allSatisfy({ state.items[$0.key]?.hasDigest($0.value) == true }) else {
        // Changed while in flight. Keep the draft for the next review.
        state.settings.pendingMerges?.removeValue(forKey:id)
        continue
      }
      guard state.baseline[id] == result.libraryUpdated,
            merge.files.keys.allSatisfy({ state.baseline[$0] == state.items[$0]?.libraryUpdated }),
            !state.pending.values.contains(where:{ $0.item.id == id || merge.files[$0.item.id] != nil })
      else { continue }
      let time = String(max(Self.now(),draft.libraryUpdated + 1))
      draft.fields["updated_time"] = time
      draft.fields["deleted_time"] = time
      state.items[draft.id] = draft
      state.settings.pendingMerges?.removeValue(forKey:id)
    }
  }
}

// Recover ordinary clipboard HTML using the system HTML parser. Rebuild visual
// markup without event handlers, network-loaded media, embedded documents or CSS URLs.
private enum MergeHTML {
  static let ignored = Set([
    "head", "script", "style", "template", "iframe", "object", "embed", "form", "textarea",
    "select", "button",
    "svg", "math", "canvas", "noscript", "video", "audio", "source", "base", "link",
  ])
  static let allowed = Set([
    "p", "div", "span", "br", "hr", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i",
    "u", "s",
    "del", "sub", "sup", "mark", "ins", "code", "pre", "blockquote", "ol", "ul", "li", "table",
    "caption", "colgroup", "col", "dl", "dt", "dd", "thead", "tbody", "tfoot", "tr", "td", "th",
    "a", "img", "input", "details", "summary", "font", "figure", "figcaption", "small", "label",
    "kbd", "abbr",
  ])
  static let void = Set(["hr", "br", "img", "input", "col"])
  static func escape(_ value: String) -> String {
    value.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
  }

  static func copy(_ input: String, anchorPrefix: String) throws -> String {
    if input.isEmpty { return "" }
    // Force UTF-8 for HTML without a charset. Networking, entity expansion
    // and external DTD loading are never enabled for this in-memory parse.
    let wrapped = "<!doctype html><html><body>" + input + "</body></html>"
    guard wrapped.utf8.count < Int(Int32.max),
      let doc = htmlReadMemory(
        wrapped, Int32(wrapped.utf8.count), nil, "UTF-8",
        Int32(
          HTML_PARSE_NONET.rawValue | HTML_PARSE_NOERROR.rawValue | HTML_PARSE_NOWARNING.rawValue)),
      let root = xmlDocGetRootElement(doc)
    else { throw LibraryBatchError.render }
    defer { xmlFreeDoc(doc) }
    func attributes(_ node: xmlNodePtr) -> [String: String] {
      var result: [String: String] = [:]
      var attribute = node.pointee.properties
      while let current = attribute {
        let name = String(cString: current.pointee.name).lowercased()
        if let value = xmlNodeListGetString(doc, current.pointee.children, 1) {
          result[name] = String(cString: value)
          xmlFree(value)
        }
        attribute = current.pointee.next
      }
      return result
    }
    var out = ""
    func copyNodes(_ node: xmlNodePtr?) {
      var next = node
      while let current = next {
        next = current.pointee.next
        if current.pointee.type == XML_TEXT_NODE {
          if let value = current.pointee.content { out += escape(String(cString: value)) }
          continue
        }
        guard current.pointee.type == XML_ELEMENT_NODE else { continue }
        var tag = String(cString: current.pointee.name).lowercased()
        if ignored.contains(tag) { continue }
        if !allowed.contains(tag) {
          copyNodes(current.pointee.children)
          continue
        }
        let src = attributes(current)
        if tag == "span", src["data-lon-image"] != nil { tag = "img" }
        var keep: [String: String] = [:]
        if tag == "col", let raw = src["width"], let width = Int(raw), (54...2048).contains(width) {
          keep["width"] = String(width)
        } else if tag == "img" {
          let address = src["data-lon-image"] ?? src["src"] ?? ""
          let id =
            src["data-resource-id"] ?? (address.hasPrefix(":/") ? String(address.dropFirst(2)) : "")
          if JoplinWire.validID(id) {
            keep["src"] = ":/" + id.lowercased()
            keep["alt"] = src["alt"] ?? ""
          } else {
            let label = escape(src["alt"] ?? "Image")
            if httpLink(address) {
              out += "<a href=\"" + escape(address) + "\">" + label + "</a>"
            } else {
              out += label
            }
            continue
          }
        } else if tag == "a" {
          let href = src["data-lon-href"] ?? src["href"] ?? ""
          if href.hasPrefix("#") {
            keep["href"] = "#" + anchorPrefix + href.dropFirst()
          } else if httpLink(href) || href.lowercased().hasPrefix("mailto:") {
            keep["href"] = href
          } else if href.hasPrefix(":/"),
            JoplinWire.validID(String(href.dropFirst(2).prefix(while: { $0 != "#" })))
          {
            keep["href"] = href
          }
        } else if tag == "input" {
          guard src["type"]?.lowercased() == "checkbox" else { continue }
          keep["type"] = "checkbox"
          if src["checked"] != nil { keep["checked"] = "checked" }
        }
        if let id = src["id"], !id.isEmpty { keep["id"] = anchorPrefix + id }
        if let anchor = src["data-lon-anchor"] { keep["data-lon-anchor"] = anchorPrefix + anchor }
        for key in [
          "data-lon-formula", "data-lon-display", "data-lon-attachment-mode", "data-lon-framing", "data-lon-ink", "data-lon-percent", "data-lon-attachment-style",
          "data-page-break", "data-is-checklist", "data-joplin-language", "title", "dir", "lang",
        ] {
          if let value = src[key] { keep[key] = value }
        }
        if let classes = src["class"] {
          let safe = classes.split(whereSeparator: \.isWhitespace).filter {
            [
              "joplin-checklist", "joplin-checkbox", "checked", "unchecked", "highlight",
              "joplin-source",
            ].contains($0)
              || $0.range(of: #"^language-[A-Za-z0-9_+#-]{1,30}$"#, options: .regularExpression) != nil
          }
          if !safe.isEmpty { keep["class"] = safe.joined(separator: " ") }
        }
        for key in ["colspan", "rowspan", "start", "width", "height"] {
          if let v = src[key], let n = Int(v), (1...10000).contains(n) { keep[key] = String(n) }
        }
        if tag == "details", src["open"] != nil { keep["open"] = "open" }
        if let css = src["style"] {
          let clean = css.split(separator: ";").compactMap { declaration -> String? in
            var pair = declaration.split(separator: ":", maxSplits: 1).map {
              $0.trimmingCharacters(in: .whitespacesAndNewlines)
            }
            guard pair.count == 2 else { return nil }
            pair[0] = pair[0].lowercased()
            // Font names and the hyphen list marker are quoted strings.
            if pair[0] == "font-family" {
              return pair[1].range(
                of: #"^[\p{L}\p{M}\p{N},"' ._&+-]{1,180}$"#, options: .regularExpression) != nil
                ? pair.joined(separator: ":") : nil
            }
            if pair[0] == "list-style-type", pair[1] == "\"- \"" { return pair.joined(separator: ":") }
            pair[1] = pair[1].lowercased()
            guard
              [
                "font-size", "font-weight", "font-style", "text-decoration",
                "text-align", "color",
                "background-color", "vertical-align", "white-space", "list-style-type",
                "margin-left", "padding-left",
              ].contains(pair[0]),
              pair[1].range(
                of: #"^(?:[a-z0-9#.,% +\-]+|(?:rgb|rgba|hsl|hsla)\([0-9.,% +\-/]+\))$"#,
                options: .regularExpression) != nil
            else { return nil }
            return pair.joined(separator: ":")
          }
          if !clean.isEmpty { keep["style"] = clean.joined(separator: ";") }
        }
        out += "<" + tag
        for key in keep.keys.sorted() { out += " " + key + "=\"" + escape(keep[key]!) + "\"" }
        out += ">"
        if !void.contains(tag) {
          copyNodes(current.pointee.children)
          out += "</" + tag + ">"
        }
      }
    }
    copyNodes(root)
    return out
  }
  static func httpLink(_ raw: String) -> Bool {
    guard let url = URL(string: raw), let scheme = url.scheme?.lowercased() else { return false }
    return ["https", "http"].contains(scheme) && url.host != nil
  }
}
