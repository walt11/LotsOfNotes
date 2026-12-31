import Foundation

extension LibraryStore: JoplinSyncStore {
  var syncIssues: Int { data.items.values.filter { $0.fields["is_conflict"] == "1" && $0.libraryDeleted == 0 }.count }
  func conflictIDs(for originalID: String) -> Set<String> {
    Set(data.items.values.compactMap { item in
      guard item.fields["conflict_original_id"] == originalID,
            item.fields["is_conflict"] == "1", item.libraryDeleted == 0 else { return nil }
      return item.id
    })
  }
  var waitingCount: Int { Set(data.pending.values.map { $0.item.id }).count }
  func isCurrent(_ change: LibrarySyncChange) -> Bool {
    data.pending[change.token] != nil && (change.deleted || data.items[change.item.id]?.libraryUpdated == change.item.libraryUpdated)
  }
  func currentUpload(_ id: String) -> LibrarySyncChange? {
    guard let row = try? writableNote(id), row.fields["is_conflict"] != "1" else { return nil }
    // Permission refreshes update the local role without editing the outbox.
    // Require current write access above and compare every other field exactly.
    return data.pending.values.first { change in
      guard !change.deleted, change.item.id == id, change.item.fields["is_read_only"] != "1" else { return false }
      var candidate = change.item
      candidate.fields["is_read_only"] = row.fields["is_read_only"]
      return candidate == row
    }
  }

  // Replace only this revision. Older issued revisions may still arrive as
  // echoes and must retain their original tokens for conflict detection.
  func rebuildUpload(_ change: LibrarySyncChange) throws {
    let id = change.item.id
    guard currentUpload(id) == change, change.item.libraryUpdated < Int64.max,
          data.settings.sourceDrafts?[id] == nil else { throw LibraryError.stale }
    var row = try writableNote(id)
    row.fields["updated_time"] = String(max(Self.now(), row.libraryUpdated + 1))
    let fresh = LibrarySyncChange(token: Self.id(), item: row, deleted: false,
      baseUpdatedAt: change.baseUpdatedAt, baseDigest: change.baseDigest, baseFolder: change.baseFolder,
      baseNote: change.baseNote, baseFields: change.baseFields)
    try transaction(local:false) { state in
      state.pending.removeValue(forKey:change.token)
      state.items[id] = row
      state.pending[fresh.token] = fresh
    }
  }

  func setRetriesPaused(_ paused: Bool, for change: LibrarySyncChange) throws {
    guard currentUpload(change.item.id) == change else { throw LibraryError.stale }
    try transaction(local:false) { state in
      state.pending[change.token]?.retriesPaused = paused ? true : nil
    }
  }

  // Reuse conflict recovery so the local body, file references, protection
  // and original ID are preserved together in one database commit.
  @discardableResult func recoverRejectedEdit(_ change: LibrarySyncChange, server: JoplinSyncItem,
      syncCopy: Bool = false) throws -> String? {
    let row = change.item
    guard currentUpload(row.id) == change, change.baseUpdatedAt > 0,
          server.id == row.id, server.type == 1, !server.hiddenByEncryption,
          server.libraryDeleted == 0, server.fields["is_locked"] != "1",
          server.libraryParent == row.libraryParent, server.libraryShare == row.libraryShare,
          server.libraryUpdated == change.baseUpdatedAt, server.hasDigest(change.baseDigest),
          data.settings.sourceDrafts?[row.id] == nil,
          data.settings.pendingMerges?[row.id] == nil,
          !data.pending.values.contains(where: { $0.item.id == row.id && $0.item.matchesRemote(server) })
    else { throw LibraryError.stale }
    var copyID: String?
    try transaction(local:false) { state in
      try apply(server, to:&state, concurrent:true, preserveCopy:true)
      guard syncCopy else { return }
      // Promote only the draft created by this transaction. Never touch an
      // earlier conflict, or change the notebook or its sharing boundary.
      guard var copy = state.items.values.first(where: {
        $0.fields["conflict_original_id"] == row.id && $0.fields["is_conflict"] == "1"
          && data.items[$0.id] == nil
      }), copy.libraryParent == row.libraryParent, copy.libraryShare == row.libraryShare,
        state.settings.stagedFiles?.values.contains(copy.id) != true
      else { throw LibraryError.stale }
      copy.fields.removeValue(forKey:"conflict_original_id")
      copy.fields["is_conflict"] = "0"
      copy.title += " (recovered)"
      enqueue(copy, in:&state)
      copyID = copy.id
    }
    return copyID
  }

  // Scheduling is a read. It must not mark a token as issued or cause
  // superseded edits to be kept for a transfer that never started.
  var hasRunnableUploads: Bool {
    !data.pending.isEmpty && eligibleUploads().contains { $0.retriesPaused != true }
  }

  private func eligibleUploads() -> [LibrarySyncChange] {
    Dictionary(grouping: data.pending.values, by: { $0.item.id }).compactMap {
      _, changes in
      changes.max { $0.item.libraryUpdated < $1.item.libraryUpdated }
    }.filter { change in
      let item = change.item
      if item.hiddenByEncryption || item.fields["is_read_only"] == "1"
        || item.fields["is_conflict"] == "1"
      {
        return false
      }
      if !item.libraryShare.isEmpty && data.settings.shareAccess?[item.libraryShare] != true {
        return false
      }
      if item.type == 6, let noteID = item.fields["note_id"], let note = data.items[noteID] {
        return note.libraryShare.isEmpty || data.settings.shareAccess?[note.libraryShare] == true
      }
      return true
    }
  }

  func pendingSyncItems() -> [LibrarySyncChange] {
    let latest = eligibleUploads()
    func rank(_ change: LibrarySyncChange) -> Int {
      switch change.item.type {
      case 2: return 0
      case 4: return 1
      case 1: return 2
      case 5: return 3
      default: return 4
      }
    }
    let ordered = latest.sorted { a, b in
      if a.deleted != b.deleted { return !a.deleted }
      let ra = rank(a)
      let rb = rank(b)
      if ra != rb { return a.deleted ? ra > rb : ra < rb }
      if a.item.type == 2 {
        let da = Self.ancestors(a.item.id, in: data)?.count ?? 0
        let db = Self.ancestors(b.item.id, in: data)?.count ?? 0
        if da != db { return da < db }
      }
      return a.item.id < b.item.id
    }
    issued.formUnion(ordered.map(\.token))
    return ordered
  }
  /// Queued edits to a shared item this account can no longer change. They stay
  /// on the device, but pendingSyncItems never offers them for upload.
  func heldSyncItemIDs() -> Set<String> {
    Set(data.pending.values.map(\.item).filter {
      !$0.libraryShare.isEmpty && data.settings.shareAccess?[$0.libraryShare] != true
    }.map(\.id))
  }
  func markUploadAttempt(_ change: LibrarySyncChange) throws {
    guard isCurrent(change) else { throw LibraryError.stale }
    guard data.pending[change.token]?.attemptedUpload != true else { return }
    try transaction(local:false, project:false, scope:.uploadAttempt(change.token)) { state in
      state.pending[change.token]?.attemptedUpload = true
    }
  }

  // A delta can lag behind a successful write. Only rebase on the exact
  // previous payload. Attachment bytes require independent verification.
  func reconcileAttempt(_ remote: JoplinSyncItem, for change: LibrarySyncChange) throws -> LibrarySyncChange {
    guard remote.type != 4, remote.id == change.item.id, isCurrent(change),
      let prior = data.pending.values.first(where: {
        $0.item.id == remote.id && $0.attemptedUpload == true && !$0.deleted &&
          $0.item.libraryUpdated < change.item.libraryUpdated && $0.item.matchesRemote(remote) &&
          $0.item.syncDigest == remote.syncDigest
      }) else { return change }
    try acknowledgeSync(token:prior.token)
    guard let updated = data.pending[change.token] else { throw LibraryError.stale }
    return updated
  }

  func acknowledgeSync(token: String) throws {
    guard let change = data.pending[token] else { return }
    let merge = data.settings.pendingMerges?.contains {
      $0.key == change.item.id || $0.value.files[change.item.id] != nil
    } == true
    try transaction(local: false, project:merge, scope:merge ? .full : .acknowledge(change.item.id)) { state in
      Self.acknowledge(change, in: &state)
    }
    issued.remove(token)
  }
  private static func acknowledge(_ change: LibrarySyncChange, in state: inout LibraryState) {
    let id = change.item.id
    let version = change.item.libraryUpdated
    if !state.pending.values.contains(where: { $0.item.id == id && $0.item.libraryUpdated > version }) {
      state.settings.changedFields?.removeValue(forKey:id)
    }
    if change.item.type == 1 && !change.deleted && state.items[id] != nil {
      state.record(id,"Upload confirmed")
    }
    state.baseline[id] = change.deleted ? nil : version
    for (token, var other) in state.pending where other.item.id == id {
      if other.item.libraryUpdated <= version {
        state.pending.removeValue(forKey: token)
      } else {
        other.baseUpdatedAt = version
        other.baseDigest = change.deleted ? nil : change.item.syncDigest
        other.baseNote = change.deleted ? nil : NoteMergeBase(change.item)
        other.baseFields = change.deleted ? nil : NoteFieldBase(change.item)
        other.baseFolder = change.deleted ? nil : change.item.editableFolderFields
        state.pending[token] = other
      }
    }
  }
  static func transferStaging(from originalID: String, to recovery: JoplinSyncItem, in state: inout LibraryState) {
    guard state.settings.stagedFiles?.isEmpty == false else { return }
    for fileID in NoteReferences.ids(recovery) where state.settings.stagedFiles?[fileID] == originalID {
      state.settings.stagedFiles?[fileID] = recovery.id
    }
  }
  @discardableResult private func conflict(_ row: JoplinSyncItem, in state: inout LibraryState,
      folderID: String? = nil, protected: Bool = false, checkpoint: Bool = true) -> String? {
    if row.type == 1 {
      var copy = row
      copy.id = Self.id()
      copy.fields["is_conflict"] = "1"
      copy.fields["conflict_original_id"] = row.id
      copy.fields["deleted_time"] = "0"
      copy.fields["updated_time"] = String(Self.now())
      if let folderID { copy.fields["parent_id"] = folderID }
      if copy.libraryShare.isEmpty && Self.ancestors(copy.libraryParent,in:state) == nil {
        let folder = Self.newRow(2,title:"Recovered drafts")
        state.items[folder.id] = folder
        copy.fields["parent_id"] = folder.id
        state.settings.locks.insert(copy.id)
      }
      state.items[copy.id] = copy
      if protected || state.settings.locks.contains(row.id) { state.settings.locks.insert(copy.id) }
      Self.transferStaging(from:row.id,to:copy,in:&state)
      if checkpoint { Self.revision(row, in: &state) }
      return copy.id
    }
    return nil
  }
  private static func combineNote(_ change: LibrarySyncChange, server: JoplinSyncItem,
                                  pending: [LibrarySyncChange]) -> JoplinSyncItem? {
    // A PUT may have landed before its receipt was lost. Only use a sent
    // revision as the base when its actual content matches the server.
    for sent in pending where sent.attemptedUpload == true && !sent.deleted &&
        sent.item.libraryUpdated <= server.libraryUpdated {
      if let advanced = NoteMergeBase(sent.item)?.advancing(local:change.item, over:server) {
        return advanced
      }
    }
    guard change.baseDigest != nil, change.baseUpdatedAt > 0 else { return nil }
    if let base = change.baseNote {
      if let advanced = base.advancing(local:change.item, over:server) { return advanced }
      if pending.count == 1, change.attemptedUpload != true,
        let merged = base.merge(local:change.item, server:server) { return merged }
    }
    // An earlier edit may already be on the server. It is the common ancestor
    // when the server still has it, and an unknown influence when it does not.
    let sent = pending.filter { $0.attemptedUpload == true && $0.token != change.token }
    if let landed = sent.filter({ !$0.deleted }).max(by:{ $0.item.libraryUpdated < $1.item.libraryUpdated }) {
      guard let base = NoteFieldBase(landed.item), base.matches(server) else { return nil }
      return base.merge(local:change.item, server:server)
    }
    guard sent.isEmpty else { return nil }
    return change.baseFields?.merge(local:change.item, server:server)
  }

  private func apply(_ item: JoplinSyncItem, to state: inout LibraryState, concurrent: Bool = false,
                     preserveCopy: Bool = false) throws {
    guard JoplinWire.validID(item.id), [1, 2, 4, 5, 6].contains(item.type) else {
      throw LibraryError.invalidID
    }
    if let existing = state.items[item.id], existing.type != item.type {
      throw LibraryError.invalidID
    }
    let changes = state.pending.values.filter { $0.item.id == item.id }
    // A delta containing file metadata does not establish which bytes reached
    // the server. Keep the local bytes and let push verify the binary.
    if item.type == 4 && changes.contains(where: { !$0.deleted && $0.baseUpdatedAt == 0 }) { return }
    if let echo = changes.first(where: { !$0.deleted && $0.item.matchesRemote(item) }) {
      Self.acknowledge(echo, in: &state)
      if state.pending.values.contains(where: { $0.item.id == item.id }) { return }
    } else if let change = changes.max(by: { $0.item.libraryUpdated < $1.item.libraryUpdated }) {
      // A timestamp alone cannot distinguish a replay from a competing write.
      if item.libraryUpdated < change.baseUpdatedAt ||
          (item.libraryUpdated == change.baseUpdatedAt && !concurrent
            && item.hasDigest(change.baseDigest)) { return }
      if !preserveCopy, item.type == 1, !change.deleted, change.retriesPaused != true,
        state.items[item.id] == change.item,
        state.settings.sourceDrafts?[item.id] == nil,
        !change.item.hiddenByEncryption, !item.hiddenByEncryption,
        max(item.libraryUpdated,change.item.libraryUpdated) < Int64.max,
        var merged = Self.combineNote(change,server:item,pending:changes) {
        let contentChanged = merged.title != change.item.title || merged.body != change.item.body
        if contentChanged { Self.revision(change.item,in:&state,preserve:true) }
        // A queued snapshot can contain older, superseded edits. A fresh
        // token prevents a delayed completion from clearing the newer crop.
        for old in changes { state.pending.removeValue(forKey:old.token) }
        Self.retainProtection(onMove:item, in:&state)
        state.items[item.id] = item
        state.baseline[item.id] = item.libraryUpdated
        if merged == item {
          state.settings.changedFields?.removeValue(forKey:item.id)
          let landed = NoteFieldBase(change.item)?.matches(item) == true
          state.record(item.id,landed ? "Upload confirmed" : "Kept the server version")
          return
        }
        let time = max(Self.now(),item.libraryUpdated + 1,change.item.libraryUpdated + 1)
        merged.fields["updated_time"] = String(time)
        merged.fields["user_updated_time"] = String(time)
        enqueue(merged,in:&state,touch:false)
        state.record(item.id,contentChanged ? "Combined changes from this device and the server" : "Kept local changes after a server refresh")
        return
      }
      if item.type == 2, !change.deleted,
         preserveFolderConflict(change, incoming:item, in:&state) {
        // The server version remains authoritative. A private local conflict
        // records the user's intent for review instead of overwriting it.
        for old in changes { state.pending.removeValue(forKey:old.token) }
        state.settings.changedFields?.removeValue(forKey:item.id)
        Self.retainProtection(onMove:item, in:&state)
        state.items[item.id] = item
        state.baseline[item.id] = item.libraryUpdated
        return
      }
      if item.type == 2, !item.hiddenByEncryption, !change.deleted {
        // Keep server metadata, including future fields. Overlay only explicit
        // local intent, never an entire stale copy of the folder.
        var merged = item
        let dirty = state.settings.changedFields?[item.id] ?? []
        if dirty.contains("title") { merged.title = change.item.title }
        for key in ["parent_id", "deleted_time"] where dirty.contains(key) {
          merged.fields[key] = change.item.fields[key]
        }
        if LibraryOrganization.isCatalog(change.item), LibraryOrganization.isCatalog(item) {
          var metadata = LibraryOrganization.metadata(item)
          var entries = LibraryOrganization.entries(item)
          for (key, value) in LibraryOrganization.entries(change.item) {
            if (value["t"] as? Int64 ?? 0) > (entries[key]?["t"] as? Int64 ?? -1) {
              entries[key] = value
            }
          }
          metadata[LibraryOrganization.namespace] = entries
          merged.fields["user_data"] = String(decoding:try JSONSerialization.data(withJSONObject:metadata),as:UTF8.self)
        }
        if dirty.contains("share_id"), item.libraryShare == change.item.libraryShare || item.libraryShare.isEmpty {
          merged.fields["share_id"] = change.item.libraryShare
          merged.fields["is_shared"] = change.item.fields["is_shared"]
        }
        let version = max(Self.now(), item.libraryUpdated + 1,change.item.libraryUpdated + 1)
        merged.fields["updated_time"] = String(version)
        merged.fields["user_updated_time"] = String(version)
        for old in changes { state.pending.removeValue(forKey: old.token) }
        let replacement = LibrarySyncChange(token: Self.id(),item: merged,deleted:false,
          baseUpdatedAt:item.libraryUpdated,baseDigest:item.syncDigest,baseFolder:item.editableFolderFields)
        state.pending[replacement.token] = replacement
        Self.retainProtection(onMove:merged, in:&state)
        state.items[item.id] = merged
        state.baseline[item.id] = item.libraryUpdated
        return
      }
      if let original = state.items[item.id] {
        conflict(original, in: &state, protected:item.hiddenByEncryption)
      }
      state.settings.changedFields?.removeValue(forKey:item.id)
      for old in changes { state.pending.removeValue(forKey: old.token) }
    } else if let baseline = state.baseline[item.id], item.libraryUpdated < baseline {
      return
    }
    if let row = state.items[item.id], row.body != item.body || row.title != item.title {
      Self.revision(row, in: &state)
    }
    if item.type == 1 && state.items[item.id] != item {
      state.record(item.id, changes.isEmpty ? "Received from server" : "Received server version · local conflict preserved")
    }
    Self.retainProtection(onMove:item, in:&state)
    state.items[item.id] = item
    state.baseline[item.id] = item.libraryUpdated
  }
  private func preserveFolderConflict(_ change: LibrarySyncChange, incoming: JoplinSyncItem,
      in state: inout LibraryState) -> Bool {
    let local = change.item
    guard let dirty = state.settings.changedFields?[local.id], !dirty.isEmpty,
          let proposed = local.editableFolderFields, let server = incoming.editableFolderFields
    else { return false }
    let overlap = dirty.contains { key in
      proposed[key] != server[key] && change.baseFolder?[key] != server[key]
    }
    // A move could also become cyclic if the destination moved concurrently.
    let invalidMove = dirty.contains("parent_id") &&
      Self.ancestors(local.libraryParent,in:state)?.contains(where:{ $0.id == local.id }) != false
    let accessChanged = incoming.hiddenByEncryption || incoming.fields["is_read_only"] == "1"
      || (!dirty.contains("share_id") && incoming.libraryShare != local.libraryShare)
    guard overlap || invalidMove || accessChanged else { return false }
    let lineage = Self.ancestors(local.id,in:state)
    let protect = incoming.hiddenByEncryption ||
      lineage?.contains(where:{ state.settings.locks.contains($0.id) }) != false
    let parent: String
    if local.libraryShare.isEmpty {
      let recovery = Self.newRow(2,title:"Recovered drafts")
      state.items[recovery.id] = recovery
      parent = recovery.id
    } else {
      // Keep this strictly within its existing share. An access revocation
      // must leave the work inaccessible until the original scope returns.
      parent = local.id
    }
    var lines = ["A notebook changed on another device. Review it before reapplying these local changes.",
                 "Notebook ID: " + local.id]
    if dirty.contains("title") { lines.append("Name: " + local.title) }
    if dirty.contains("parent_id") {
      lines.append("Parent notebook ID: " + (local.libraryParent.isEmpty ? "Top level" : local.libraryParent))
    }
    if dirty.contains("deleted_time") { lines.append(local.libraryDeleted == 0 ? "Restore" : "Move to Trash") }
    if dirty.contains("share_id") { lines.append("Review sharing permissions.") }
    let text = lines.map { "    " + $0 }.joined(separator:"\n")
    let draft = Self.newRow(1,title:"Notebook changes",body:text,
          fields:["markup_language":"1","parent_id":parent,"share_id":local.libraryShare])
    conflict(draft,in:&state,protected:protect,checkpoint:false)
    return true
  }
  // The person already sent this note to Trash and wrote nothing the server has
  // not seen. A removal elsewhere finishes that request. It needs no copy.
  private static func isDiscarded(_ row: JoplinSyncItem, in state: LibraryState) -> Bool {
    guard row.type == 1, row.libraryDeleted > 0, row.fields["is_conflict"] != "1" else { return false }
    let changes = state.pending.values.filter { $0.item.id == row.id }
    return !changes.isEmpty && changes.allSatisfy { !$0.deleted && $0.baseUpdatedAt > 0 && $0.baseFields?.hasSameText(as:row) == true }
  }
  private func rescueSource(_ row: JoplinSyncItem, in state: inout LibraryState,
      folderID: String? = nil, protected: Bool = false) {
    guard row.type == 1, row.libraryShare.isEmpty, !row.hiddenByEncryption,
      let source = state.settings.sourceDrafts?[row.id], source.shareID.isEmpty else { return }
    var draft = row
    draft.body = source.body
    draft.fields["markup_language"] = "1"
    conflict(draft,in:&state,folderID:folderID,protected:protected,checkpoint:false)
    state.settings.sourceDrafts?.removeValue(forKey:row.id)
  }
  private func remove(id: String, type: Int, from state: inout LibraryState) throws {
    guard JoplinWire.validID(id) else { throw LibraryError.invalidID }
    if let row = state.items[id], type != 0 && row.type != type { throw LibraryError.invalidID }
    let pending = state.pending.values.filter { $0.item.id == id }
    if state.items[id]?.type == 2 {
      // Parent removal and child moves can arrive on separate delta pages.
      if Self.ancestors(id,in:state)?.contains(where:{ state.settings.locks.contains($0.id) }) == true {
        for child in state.items.values where [1,2].contains(child.type) && child.libraryParent == id {
          state.settings.locks.insert(child.id)
        }
      }
      // Rescue before the parent disappears. A child delete on the next
      // delta page must never remove the local recovery copy.
      let unsent = Set(state.pending.values.filter { !$0.deleted }.map(\.item.id))
      var recovery: String?
      var stranded = Set<String>()
      let candidates = state.items.values.filter {
        ($0.type == 1 || $0.type == 2) && $0.id != id &&
        ($0.fields["is_conflict"] == "1" || unsent.contains($0.id) || state.settings.sourceDrafts?[$0.id] != nil)
      }
      for var row in candidates {
        guard let chain = Self.ancestors(row.libraryParent,in:state),
          chain.contains(where: { $0.id == id }) else { continue }
        stranded.insert(row.id)
        state.settings.changedFields?.removeValue(forKey:row.id)
        // Never transfer a shared or inaccessible draft into a private space.
        guard !row.hiddenByEncryption, row.type == 1 else { continue }
        let locked = chain.contains(where: { state.settings.locks.contains($0.id) || $0.hiddenByEncryption })
        guard row.libraryShare.isEmpty, chain.allSatisfy({ $0.libraryShare.isEmpty }) else {
          if unsent.contains(row.id), !Self.isDiscarded(row,in:state) { conflict(row,in:&state,protected:locked) }
          continue
        }
        if Self.isDiscarded(row,in:state), state.settings.sourceDrafts?[row.id] == nil { continue }
        if recovery == nil {
          let folder = Self.newRow(2,title:"Recovered drafts")
          state.items[folder.id] = folder
          recovery = folder.id
        }
        if row.fields["is_conflict"] == "1" {
          if locked { state.settings.locks.insert(row.id) }
          row.fields["parent_id"] = recovery
          state.items[row.id] = row
        } else if unsent.contains(row.id) {
          conflict(row,in:&state,folderID:recovery,protected:locked)
        }
        rescueSource(row,in:&state,folderID:recovery,protected:locked)
      }
      for (token, change) in state.pending where stranded.contains(change.item.id)
        || (change.item.type == 6 && stranded.contains(change.item.fields["note_id"] ?? "")) {
        state.pending.removeValue(forKey:token)
      }
    }
    if let row = state.items[id] {
      if !pending.isEmpty, !Self.isDiscarded(row,in:state) { conflict(row, in: &state) }
      rescueSource(row,in:&state)
      Self.revision(row, in: &state)
    }
    for change in pending { state.pending.removeValue(forKey: change.token) }
    state.items.removeValue(forKey: id)
    state.baseline.removeValue(forKey: id)
    state.settings.changedFields?.removeValue(forKey:id)
    state.activity.removeValue(forKey:id)
    state.settings.offlineBooks?.remove(id)
    state.settings.pinned.remove(id)
    state.settings.shortcuts.remove(id)
  }
  func applyConcurrentRemote(_ item: JoplinSyncItem) throws {
    // Two different bodies can have the same millisecond timestamp.
    try transaction(local: false) {
      try apply(item, to: &$0, concurrent: true)
      if item.type == 2 { breakLoops(in: &$0) }
    }
  }
  func applyRemote(_ item: JoplinSyncItem) throws {
    try transaction(local: false) {
      try apply(item, to: &$0)
      if item.type == 2 { breakLoops(in: &$0) }
    }
  }
  // Another device can nest a notebook inside one that was moved here. Neither
  // would be reachable. Undo the move that has not been sent.
  private func breakLoops(in state: inout LibraryState) {
    func loops(_ id: String) -> Bool {
      var seen = Set<String>(), next = id
      while let row = state.items[next], row.type == 2 {
        guard seen.insert(next).inserted else { return true }
        next = row.libraryParent
      }
      return false
    }
    let moved = (state.settings.changedFields ?? [:]).filter { $0.value.contains("parent_id") }.keys.sorted()
    for id in moved where loops(id) {
      guard var row = state.items[id],
        let change = state.pending.values.first(where: { $0.item.id == id && !$0.deleted }) else { continue }
      state.settings.changedFields?[id]?.remove("parent_id")
      row.fields["parent_id"] = change.baseFolder?["parent_id"] ?? ""
      state.items[id] = row
      if loops(id) { row.fields["parent_id"] = "" }
      enqueue(row, in: &state)
    }
  }
  /// Two devices, one of them Joplin itself, can upload crossed moves. Nothing
  /// in the loop is reachable then. Every client moves the same notebook to
  /// the top level, so repairs on several devices agree. Call this only after
  /// a complete download, because a loop can close and open between pages.
  func repairNotebookLoops() throws {
    // Earlier builds sent notes from a notebook that existed only here.
    let hidden = data.items.values.filter { item in
      guard item.type == 1 || item.type == 2, item.fields["is_conflict"] != "1", item.libraryShare.isEmpty,
        data.baseline[item.id] != nil, let parent = data.items[item.libraryParent], parent.type == 2 else { return false }
      return parent.libraryShare.isEmpty && !parent.hiddenByEncryption && data.baseline[parent.id] == nil
        && !data.pending.values.contains { $0.item.id == parent.id }
    }
    if !hidden.isEmpty { try transaction { state in for item in hidden { publishParent(of:item, in:&state) } } }
    let books = data.items.values.filter { $0.type == 2 && !$0.libraryParent.isEmpty }
    let parents = Dictionary(books.map { ($0.id, $0.libraryParent) }) { first, _ in first }
    var settled = Set<String>(), chosen = [String]()
    for book in books where !settled.contains(book.id) {
      var path = [String](), next = book.id
      while let parent = parents[next], !settled.contains(next), !path.contains(next) {
        path.append(next)
        next = parent
      }
      if let start = path.firstIndex(of: next) {
        // Moving out of a shared notebook would end its sharing.
        let loop = path[start...]
        if loop.allSatisfy({ data.items[$0]!.libraryShare.isEmpty && data.items[$0]!.fields["is_shared"] != "1" &&
            !data.items[$0]!.hiddenByEncryption }), let first = loop.min() { chosen.append(first) }
      }
      settled.formUnion(path)
    }
    guard !chosen.isEmpty else { return }
    try transaction { state in
      for id in chosen {
        guard var row = state.items[id] else { continue }
        row.fields["parent_id"] = ""
        state.settings.changedFields = (state.settings.changedFields ?? [:])
        state.settings.changedFields?[id,default:[]].insert("parent_id")
        enqueue(row, in: &state)
      }
    }
  }
  func applyRemoteDeletion(id: String, type: Int) throws {
    try transaction(local: false) { try remove(id: id, type: type, from: &$0) }
  }
  func applySyncPage(_ updates: [JoplinDeltaMutation], cursor: String?, account: String) throws {
    try applySyncPage(updates,cursor:cursor,account:account,remaining:nil)
  }
  func applySyncPage(_ updates:[JoplinDeltaMutation], cursor:String?, account:String, remaining:Set<String>?) throws {
    // Idle deltas only need the cursor and SQLite writer-version check.
    // Keep full reconciliation when a merge awaits server confirmation.
    if updates.isEmpty && data.settings.pendingMerges?.isEmpty != false && data.settings.rescanRemaining == remaining {
      try setSyncCursor(cursor, for: account)
      return
    }
    try transaction(local: false) { state in
      for update in updates {
        switch update {
        case .upsert(let item): try apply(item, to: &state)
        case .remove(let id): try remove(id: id, type: 0, from: &state)
        }
      }
      breakLoops(in: &state)
      state.settings.cursors[account] = cursor
      state.settings.rescanRemaining = remaining
    }
  }
  func hasAcknowledgedItem(_ id: String) -> Bool { (data.baseline[id] ?? 0) != 0 }
  func acknowledgedSyncItemIDs() -> Set<String> { Set(data.baseline.filter { $0.value != 0 }.keys) }
  func syncCursor(for account: String) -> String? { data.settings.cursors[account] }
  func setSyncCursor(_ cursor: String?, for account: String) throws {
    try transaction(local: false, project: false, scope: .settings) {
      if account == $0.settings.cursors["mobile-account"], cursor == nil {
        $0.settings.rescanRemaining = nil
      }
      $0.settings.cursors[account] = cursor
    }
  }
  private func sharingPlan(id: String, shareID: String) throws -> (
    previous: String, records: [JoplinSyncItem], linked: Set<String>
  ) {
    let root = try writableNotebook(id)
    guard root.libraryParent.isEmpty else { throw LibraryError.scope }
    let previous = root.libraryShare
    if shareID.isEmpty {
      guard !previous.isEmpty, data.settings.ownedShares?.contains(previous) == true else {
        throw LibraryError.readOnly
      }
    } else if !previous.isEmpty,
      previous != shareID || data.settings.ownedShares?.contains(previous) != true
    {
      throw LibraryError.readOnly
    }
    let books = Set(
      data.items.values.filter {
        $0.type == 2 && Self.ancestors($0.id, in: data)?.contains(where: { $0.id == id }) == true
      }.map(\.id))
    let records = data.items.values.filter {
      books.contains($0.id) || ($0.type == 1 && books.contains($0.libraryParent))
    }
    guard
      records.allSatisfy({ row in
        !row.hiddenByEncryption
          && (row.libraryShare.isEmpty || row.libraryShare == previous
            || row.libraryShare == shareID)
          && (row.type == 2 ? canRead(notebookID: row.id) : canRead(noteID: row.id))
      })
    else { throw LibraryError.scope }
    if !shareID.isEmpty && previous.isEmpty && records.contains(where: {
      $0.libraryDeleted != 0 || $0.fields["is_conflict"] == "1" || data.settings.locks.contains($0.id)
    }) {
      throw LibraryError.disk("Before sharing, move or resolve protected notes, conflicts and items in Trash in this notebook.")
    }
    guard !records.contains(where: { data.settings.sourceDrafts?[$0.id] != nil }) else {
      throw LibraryError.disk("Save or discard Markdown drafts before changing notebook sharing.")
    }
    let rows = records.filter { $0.type == 1 }
    var linked = Set<String>()
    for note in rows {
      for key in resourceIDs(in:note) {
        // Note links stay links. Never copy a target note into this share.
        if data.items[key]?.type == 1 { continue }
        guard let resource = authorizedResource(id:key,noteID:note.id), resource.type == 4 else {
          throw LibraryError.unavailable
        }
        linked.insert(key)
      }
    }
    return (previous, records, linked)
  }
  func shareTransitionItems(notebookID: String) throws -> [JoplinSyncItem] {
    let book = try writableNotebook(notebookID)
    // No records are modified here. Check a private tree as if preparing
    // a fresh share so locked, conflicted and deleted descendants fail closed.
    let plan = try sharingPlan(id:notebookID,shareID:book.libraryShare.isEmpty ? "preflight" : book.libraryShare)
    guard !plan.records.contains(where:{ data.settings.locks.contains($0.id) ||
      $0.fields["is_conflict"] == "1" || $0.libraryDeleted != 0 }) else {
      throw LibraryError.disk("Before changing sharing, resolve protected notes, conflicts and items in Trash.")
    }
    return (plan.records + plan.linked.compactMap { data.items[$0] }).sorted { $0.id < $1.id }
  }
  func invitationContents(_ id: String) throws -> [String:String] {
    let book = try writableNotebook(id)
    let scope = try sharingPlan(id: id, shareID: book.libraryShare.isEmpty ? "preflight" : book.libraryShare)
    var result = [String:String]()
    for row in scope.records {
      guard row.libraryDeleted == 0, row.fields["is_conflict"] != "1",
            !data.settings.locks.contains(row.id) else { throw LibraryError.scope }
      result[row.id] = (row.type == 2 ? "Notebook · " : "Note · ") + row.title
    }
    for key in scope.linked {
      guard let file = data.items[key], file.type == 4, !file.hiddenByEncryption else {
        throw LibraryError.unavailable
      }
      result[key] = "Attachment · " + file.title
    }
    return result
  }
  func uncachedSharedCopySources(notebookID: String, destinationShareID: String) throws -> [String]
  {
    let plan = try sharingPlan(id: notebookID, shareID: destinationShareID)
    return try plan.linked.sorted().filter { id in
      guard let resource = data.items[id], resource.type == 4 else { return false }
      guard !resource.hiddenByEncryption,
        resource.libraryShare.isEmpty || resource.libraryShare == plan.previous
          || resource.libraryShare == destinationShareID
      else { throw LibraryError.scope }
      if resource.libraryShare == destinationShareID || syncResourceURL(id: id) != nil {
        return false
      }
      guard canFetchResource(id: id) else { throw LibraryError.unavailable }
      return true
    }
  }
  func applySharedNotebook(id: String, shareID: String) throws {
    let (previous, records, linked) = try sharingPlan(id: id, shareID: shareID)
    try transaction { state in
      if state.settings.shareAccess == nil { state.settings.shareAccess = [:] }
      if state.settings.ownedShares == nil { state.settings.ownedShares = [] }
      if shareID.isEmpty {
        state.settings.ownedShares?.remove(previous)
        state.settings.shareAccess?.removeValue(forKey: previous)
      } else {
        state.settings.ownedShares?.insert(shareID)
        state.settings.shareAccess?[shareID] = true
      }
      var replacements: [String: String] = [:]
      for resourceID in linked {
        guard let resource = state.items[resourceID], resource.type == 4 else { throw LibraryError.unavailable }
        guard
          resource.libraryShare.isEmpty || resource.libraryShare == previous
            || resource.libraryShare == shareID
        else { throw LibraryError.scope }
        if resource.libraryShare != shareID {
          // Joplin stores the blob independently of the metadata PUT. Give
          // every crossing a fresh resource, even for a single reference.
          guard let url = syncResourceURL(id: resourceID) else { throw LibraryError.noLocalFile }
          let copy = try Self.resourceRow(url, name: resource.title, id: Self.id(), share: shareID)
          try installBlob(url, for: copy)
          enqueue(copy, in: &state)
          replacements[resourceID] = copy.id
        }
      }
      for var row in records {
        let original = row
        row.body = try NoteReferences.remap(original,using:replacements)
        row.fields["share_id"] = shareID
        row.fields["is_shared"] = shareID.isEmpty ? "0" : "1"
        if original != row {
          if row.type == 2 {
            if state.settings.changedFields == nil { state.settings.changedFields = [:] }
            state.settings.changedFields?[row.id,default:[]].insert("share_id")
          }
          enqueue(row, in: &state)
        }
      }
    }
  }
  func applySharePermissions(_ writable: [String: Bool]) throws {
    try applySharePermissions(
      writable, owned: (data.settings.ownedShares ?? []).intersection(writable.keys))
  }
  func applySharePermissions(_ writable: [String: Bool], owned: Set<String>) throws {
    guard data.settings.shareAccess != writable || (data.settings.ownedShares ?? []) != owned else {
      return
    }
    try transaction(local: false) { state in
      state.settings.shareAccess = writable
      state.settings.ownedShares = owned
      for (id, var item) in state.items where !item.libraryShare.isEmpty {
        item.fields["is_read_only"] = writable[item.libraryShare] == true ? "0" : "1"
        state.items[id] = item
      }
    }
  }
}
