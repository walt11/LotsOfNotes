import CryptoKit
// Each case uses a disposable SQLite database without a network connection.
import Foundation

@main @MainActor
struct ModelRecoveryChecks {
    static func main() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent("model-review-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        let image = root.appendingPathComponent("pixel.png")
        try Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")!.write(to: image)

        func profile(_ name: String) throws -> LibraryStore {
            try LibraryStore(directory: root.appendingPathComponent(name))
        }

        try await robustness(profile("robustness"),image)
        try removeParent(profile("deleted-folder"))
        try parentFirst(profile("parent-first"))
        try revokedShare(profile("revoked"))
        try renameAndTrash(profile("renamed-folder"))
        try recoverAttachment(profile("recovered-image"), image)
        try mergeAndRestart(profile("merge-restart"), image)
        try mergeWhileChanged(profile("merge-changed"))
        try invite(profile("linked-note"))
        try await purge(profile("purge"), image)
        try copySharedImage(profile("shared-image"), image)
        try lockedChild(profile("joplin-lock"))
        try photoEdits(profile("photo-edits"), image)
        try sameTime(profile("same-time"))
        try sameField(profile("overlapping-folder-edits"))
        try legacyQueue(profile("legacy-queue"))
        try organizeWhileChanged(profile)
        try crossedMoves(profile("crossed-moves"))
        try serverNumbers(profile("server-numbers"))
        try lateAcknowledgment(profile("acknowledgment"))
        try draftDeletion(profile("safe-drafts"))
        try await pin(profile("offline"), image)
        try capture(profile("capture"))
        try referenceRewrite()
        print("Model recovery, synchronization, sharing, capture and offline checks passed.")
    }

    // Simulate clean initial synchronization without any network access.
    static func acknowledgeAll(_ store: LibraryStore) throws {
        for row in store.pendingSyncItems() { try store.acknowledgeSync(token: row.token) }
    }

    static func robustness(_ store:LibraryStore,_ image:URL) async throws {
        do {
            try LibraryStore.requireSpace(at:store.directory,bytes:1,available:32<<20)
            preconditionFailure("No free space protection")
        } catch LibraryError.disk { }
        let book = try store.createNotebook(title:"Checkpoint")
        let note = try store.createNote(notebookID:book.id,title:"Before",body:"Text")
        try acknowledgeAll(store)
        try store.verifyDatabase()
        try store.makeRecoverySnapshot()
        var remote = store.data.items[note.id]!
        try store.saveNote(id:note.id,title:"Renamed",body:note.body,expectedUpdatedAt:note.updatedAt)
        remote.body = "Edited on server"
        remote.fields["updated_time"] = String(note.updatedAt + 500)
        try store.applySyncPage([.upsert(remote)],cursor:"one",account:"test",remaining:[book.id])
        let reopened = try LibraryStore(directory:store.directory)
        precondition(reopened.syncCursor(for:"test") == "one" && reopened.data.settings.rescanRemaining == [book.id])
        precondition(reopened.note(id:note.id)?.title == "Renamed" && reopened.note(id:note.id)?.body == remote.body)
        precondition(reopened.syncIssues == 0 && reopened.currentUpload(note.id)?.baseDigest == remote.syncDigest)
        try reopened.applySyncPage([],cursor:"two",account:"test",remaining:nil)
        precondition(reopened.data.settings.rescanRemaining == nil)
        try reopened.transaction(local:false) { $0.history.removeAll() }
        let recovered = try reopened.recoverPrivateHistory()
        precondition(recovered == 1 && reopened.revisions(noteID:note.id).contains(where:{ $0.title == "Before" }))
        precondition(reopened.note(id:note.id)?.title == "Renamed")
        let asset = try reopened.attachFile(image,to:note.id)
        let url = reopened.syncResourceURL(id:asset.id)!
        var bytes = try Data(contentsOf:url)
        bytes[0] ^= 1
        try bytes.write(to:url)
        let valid = try await reopened.verifyCachedBlob(id:asset.id)
        precondition(!valid,"Same-size corruption was not detected")
        try reopened.eraseLibrary()
        precondition(reopened.recoveryDate == nil)
        print("PASS: space, interrupted full scan, disjoint merge, recovery snapshot and same-size corruption")
    }

    static func removeParent(_ store: LibraryStore) throws {
        let parent = try store.createNotebook(title: "Parent")
        let child = try store.createNotebook(title: "Child", parentID: parent.id)
        try acknowledgeAll(store)
        let note = try store.createNote(notebookID: child.id, title: "Offline", body: "Local draft")
        try store.applyRemoteDeletion(id: child.id, type: 2)
        try store.applyRemoteDeletion(id: parent.id, type: 2)
        let pending = store.pendingSyncItems().contains { $0.item.id == note.id }
        precondition(!pending && store.note(id: note.id) == nil)
        let recovered = store.notes.filter { $0.isConflict && $0.body == "Local draft" }
        precondition(recovered.count == 1 && store.syncIssues == 1)
        try store.applyRemoteDeletion(id: note.id, type: 1)
        let reopened = try LibraryStore(directory: store.directory)
        precondition(reopened.note(id: recovered[0].id)?.body == "Local draft")
        try reopened.moveNote(id: recovered[0].id, to: recovered[0].notebookID)
        let uploads = reopened.pendingSyncItems().map { $0.item.id }
        precondition(uploads == [recovered[0].notebookID, recovered[0].id])
    }

    static func renameAndTrash(_ store: LibraryStore) throws {
        let book = try store.createNotebook(title: "Original")
        try acknowledgeAll(store)
        var remote = store.data.items[book.id]!
        try store.renameNotebook(id: book.id, title: "Renamed")
        remote.fields["updated_time"] = String(remote.libraryUpdated + 2000)
        remote.fields["deleted_time"] = String(remote.libraryUpdated - 1)
        remote.fields["user_data"] = #"{"remote":{"example":1}}"#
        try store.applyRemote(remote)
        guard let next = store.pendingSyncItems().first(where: { $0.item.id == book.id })?.item else {
            preconditionFailure("Concurrent folder rename lost")
        }
        precondition(next.title == "Renamed" && next.libraryDeleted == remote.libraryDeleted)
        precondition(next.fields["user_data"] == remote.fields["user_data"])
        precondition(store.pendingSyncItems().first?.baseDigest == remote.syncDigest)
    }

    static func parentFirst(_ store: LibraryStore) throws {
        let parent = try store.createNotebook(title:"Root")
        let child = try store.createNotebook(title:"Child",parentID:parent.id)
        try acknowledgeAll(store)
        let note = try store.createNote(notebookID:child.id,body:"Before restart")
        try store.applySyncPage([.remove(parent.id)],cursor:"one",account:"test")
        let reopened = try LibraryStore(directory:store.directory)
        precondition(reopened.syncCursor(for:"test") == "one")
        try reopened.applySyncPage([.remove(child.id), .remove(note.id)],cursor:"two",account:"test")
        precondition(reopened.pendingSyncItems().isEmpty && reopened.syncIssues == 1)
        precondition(reopened.notes.contains { $0.isConflict && $0.body == "Before restart" })
    }

    static func revokedShare(_ store: LibraryStore) throws {
        let book = try store.createNotebook(title:"Shared")
        let scope = LibraryStore.id()
        try store.applySharedNotebook(id:book.id,shareID:scope)
        try acknowledgeAll(store)
        let note = try store.createNote(notebookID:book.id,body:"Restricted draft")
        try store.applySharePermissions([:],owned:[])
        try store.applySyncPage([.remove(book.id), .remove(note.id)],cursor:"two",account:"test")
        precondition(store.pendingSyncItems().isEmpty && store.notes.isEmpty)
        let conflicts = store.data.items.values.filter { $0.fields["is_conflict"] == "1" }
        precondition(conflicts.count == 1 && conflicts[0].libraryShare == scope)
    }

    static func recoverAttachment(_ store: LibraryStore, _ image: URL) throws {
        let book = try store.createNotebook(title: "Projects")
        let note = try store.createNote(notebookID: book.id, title: "Draft")
        try acknowledgeAll(store)
        let file = try store.attachFile(image, to: note.id)
        // Simulate the editor's recovery handler when the original save fails.
        try store.preserveFailedEdit(id: note.id, title: "Recovered",
                                     text: "<img src=\":/\(file.id)\">", format: 2)
        guard let conflict = store.notes.first(where: { $0.isConflict }) else {
            preconditionFailure("Missing recovery copy")
        }
        try store.moveNote(id: conflict.id, to: book.id)
        let ids = Set(store.pendingSyncItems().map { $0.item.id })
        precondition(ids.contains(conflict.id) && ids.contains(file.id))
        precondition(store.data.settings.stagedFiles?[file.id] == nil)
        let resource = store.data.items[file.id]!
        try store.applyRemote(resource)
        precondition(store.pendingSyncItems().contains { $0.item.id == file.id })
        let reopened = try LibraryStore(directory: store.directory)
        let bytes = try Data(contentsOf:reopened.localResourceURL(id:file.id,noteID:conflict.id)!)
        let original = try Data(contentsOf:image)
        precondition(bytes == original)
        let receiver = try LibraryStore(directory:store.directory.appendingPathComponent("recipient"))
        try receiver.applyRemote(store.data.items[book.id]!)
        for change in reopened.pendingSyncItems() { try receiver.applyRemote(change.item) }
        try receiver.storeDownloadedResource(resource, source:reopened.syncResourceURL(id:file.id)!)
        let received = try Data(contentsOf:receiver.localResourceURL(id:file.id,noteID:conflict.id)!)
        precondition(received == original)
    }

    static func invite(_ store: LibraryStore) throws {
        let book = try store.createNotebook(title: "Shared")
        let target = try store.createNote(notebookID: book.id, title: "Target")
        _ = try store.createNote(notebookID: book.id, title: "Index", body: "<a href=\":/\(target.id)\">Target</a>")
        let contents = try store.invitationContents(book.id)
        precondition(contents.count == 3)
        let privateBook = try store.createNotebook(title:"Unshared")
        let privateNote = try store.createNote(notebookID: privateBook.id)
        _ = try store.createNote(notebookID: book.id, title: "Other",
            body: "<a href=\":/\(privateNote.id)#section\">Private</a>")
        let updated = try store.invitationContents(book.id)
        precondition(updated.count == 4 && updated[privateNote.id] == nil)
    }

    static func mergeAndRestart(_ store: LibraryStore, _ image: URL) throws {
        let book = try store.createNotebook(title:"Private")
        let note = try store.createNote(notebookID:book.id,title:"Original",body:"<p>Current text</p>")
        let originalFile = try store.attachFile(image,to:note.id)
        let body = note.body + "<img src=\":/\(originalFile.id)\">"
        let current = try store.saveNote(id:note.id,title:note.title,body:body,expectedUpdatedAt:note.updatedAt)
        try acknowledgeAll(store)
        let file = try store.attachFile(image,to:current.id)
        try store.preserveFailedEdit(id:current.id,title:"Draft",text:"Draft text\n\n![image](:/\(file.id))",
                                     format:1)
        let draft = store.notes.first(where:{ $0.isConflict })!
        precondition(store.canMergeConflict(draft,current:current))
        let merged = try store.mergeConflict(draft,current:current)
        precondition(store.note(id:draft.id) == draft && store.note(id:current.id) == current)
        precondition(merged.id != current.id && merged.id != draft.id && !merged.isConflict)
        precondition(store.conflictIDs(for:current.id) == [draft.id])
        precondition(store.conflictIDs(for:merged.id).isEmpty)
        precondition(merged.body.contains("Draft text") && merged.body.contains("Current text"))
        precondition(store.localResourceURL(id:file.id,noteID:merged.id) != nil)
        precondition(store.localResourceURL(id:originalFile.id,noteID:merged.id) != nil)
        precondition(store.revisions(noteID:current.id).contains { $0.body == current.body && $0.preserve == true })
        precondition(store.revisions(noteID:draft.id).contains { $0.body == draft.body && $0.preserve == true })
        let queue = store.pendingSyncItems()
        precondition(queue.map { $0.item.id } == [file.id,merged.id])
        try store.applyRemote(queue[1].item)
        let restarted = try LibraryStore(directory:store.directory)
        precondition(restarted.mergedConflictCopyID(draft.id) == merged.id && restarted.syncIssues == 1)
        precondition(!restarted.canMergeConflict(draft,current:current))
        precondition(restarted.note(id:draft.id) == draft)
        try restarted.acknowledgeSync(token:queue[0].token)
        let after = try LibraryStore(directory:store.directory)
        precondition(after.syncIssues == 0 && after.mergedConflictCopyID(draft.id) == nil)
        precondition(after.note(id:current.id) == current && after.note(id:merged.id) == merged)
        precondition(after.note(id:draft.id)!.deletedAt > 0 && after.note(id:draft.id)?.body == draft.body)
        try after.restoreNote(id:draft.id)
        precondition(after.syncIssues == 1 && after.localResourceURL(id:file.id,noteID:draft.id) != nil)
    }

    static func mergeWhileChanged(_ store: LibraryStore) throws {
        let book = try store.createNotebook(title:"Book")
        let current = try store.createNote(notebookID:book.id,title:"Current",body:"Server")
        let other = try store.createNote(notebookID:book.id,title:"Other")
        try acknowledgeAll(store)
        try store.preserveFailedEdit(id:current.id,title:"Draft",text:"Local",format:2)
        let draft = store.notes.first(where:{ $0.isConflict })!
        precondition(!store.canMergeConflict(draft,current:other))
        let merged = try store.mergeConflict(draft,current:current)
        var inbound = store.data.items[current.id]!
        inbound.body = "Changed while merging"
        try store.applyRemote(inbound)
        try acknowledgeAll(store)
        precondition(store.syncIssues == 1 && store.note(id:draft.id) == draft)
        precondition(store.note(id:merged.id)?.body == merged.body)
        precondition(store.mergedConflictCopyID(draft.id) == nil)
        precondition(!store.canMergeConflict(draft,current:current))
        precondition((try? store.mergeConflict(draft,current:current)) == nil)
        let revised = store.note(id:current.id)!
        let copy = try store.mergeConflict(draft,current:revised)
        try store.saveNote(id:copy.id,title:"Updated merge",body:"Different body",expectedUpdatedAt:copy.updatedAt)
        precondition(store.mergedConflictCopyID(draft.id) == nil)
        try acknowledgeAll(store)
        precondition(store.syncIssues == 1 && store.note(id:draft.id) == draft)
        try store.setNotebookLocked(id:book.id,true)
        precondition(!store.canMergeConflict(draft,current:revised))
    }

    static func purge(_ store: LibraryStore, _ image: URL) async throws {
        let book = try store.createNotebook(title: "Projects")
        let note = try store.createNote(notebookID: book.id, title: "Draft")
        try acknowledgeAll(store)
        let file = try store.attachFile(image, to: note.id)
        // Abandon the insertion before the editor saves a reference.
        try store.trashNote(id: note.id)
        try store.emptyTrash(store.trashSelection(space: "personal"))
        try acknowledgeAll(store)
        _ = await store.offloadUnusedAttachments(now: Date().addingTimeInterval(400 * 86400))
        precondition(store.syncResourceURL(id: file.id) == nil)
        precondition(store.data.settings.stagedFiles?[file.id] == nil)
        precondition(store.data.items[file.id] == nil)
    }

    static func copySharedImage(_ store: LibraryStore, _ image: URL) throws {
        let book = try store.createNotebook(title: "To share")
        let other = try store.createNotebook(title: "Private")
        let note = try store.createNote(notebookID: book.id, title: "Index")
        let file = try store.attachFile(image, to: note.id)
        let body = "<img data-resource-id=\"\(file.id)\" src=\":/\(file.id)\">"
        try store.saveNote(id: note.id, title: note.title, body: body,
                           expectedUpdatedAt: note.updatedAt, markupLanguage: 2)
        _ = try store.createNote(notebookID: other.id, title: "Private copy", body: body)
        try acknowledgeAll(store)
        try store.applySharedNotebook(id: book.id, shareID: LibraryStore.id())
        let row = store.data.items[note.id]!
        let ids = store.resourceIDs(in: row)
        precondition(ids.count == 1 && !ids.contains(file.id) && !row.body.contains(file.id))
        let newID = ids.first!
        precondition(row.body == "<img data-resource-id=\"\(newID)\" src=\":/\(newID)\">")
        precondition(store.localResourceURL(id:newID,noteID:note.id) != nil)
        precondition(store.resource(id:file.id,noteID:note.id) == nil)
        try acknowledgeAll(store)
        try store.applySharedNotebook(id: book.id, shareID: "")
        let restored = try store.shareTransitionItems(notebookID:book.id)
        let files = restored.filter { $0.type == 4 }
        precondition(files.count == 1 && files[0].id != newID && files[0].id != file.id)
        precondition(files[0].libraryShare.isEmpty)
    }
    static func lockedChild(_ store: LibraryStore) throws {
        let book = try store.createNotebook(title:"Parent")
        let note = try store.createNote(notebookID:book.id, title:"Hidden child")
        try acknowledgeAll(store)
        var incoming = store.data.items[note.id]!
        incoming.fields["is_locked"] = "1"
        incoming.fields["updated_time"] = String(incoming.libraryUpdated + 1000)
        try store.applyRemote(incoming)
        store.setUnlocked(true)
        precondition(store.note(id:note.id) == nil && !store.isDirectlyLocked(id:note.id))
        do {
            try store.trashNotebook(id:book.id)
            preconditionFailure("Joplin lock bypass")
        } catch {
            precondition(error.localizedDescription.contains("Unlock in Joplin"))
            precondition(!error.localizedDescription.contains("Hidden child"))
        }
    }

    static func photoEdits(_ store: LibraryStore, _ image: URL) throws {
        let book = try store.createNotebook(title:"Camera")
        var note = try store.createNote(notebookID:book.id,title:"Pictures")
        var ids = [String]()
        for _ in 0..<3 {
            let photo = try store.attachFile(image,to:note.id)
            ids.append(photo.id)
            note = try store.saveNote(id:note.id,title:note.title,
                body:note.body + #"<img src=":/\#(photo.id)">"#, expectedUpdatedAt:note.updatedAt,typing:true)
        }
        try acknowledgeAll(store)
        for (index,id) in ids.enumerated() {
            var echo = store.data.items[note.id]!
            let cropped = note.body.replacingOccurrences(of:#"src=":/\#(id)""#,
                with:#"src=":/\#(id)" data-lon-framing="1,10000,0,1000000,1000000""#)
            note = try store.saveNote(id:note.id,title:note.title,body:cropped,expectedUpdatedAt:note.updatedAt,typing:true)
            // Another client refreshed the file index or clock without editing the photo markup.
            echo.fields["updated_time"] = String(note.updatedAt + 1)
            if index == 0 { echo.fields["extracted_resource_ids"] = ids.joined(separator:",") }
            try store.applySyncPage([.upsert(echo)],cursor:"crop-\(index)",account:"photos")
            guard let latest = store.note(id:note.id), latest.body == cropped, store.syncIssues == 0,
                  store.currentUpload(note.id)?.baseDigest == echo.syncDigest else {
                throw LibraryError.disk("Photo crop became a conflict on an unchanged server body.")
            }
            note = latest
            try acknowledgeAll(store)
        }
        let reopened = try LibraryStore(directory:store.directory)
        precondition(reopened.note(id:note.id)?.body == note.body && reopened.syncIssues == 0)
        precondition(note.body.components(separatedBy:"data-lon-framing").count == 4)
        let original = try Data(contentsOf:image)
        for id in ids {
            let bytes = try Data(contentsOf:reopened.localResourceURL(id:id,noteID:note.id)!)
            precondition(bytes == original)
        }
        // While the crop sheet is open an independent database connection
        // writes progress. The first editor commit must reload and retry.
        let second = try LibraryStore(directory:store.directory)
        try second.setSyncCursor("other",for:"photos")
        let revised = try reopened.saveEditorNote(from:note,title:note.title,body:note.body+"<p>A</p>",format:2,typing:true)
        let sent = reopened.pendingSyncItems().first { $0.item.id == note.id }!
        try reopened.markUploadAttempt(sent)
        let final = try reopened.saveEditorNote(from:revised,title:note.title,body:revised.body+"<p>B</p>",format:2,typing:true)
        var receipt = sent.item
        receipt.fields["updated_time"] = String(final.updatedAt + 1)
        try reopened.applyRemote(receipt)
        try reopened.acknowledgeSync(token:sent.token)
        precondition(reopened.currentUpload(note.id)?.item.body == final.body && reopened.syncIssues == 0)
        let changed = try reopened.saveEditorNote(from:final,title:note.title,body:final.body+"<p>C</p>",format:2)
        var competitor = reopened.data.items[note.id]!
        competitor.body = "Different crop from another device"
        try reopened.applyConcurrentRemote(competitor)
        precondition(reopened.syncIssues == 1 && reopened.notes.contains { $0.isConflict && $0.body == changed.body })
        do {
            _ = try reopened.saveEditorNote(from:changed,title:note.title,body:"stale editor",format:2)
            preconditionFailure("Stale editor replaced a competing edit at the same timestamp")
        } catch LibraryError.stale {}
        precondition(reopened.note(id:note.id)?.body == competitor.body)
        print("PASS: three photos, sequential crops, original bytes, restart, stale SQLite writer, delayed receipt and genuine conflict")
    }

    static func sameTime(_ store: LibraryStore) throws {
        let book = try store.createNotebook(title:"Folder")
        let note = try store.createNote(notebookID:book.id,title:"Note",body:"Original")
        try acknowledgeAll(store)
        var incoming = store.data.items[note.id]!
        let saved = try store.saveNote(id:note.id,title:"Note",body:"First",expectedUpdatedAt:note.updatedAt)
        try store.saveNote(id:note.id,title:"Note",body:"Second",expectedUpdatedAt:saved.updatedAt)
        let reopened = try LibraryStore(directory:store.directory)
        precondition(reopened.pendingSyncItems().first?.baseDigest == incoming.syncDigest)
        try reopened.applyRemote(incoming)
        precondition(reopened.note(id:note.id)?.body == "Second" && reopened.syncIssues == 0)
        incoming.body = "Different content, unchanged timestamp"
        try reopened.applyRemote(incoming)
        precondition(reopened.pendingSyncItems().isEmpty)
        precondition(reopened.note(id:note.id)?.body == incoming.body)
        precondition(reopened.notes.contains { $0.isConflict && $0.body == "Second" })
    }

    static func sameField(_ store: LibraryStore) throws {
        let book = try store.createNotebook(title:"Before")
        try acknowledgeAll(store)
        var remote = store.data.items[book.id]!
        try store.renameNotebook(id:book.id,title:"Local name")
        remote.title = "Other name"
        try store.applyRemote(remote)
        precondition(store.data.items[book.id]?.title == "Other name")
        precondition(store.pendingSyncItems().isEmpty)
        precondition(store.notes.contains { $0.isConflict && $0.body.contains("Local name") })
    }

    static func crossedMoves(_ store: LibraryStore) throws {
        let first = try store.createNotebook(title:"First"), second = try store.createNotebook(title:"Second")
        let note = try store.createNote(notebookID:first.id,title:"Inside")
        try acknowledgeAll(store)
        var remote = store.data.items[second.id]!
        try store.moveNotebook(id:first.id,parentID:second.id)
        remote.fields["parent_id"] = first.id
        remote.fields["updated_time"] = String(remote.libraryUpdated + 5000)
        try store.applySyncPage([.upsert(remote)],cursor:"c",account:"test")
        precondition(store.notebooks.first { $0.id == first.id }?.parentID == nil)
        precondition(store.notebooks.first { $0.id == second.id }?.parentID == first.id)
        precondition(store.note(id:note.id) != nil)
        precondition(store.pendingSyncItems().allSatisfy { $0.item.libraryParent.isEmpty || $0.item.id != first.id })
        try acknowledgeAll(store)
        precondition(store.waitingCount == 0)
        print("PASS: crossed notebook moves stay reachable")
    }

    // What Joplin Server 3.8 returns after it updates a stored item. A blank
    // number comes back as its default and missing fields appear.
    static func normalized(_ item: JoplinSyncItem) -> JoplinSyncItem {
        var item = item
        for key in ["is_conflict","is_todo","todo_due","todo_completed","order","is_shared"]
        where (item.fields[key] ?? "").isEmpty { item.fields[key] = "0" }
        for key in ["latitude","longitude"] { item.fields[key] = "0.00000000" }
        item.fields["altitude"] = "0.0000"
        return item
    }
    static func serverNumbers(_ store: LibraryStore) throws {
        let book = try store.createNotebook(title:"Numbers")
        let note = try store.createNote(notebookID:book.id,title:"Note",body:"one")
        try acknowledgeAll(store)
        let base = store.data.items[note.id]!, echo = normalized(base)
        precondition(base.matchesRemote(echo) && base.syncDigest == echo.syncDigest)
        for (key,value) in ["latitude":"1.50000000","todo_due":"5","is_shared":"1","order":"10","title_x":"0"] {
            var other = echo
            other.fields[key] = value
            precondition(base.syncDigest != other.syncDigest, key)
            precondition(!other.matchesRemote(echo), key)
        }
        // An edit queued by an earlier build stores the older digest.
        func earlier(_ item: JoplinSyncItem) -> String {
            var hash = SHA256()
            func append(_ text:String) {
                withUnsafeBytes(of:UInt64(text.utf8.count).bigEndian) { hash.update(bufferPointer:$0) }
                hash.update(data:Data(text.utf8))
            }
            ["lon-item-v1",item.id,String(item.type),item.title,item.body].forEach(append)
            for key in item.fields.keys.sorted() where key != "is_read_only" {
                append(key)
                let value = item.fields[key]!
                append(JoplinWire.dates.contains(key) && value.isEmpty ? "0" : value)
            }
            return Data(hash.finalize()).base64EncodedString()
        }
        precondition(base.hasDigest(earlier(base)) && base.hasDigest(base.syncDigest) && !base.hasDigest(nil))
        try store.saveNote(id:note.id,title:"Note",body:"two",expectedUpdatedAt:note.updatedAt)
        let token = store.pendingSyncItems()[0].token
        try store.transaction(local:false) {
            $0.pending[token]!.baseDigest = earlier(base)
            $0.pending[token]!.baseFields = nil
        }
        // The unchanged server version leaves the queued edit alone.
        try store.applyRemote(base)
        precondition(store.waitingCount == 1 && store.syncIssues == 0 && store.note(id:note.id)?.body == "two")
        // The server's own spelling of the upload confirms it.
        let sent = store.pendingSyncItems()[0].item
        try store.applyRemote(normalized(sent))
        precondition(store.waitingCount == 0 && store.syncIssues == 0 && store.note(id:note.id)?.body == "two")
        // The next edit still recognizes the version it started from.
        let saved = store.note(id:note.id)!
        try store.saveNote(id:note.id,title:"Note",body:"three",expectedUpdatedAt:saved.updatedAt)
        precondition(normalized(sent).hasDigest(store.pendingSyncItems()[0].baseDigest))
        print("PASS: server number formatting confirms uploads, including edits queued before an update")
    }

    // Trash, restore and move against every kind of server change. A copy is
    // only justified when writing would otherwise be lost or hidden.
    static func organizeWhileChanged(_ profile:(String) throws -> LibraryStore) throws {
        enum Local: String, CaseIterable { case trash, move, restore, editTrash, editMove }
        enum Remote: String, CaseIterable { case clock, index, text, removed, trashed, moved }
        let copies: Set<String> = ["trash.text", "move.removed", "restore.removed", "editTrash.text", "editTrash.removed",
                                   "editMove.text", "editMove.removed", "editMove.trashed"]
        for shared in [false,true] { for locked in [false,true] { for local in Local.allCases { for remote in Remote.allCases {
            let name = local.rawValue + "." + remote.rawValue
            let path = "organize-\(shared)-\(locked)-" + name
            var store = try profile(path)
            store.setUnlocked(true)
            let home = try store.createNotebook(title:"Home"), away = try store.createNotebook(title:"Away")
            let other = try store.createNotebook(title:"Other")
            let note = try store.createNote(notebookID:home.id,title:"Title",body:"Base")
            if shared {
                try store.transaction(local:false) { state in
                    state.settings.shareAccess = ["share":true]
                    for id in [home.id,away.id,other.id,note.id] { state.items[id]?.fields["share_id"] = "share" }
                    for token in Array(state.pending.keys) { state.pending[token]?.item.fields["share_id"] = "share" }
                }
            }
            try acknowledgeAll(store)
            if local == .restore { try store.trashNote(id:note.id); try acknowledgeAll(store) }
            if locked { try store.setNotebookLocked(id:home.id,true) }
            var incoming = store.data.items[note.id]!
            if [.editTrash,.editMove].contains(local) {
                try store.saveNote(id:note.id,title:"Title",body:"Unsent",expectedUpdatedAt:note.updatedAt)
            }
            switch local {
            case .trash, .editTrash: try store.trashNote(id:note.id)
            case .move, .editMove: try store.moveNote(id:note.id,to:away.id)
            case .restore: try store.restoreNote(id:note.id)
            }
            incoming.fields["updated_time"] = String(incoming.libraryUpdated + 5000)
            switch remote {
            case .index: incoming.fields["extracted_resource_ids"] = home.id
            case .text: incoming.body = "Written elsewhere"
            case .trashed: incoming.fields["deleted_time"] = "777"
            case .moved: incoming.fields["parent_id"] = other.id
            case .clock, .removed: break
            }
            store = try profile(path)
            store.setUnlocked(true)
            for _ in 0..<2 {
                if remote == .removed { try store.applyRemoteDeletion(id:note.id,type:1) }
                else { try store.applyRemote(incoming) }
            }
            let row = store.data.items[note.id]
            let unsent = [.editTrash,.editMove].contains(local)
            precondition(store.syncIssues == (copies.contains(name) ? 1 : 0),"copies \(path)")
            if unsent { precondition(store.data.items.values.contains { $0.body == "Unsent" },"lost text \(path)") }
            if remote == .text { precondition(row?.body == "Written elsewhere","lost server text \(path)") }
            if locked, let row { precondition(store.isProtected(noteID:row.id),"lock \(path)") }
            if !copies.contains(name), let row {
                let trashed = local != .restore && ([.trash,.editTrash].contains(local) || remote == .trashed)
                precondition((row.libraryDeleted > 0) == trashed,"trash \(path)")
                let parent = remote == .moved ? other.id : [.move,.editMove].contains(local) ? away.id : home.id
                precondition(row.libraryParent == parent,"place \(path)")
                try acknowledgeAll(store)
                precondition(store.waitingCount == 0,"queue \(path)")
            }
        } } } }
        print("PASS: Trash, restore and move against 6 server changes, private, shared and locked, without needless copies")
    }

    static func legacyQueue(_ store: LibraryStore) throws {
        let book = try store.createNotebook(title:"Book")
        let note = try store.createNote(notebookID:book.id,title:"Note")
        try acknowledgeAll(store)
        var remote = store.data.items[note.id]!
        try store.saveNote(id:note.id,title:note.title,body:"Local",expectedUpdatedAt:note.updatedAt)
        try store.transaction { state in
            for token in state.pending.keys { state.pending[token]?.baseDigest = nil }
        }
        remote.body = "Server"
        let restarted = try LibraryStore(directory: store.directory)
        try restarted.applyRemote(remote)
        precondition(restarted.note(id:note.id)?.body == "Server")
        precondition(restarted.notes.contains { $0.isConflict && $0.body == "Local" })
    }

    static func lateAcknowledgment(_ store: LibraryStore) throws {
        let book = try store.createNotebook(title:"Parent")
        let note = try store.createNote(notebookID:book.id,title:"Note")
        let first = store.pendingSyncItems().first(where:{ $0.item.id == note.id })!
        try store.saveNote(id:note.id,title:"Note",body:"Later",expectedUpdatedAt:note.updatedAt)
        try store.acknowledgeSync(token:first.token)
        let reopened = try LibraryStore(directory:store.directory)
        let second = reopened.pendingSyncItems().first(where:{ $0.item.id == note.id })!
        precondition(second.baseDigest == first.item.syncDigest && second.baseUpdatedAt == first.item.libraryUpdated)
        try acknowledgeAll(reopened)
        var incoming = reopened.data.items[note.id]!
        try reopened.trashNote(id:note.id)
        try reopened.emptyTrash(reopened.trashSelection(space:"personal"))
        incoming.body = "Fresher than the deletion"
        try reopened.applyRemote(incoming)
        precondition(reopened.pendingSyncItems().isEmpty && reopened.note(id:note.id)?.body == incoming.body)
    }

    static func draftDeletion(_ store: LibraryStore) throws {
        let book = try store.createNotebook(title:"Protected")
        let note = try store.createNote(notebookID:book.id, title:"Draft")
        try acknowledgeAll(store)
        try store.transaction(local:false) { state in
            state.settings.sourceDrafts = [note.id: .init(body:"Markdown draft", baseUpdatedAt:note.updatedAt)]
        }
        precondition((try? store.invitationContents(book.id)) == nil)
        try store.setNotebookLocked(id:book.id,true)
        try store.applyRemoteDeletion(id:book.id,type:2)
        precondition(store.notes.isEmpty && store.data.settings.sourceDrafts?[note.id] == nil)
        store.setUnlocked(true)
        precondition(store.notes.count == 1 && store.notes[0].isConflict && store.notes[0].body == "Markdown draft")
        precondition(store.isDirectlyLocked(id:store.notes[0].id))
    }

    static func pin(_ store: LibraryStore, _ image: URL) async throws {
        let book = try store.createNotebook(title:"Parent")
        let other = try store.createNotebook(title:"Secondary")
        let note = try store.createNote(notebookID:book.id,title:"Note")
        let file = try store.attachFile(image,to:note.id)
        try store.saveNote(id:note.id,title:note.title,body:"<img src=\":/\(file.id)\">",
                           expectedUpdatedAt:note.updatedAt)
        try store.setMembership(noteID:note.id,notebookID:other.id,included:true)
        try store.setOffline(other.id,true)
        try acknowledgeAll(store)
        precondition(store.offlineResourceIDs(notebookID:other.id).contains(file.id))
        _ = await store.offloadUnusedAttachments(now:Date().addingTimeInterval(400 * 86400),verify:{ _ in true })
        precondition(store.syncResourceURL(id:file.id) != nil)
    }

    static func capture(_ store: LibraryStore) throws {
        let space = try store.createSpace(title:"Work")
        let workspace = try store.createNotebook(title:"Inbox",spaceID:space.id)
        let captured = try store.importCapturedNote(sourceID:LibraryStore.id(),title:"Incoming",body:"",attachments:[])
        precondition(captured.notebookID != workspace.id)
        let chosen = try store.importCapturedNote(sourceID:LibraryStore.id(),notebookID:workspace.id,
                                                   title:"Explicit",body:"",attachments:[])
        precondition(chosen.notebookID == workspace.id)
    }

    static func referenceRewrite() throws {
        let old = LibraryStore.id(), new = LibraryStore.id()
        let markdown = "![label \(old)](:/\(old))\n\n\u{60}[link](:/\(old))\u{60}\n\n\(old)"
        let row = LibraryStore.newRow(1,body:markdown,fields:["markup_language":"1"])
        let result = try NoteReferences.remap(row,using:[old:new])
        precondition(result == "![label \(old)](:/\(new))\n\n\u{60}[link](:/\(old))\u{60}\n\n\(old)")
        let video = "<video src=\":/\(old)\"><source src=\":/\(old)\"></video>"
        let movie = LibraryStore.newRow(1,body:video,fields:["markup_language":"2"])
        let remapped = try NoteReferences.remap(movie,using:[old:new])
        precondition(remapped == video.replacingOccurrences(of:old,with:new))
    }
}
