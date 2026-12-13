import Foundation

@main struct LibraryCatalogChecks {
    @MainActor static func main() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("lots-catalog-" + UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = try LibraryStore(directory: directory)
        let personal = try store.createNotebook(title: "Journal")
        let project = try store.createNotebook(title: "Work")
        let child = try store.createNotebook(title: "Engineering", parentID: project.id)
        let other = try store.createNotebook(title: "Other")
        let space = try store.createSpace(title: "Studio")
        try store.assignNotebook(id: project.id, spaceID: space.id)
        let body = #"<p>Inspect the <strong>hull</strong> &amp; fittings.</p><input type="checkbox">"#
        let task = try store.createNote(notebookID: child.id, title: "Inspection", body: body)
        let done = try store.createNote(notebookID: personal.id, title: "Completed", body: #"<p><input type="checkbox" checked> Done</p>"#)
        try store.setMembership(noteID: task.id, notebookID: personal.id, included: true)
        try store.setNotePinned(id: task.id, true)
        try store.setNoteShortcut(id: task.id, true)
        try store.setTags(noteID: task.id, titles: ["maintenance"])
        try store.setTemplate(noteID: task.id, true)
        let catalog = LibraryCatalog(store: store, space: "personal")
        let prefs = store.preferences
        func ids(_ records: [LibraryNote]) -> [String] { records.map(\.id) }
        precondition(catalog.books.map(\.id).sorted() == [personal.id, other.id].sorted())
        precondition(catalog.active.count == 2 && catalog.templates.count == 1)
        precondition(ids(catalog.notes(.all, query: "Hull maintenance", preferences: prefs)) == [task.id])
        precondition(ids(catalog.notes(.quick, query: "", preferences: prefs)) == [task.id])
        precondition(ids(catalog.notes(.tasks, query: "", preferences: prefs)) == [task.id])
        precondition(catalog.notes(.all, query: "", preferences: prefs).first?.id == task.id)
        precondition(MobileNoteText.preview(task).contains("hull & fittings."))
        let studio = LibraryCatalog(store: store, space: space.id)
        precondition(studio.rows(collapsed: []).map(\.depth) == [0,1])
        precondition(studio.rows(collapsed: [project.id]).count == 1 && studio.nestedUnder(child.id, parent: project.id))
        precondition(studio.templates.count == 1 && studio.active.count == 1)
        // The same note must reveal a different notebook in each space.
        precondition(catalog.revealTarget(noteID: task.id, scope: .quick) == personal.id)
        precondition(studio.revealTarget(noteID: task.id, scope: .all) == child.id)
        precondition(studio.revealTarget(noteID: done.id, scope: .all) == nil)
        precondition(studio.ancestorIDs(of: child.id) == [project.id])
        precondition(catalog.revealTarget(noteID: task.id, scope: .templates) == nil)
        precondition(LibraryCatalog(store: store, space: "personal", appLocked: true)
            .revealTarget(noteID: task.id, scope: .all) == nil)
        try store.setMembership(noteID: task.id, notebookID: project.id, included: true)
        let multi = LibraryCatalog(store: store, space: space.id)
        precondition(multi.revealTarget(noteID: task.id, scope: .notebook(project.id)) == project.id)
        precondition(multi.revealTarget(noteID: task.id, scope: .all) == child.id)
        try store.setMembership(noteID: task.id, notebookID: project.id, included: false)
        print("PASS: Notebook location follows the active membership and never jumps between spaces.")
        let saved = try catalog.searchScope(.notebook(personal.id))
        try store.saveSearch(space:"personal",query:"Hull",scope:saved)
        let latest = try LibraryStore(directory:directory)
        precondition(latest.searches.first?.scope == "book:" + personal.id)
        let old = try JSONDecoder().decode(LibrarySearch.self,from:Data(#"{"id":"1","spaceId":"personal","query":"hull","name":"Hull"}"#.utf8))
        precondition(catalog.savedScope(old.scope) == .all)
        precondition(catalog.savedScope(saved) == .notebook(personal.id))
        precondition(studio.savedScope(saved) == nil && catalog.savedScope("unknown") == nil)
        let tag = try catalog.searchScope(.tag(catalog.tags[0].id))
        precondition(tag == "tag:maintenance" && catalog.savedScope(tag) == .tag(catalog.tags[0].id))
        let filter = LibraryQuery("is:TASK Hüll MAINTENANCE")
        precondition(filter.filters == [.task] && filter.toggling(.task) == "Hüll MAINTENANCE")
        precondition(ids(catalog.notes(.all, query:"is:TASK Hüll MAINTENANCE",preferences:prefs)) == [task.id])
        precondition(filter.excerpt(in:task,tags:[]).contains("hull"))
        precondition(ids(catalog.notes(.all,query:"is:PINNED is:starred Hull",preferences:prefs)) == [task.id])
        let originalSearch = store.searches[0]
        try store.renameSearch(originalSearch,to:"Boat inspection")
        do { try store.removeSearch(originalSearch); fatalError("Stale search removed") } catch SavedSearchError.changed {}
        precondition(store.searches.first?.id == originalSearch.id && store.searches.first?.scope == saved)
        do { try store.saveSearch(space:"personal",query:"HULL",scope:saved,name:"Already saved"); fatalError("Duplicate accepted") }
        catch SavedSearchError.query {}
        do { try store.saveSearch(space:"personal",query:"other",name:"BOAT INSPECTION"); fatalError("Name reused") }
        catch SavedSearchError.name {}
        try store.saveSearch(space:"personal",query:"Hull",name:"All notebooks")
        precondition(store.searches.count == 2)
        try store.removeSearch(store.searches.first { $0.name == "All notebooks" }!)
        let reopened = try LibraryStore(directory:directory)
        precondition(reopened.searches.first?.name == "Boat inspection")
        try store.setOrganization("place." + child.id,"deleted-space")
        precondition(store.notebooks.first { $0.id == child.id }?.spaceID == space.id)
        print("PASS: Pinned and Quick Access search, scoped names, renaming and stale shortcut removal.")
        try store.setNotePinned(id: task.id, false)
        var alphabetic = prefs
        alphabetic.sort = .title; alphabetic.descending = false
        try store.arrangeNotes(notebookID: personal.id, orderedIDs: [task.id, done.id], previousOrder: nil)
        let legacyPrefs = try JSONDecoder().decode(LibraryPreferences.self,from:
            Data(#"{"sort":"updated","descending":true,"showPreview":false}"#.utf8))
        precondition(legacyPrefs.listSorts == nil && legacyPrefs.descending && !legacyPrefs.showPreview)
        let bookKey = catalog.sortKey(.notebook(personal.id))!
        let tagKey = catalog.sortKey(.tag(catalog.tags[0].id))!
        let otherTagKey = studio.sortKey(.tag(catalog.tags[0].id))!
        precondition(catalog.sortKey(.all) == nil && tagKey != otherTagKey)
        var custom = store.preferences
        let pendingBefore = Set(store.data.pending.keys)
        custom.changeSort(for:bookKey, field:.title)
        custom.changeSort(for:tagKey, field:.created, descending:false)
        try store.setPreferences(custom)
        let persisted = try LibraryStore(directory:directory)
        precondition(persisted.preferences.sortRule(for:bookKey) == LibrarySortRule(sort:.title,descending:false))
        precondition(persisted.preferences.sortRule(for:tagKey) == LibrarySortRule(sort:.created,descending:false))
        precondition(persisted.preferences.sortRule(for:otherTagKey) == prefs.sortRule(for:nil))
        precondition(persisted.preferences.sort == prefs.sort && Set(persisted.data.pending.keys) == pendingBefore)
        let byTitle = LibraryCatalog(store:persisted,space:"personal")
        precondition(ids(byTitle.notes(.notebook(personal.id), query:"", preferences:persisted.preferences)) == [done.id,task.id])
        precondition(persisted.manualOrders[personal.id] == [task.id,done.id])
        custom.changeSort(for:nil, field:.created)
        custom.changeSort(for:bookKey, descending:true)
        precondition(custom.sortRule(for:bookKey) == LibrarySortRule(sort:.title,descending:true))
        precondition(!custom.sortRule(for:tagKey).descending)
        custom.resetSort(for:tagKey)
        precondition(custom.sortRule(for:tagKey) == custom.sortRule(for:nil))
        custom.resetSort(for:bookKey)
        precondition(custom.listSorts == nil)
        precondition(ids(byTitle.notes(.notebook(personal.id),query:"",preferences:custom)) == [task.id,done.id])
        try store.arrangeNotes(notebookID:personal.id,orderedIDs:[task.id,done.id],previousOrder:[task.id,done.id])
        precondition(store.preferences.listSorts?[bookKey] == nil && store.preferences.listSorts?[tagKey] != nil)
        try store.setPreferences(prefs)
        print("PASS: Device-local scoped sorts, independent direction, legacy preferences, saved manual order and reset.")
        let manual = LibraryCatalog(store: store, space: "personal")
        precondition(ids(manual.notes(.notebook(personal.id), query: "", preferences: alphabetic)) == [task.id, done.id])
        precondition(ids(manual.notes(.all, query: "", preferences: alphabetic)) == [done.id, task.id])
        try store.setNotePinned(id: done.id, true)
        let prioritized = LibraryCatalog(store: store, space: "personal")
        precondition(ids(prioritized.notes(.notebook(personal.id), query: "", preferences: alphabetic)) == [done.id, task.id])
        try store.setNotePinned(id: done.id, false)
        try store.clearManualOrder(notebookID: personal.id)
        let cleared = LibraryCatalog(store: store, space: "personal")
        precondition(ids(cleared.notes(.notebook(personal.id), query: "", preferences: alphabetic)) == [done.id, task.id])
        try store.trashNote(id: done.id)
        let trash = LibraryCatalog(store: store, space: "personal")
        precondition(ids(trash.notes(.trash, query: "", preferences: prefs)) == [done.id])
        // A second notebook gives a way back to Trash, not permanent deletion rights.
        try store.trashNote(id: task.id)
        precondition(studio.revealTarget(noteID: task.id, scope: .all) == nil)
        let secondary = LibraryCatalog(store: store, space: "personal")
        let home = LibraryCatalog(store: store, space: space.id)
        precondition(ids(secondary.notes(.trash, query: "", preferences: prefs)) == [done.id, task.id])
        precondition(ids(secondary.notes(.trash, query: "inspection", preferences: prefs)) == [task.id])
        precondition(secondary.detail(task.id, scope: .trash, results: [])?.id == task.id)
        precondition(secondary.inOtherTrash(task) && !home.inOtherTrash(task))
        precondition(home.trash.map(\.id) == [task.id] && home.canEmptyTrash)
        precondition(Set(store.trashSelection(space: "personal").notes.keys) == [done.id])
        try store.restoreNote(id: done.id)
        precondition(!LibraryCatalog(store: store, space: "personal").canEmptyTrash)
        precondition(store.trashSelection(space: "personal").isEmpty)
        precondition(LibraryCatalog(store: store, space: "personal", appLocked: true).trash.isEmpty)
        try store.restoreNote(id: task.id)
        precondition(LibraryCatalog(store: store, space: "personal").trash.isEmpty)
        precondition(store.note(id: task.id)?.notebookIDs.contains(personal.id) == true)
        try store.trashNote(id: done.id)
        print("PASS: Multi-space Trash can restore through secondary notebooks and purge only at home.")
        let noteLink = LibraryAppLink(.note, id: task.id)!
        let notebookLink = LibraryAppLink(.notebook, id: child.id)!
        let trashLink = LibraryAppLink(.note, id: done.id)!
        precondition(trashLink.destination(in: store)?.scope == .trash)
        precondition(LibraryAppLink(.note, id: child.id)!.destination(in: store) == nil)
        precondition(LibraryAppLink(.notebook, id: task.id)!.destination(in: store) == nil)
        precondition(noteLink.destination(in: store)?.space == space.id)
        precondition(noteLink.destination(in: store)?.note?.id == task.id)
        try store.renameNotebook(id: child.id, title: "Plans")
        precondition(notebookLink.destination(in: store)?.scope == .notebook(child.id))
        precondition(notebookLink.destination(in: store)?.space == space.id)
        store.setApplicationLocked(true)
        precondition(noteLink.destination(in: store) == nil && notebookLink.destination(in: store) == nil)
        store.setApplicationLocked(false)
        try store.setLocked(notebookID: project.id, locked: true)
        precondition(catalog.revealTarget(noteID: task.id, scope: .quick) == nil)
        for link in [noteLink, notebookLink] {
            precondition(link.requiresUnlock(in: store) && link.destination(in: store) == nil)
        }
        store.setUnlocked(true)
        precondition(!noteLink.requiresUnlock(in: store) && noteLink.destination(in: store)?.note?.id == task.id)
        precondition(notebookLink.destination(in: store)?.scope == .notebook(child.id))
        store.setUnlocked(false)
        let locked = LibraryCatalog(store: store, space: "personal")
        precondition(locked.active.isEmpty && locked.counts[personal.id] == nil)
        precondition(catalog.detail(nil,scope:.all,results:[task]) == nil)
        precondition(catalog.detail(task.id,scope:.all,results:[task]) == nil)
        precondition(locked.tags.isEmpty)
        precondition(LibraryCatalog(store: store, space: "personal", appLocked: true).byID.isEmpty)
        let obstructed = try store.createNotebook(title:"Mixed")
        let hidden = try store.createNotebook(title:"Protected",parentID:obstructed.id)
        let inside = try store.createNote(notebookID:hidden.id,title:"Leave here")
        let allowed = try store.createNote(notebookID:obstructed.id,title:"Move out")
        try store.setLocked(notebookID:hidden.id,locked:true)
        store.setUnlocked(false)
        let lockedMessage = store.notebookTrashIssue(id:obstructed.id)!
        precondition(lockedMessage.contains("Unlock") && !lockedMessage.contains(inside.title))
        precondition(LibraryCatalog(store:store,space:"personal").detail(inside.id, scope:.all, results:[allowed]) == nil)
        let moveCatalog = LibraryCatalog(store:store,space:"personal")
        precondition(moveCatalog.movableNotes(from:obstructed.id).map(\.id) == [allowed.id])
        do { try moveCatalog.moveEligibleNote(inside,from:obstructed.id,to:other); fatalError("Moved protected item") }
        catch LibraryError.stale {}
        try moveCatalog.moveEligibleNote(allowed,from:obstructed.id,to:other)
        precondition(store.note(id:allowed.id)?.notebookID == other.id)
        store.setUnlocked(true)
        precondition(store.note(id:inside.id)?.notebookID == hidden.id)
        precondition(LibraryCatalog(store:store,space:"personal").movableNotes(from:obstructed.id).isEmpty)
        store.setUnlocked(false)
        print("PASS: Move eligible notes leaves protected children in place even during a temporary unlock.")
        let file = directory.appendingPathComponent("Résumé-2026.pdf")
        try Data("fixture".utf8).write(to:file)
        let fileNote = try store.createNote(notebookID:other.id,title:"Application")
        let fileInfo = try store.attachFile(file,to:fileNote.id)
        let linked = try store.saveNote(id:fileNote.id,title:fileNote.title,
            body:"<a href=':/" + fileInfo.id + "'>Download</a>",expectedUpdatedAt:fileNote.updatedAt)
        let withFile = LibraryCatalog(store:store,space:"personal")
        precondition(ids(withFile.notes(.all,query:"has:attachment resume Application",preferences:prefs)) == [linked.id])
        precondition(LibraryQuery("resume").excerpt(in:linked,tags:[],filenames:withFile.filenames(linked)).contains("Résumé"))
        try store.setLocked(noteID:linked.id,locked:true)
        precondition(withFile.filenames(linked).isEmpty)
        precondition(LibraryCatalog(store:store,space:"personal").notes(.all,query:"resume",preferences:prefs).isEmpty)
        print("PASS: Filename search and excerpts use authorized resources only.")
        let scratch = try store.createNotebook(title:"Examples")
        let job = try store.createNote(notebookID:scratch.id,title:"Tasks")
        let examples = "~~~md\r\n- [ ] demo\r\n~~~\r\n<pre>- [ ] sample</pre>\r\n\r\n    - [ ] code\r\n😃\r\n- [ ] real\r\n  - [ ] nested\r\n"
        let md = try store.saveNote(id:job.id,title:job.title,body:examples,expectedUpdatedAt:job.updatedAt,markupLanguage:1)
        let tasks = MobileNoteText.pending(md)
        precondition(tasks.map(\.title) == ["real","nested"])
        let filtered = LibraryCatalog(store:store,space:"personal")
        precondition(ids(filtered.notes(.all,query:"is:task is:pending Tasks",preferences:prefs)) == [job.id])
        precondition(filtered.notes(.all,query:"is:conflict Tasks",preferences:prefs).isEmpty)
        precondition(filtered.notes(.all,query:"has:attachment Tasks",preferences:prefs).isEmpty)
        try MobileNoteText.complete(tasks[1],in:md,store:store)
        precondition(store.note(id:job.id)?.body == examples.replacingOccurrences(of:"[ ] nested",with:"[x] nested"))
        do { try MobileNoteText.complete(tasks[0],in:md,store:store); fatalError("Stale marker changed the note") }
        catch LibraryError.stale {}
        let legacy = #"<ul class="joplin-checklist"><li>Buy</li><li class="checked">Done</li><li><input type="checkbox">Paint</li><li><input type="checkbox" checked>Finished</li></ul><li data-list="unchecked">Dry</li><li data-checked="false">Test</li>"#
        let rich = try store.createNote(notebookID:scratch.id,title:"Rich",body:"<code><input type='checkbox'></code><!-- <input type='checkbox'> -->" + legacy)
        precondition(MobileNoteText.pending(rich).map(\.title) == ["Buy","Paint","Dry","Test"])
        for _ in 0..<4 {
            guard let current = store.note(id:rich.id), let task = MobileNoteText.pending(current).first else { fatalError("Missing task") }
            try MobileNoteText.complete(task,in:current,store:store)
        }
        precondition(!MobileNoteText.hasToDo(store.note(id:rich.id)!))
        var native = store.data.items[rich.id]!
        native.fields["is_todo"]="1"
        try store.transaction { state in store.enqueue(native,in:&state) }
        let nativeNote = store.note(id:rich.id)!
        try MobileNoteText.complete(MobileNoteText.pending(nativeNote)[0],in:nativeNote,store:store)
        precondition(!MobileNoteText.hasToDo(store.note(id:rich.id)!))
        var long = nativeNote
        long.body = "<img src=\":/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\" alt=\"" + String(repeating:"Screenshot >",count:400) + "\"><p>Caption</p>"
        precondition(MobileNoteText.preview(long) == "Caption")
        long.markupLanguage = 1
        long.body = "![" + String(repeating:"Screenshot ",count:800) + "](:/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa)"
        precondition(MobileNoteText.preview(long) == "Image attachment")
        long.body += "\n\nNamed caption"
        precondition(MobileNoteText.preview(long) == "Named caption")
        precondition(LibraryCatalog.selection(job.id,in:[rich]) == nil)
        precondition(LibraryCatalog.selection(nil,in:[rich])?.id == rich.id)
        let first = try store.createNote(notebookID:scratch.id,title:"Day one",body:"<p>Survey points</p>")
        let second = try store.createNote(notebookID:scratch.id,title:"Day two",body:"<p>Survey map</p>")
        let before = LibraryCatalog(store:store,space:"personal")
        precondition(ids(before.notes(.all,query:"one survey",preferences:prefs)) == [first.id])
        let replaced = try store.saveNote(id:first.id,title:first.title,body:"<p>New points</p>",expectedUpdatedAt:first.updatedAt)
        let after = LibraryCatalog(store:store,space:"personal")
        let matches = after.notes(.all,query:"survey",preferences:prefs)
        precondition(ids(matches) == [second.id])
        precondition(after.detail(first.id,scope:.all,results:matches)?.body == replaced.body)
        precondition(after.detail(first.id,scope:.all,results:[])?.id == first.id)
        precondition(after.detail(rich.id,scope:.tasks,results:[job])?.id == rich.id)
        try store.trashNote(id:first.id)
        let deleted = LibraryCatalog(store:store,space:"personal")
        precondition(deleted.detail(first.id,scope:.all,results:matches) == nil)
        precondition(after.detail(first.id,scope:.all,results:matches) == nil)
        precondition(deleted.detail(first.id,scope:.trash,results:[])?.id == first.id)
        long.body = String(repeating:"More text ",count:100) + "Weather forecast"
        precondition(LibraryQuery("forecast").excerpt(in:long,tags:[]).contains("forecast"))
        precondition(LibraryQuery("lake").excerpt(in:long,tags:["Lake"]).contains("#Lake"))
        var conflict = store.data.items[second.id]!
        conflict.fields["is_conflict"] = "1"
        try store.transaction { $0.items[second.id] = conflict }
        precondition(store.notebookTrashIssue(id:scratch.id)?.contains("Review conflicts") == true)
        try store.transaction { state in
            for i in 0..<12 {
                var row = LibraryStore.newRow(1,title:"Sensitive record " + String(i))
                row.fields["parent_id"] = scratch.id
                row.fields[i < 11 ? "is_locked" : "is_read_only"] = "1"
                store.enqueue(row,in:&state)
            }
        }
        let blockers = store.notebookTrashIssue(id:scratch.id)!
        precondition(blockers.contains("11 · Locked in Joplin") && blockers.contains("1 · Read only"))
        precondition(!blockers.contains("Sensitive record") && blockers.contains("1 · Conflict copy"))
        print("PASS: scope persistence, accent matching, excerpts, selection stability, protected and deleted items, conflict blockers")
        let titles = try store.createNotebook(title:"Display titles")
        let styled = try store.createNote(notebookID:titles.id, body:"<p><strong>ÉCL</strong>AIR</p><p>Next</p>")
        let styledCatalog = LibraryCatalog(store:store,space:"personal")
        precondition(MobileNoteText.title(styled) == "ÉCLAIR")
        precondition(MobileNoteText.plain(styled.body,markup:2) == "ÉCLAIR Next")
        precondition(ids(styledCatalog.notes(.notebook(titles.id),query:"eclair",preferences:prefs)) == [styled.id])
        try store.trashNote(id:styled.id)
        let zulu = try store.createNote(notebookID:titles.id, body:"<p><br></p><h2>Zulu &amp; café</h2><p>Second</p>")
        let apple = try store.createNote(notebookID:titles.id, title:"Apple")
        let scope = LibraryScope.notebook(titles.id)
        var alphabetical = LibraryPreferences()
        alphabetical.changeSort(for:nil,field:.title,descending:false)
        let names = LibraryCatalog(store:store,space:"personal")
        precondition(ids(names.notes(scope,query:"",preferences:alphabetical)) == [apple.id,zulu.id])
        alphabetical.changeSort(for:nil,descending:true)
        precondition(ids(names.notes(scope,query:"",preferences:alphabetical)) == [zulu.id,apple.id])
        precondition(MobileNoteText.title(zulu) == "Zulu & café")
        precondition(store.noteLocation(zulu) == "Personal › Display titles")
        precondition(MobileNoteText.title(zulu).localizedStandardContains("cafe"))
        precondition(ids(names.notes(scope,query:"cafe",preferences:alphabetical)) == [zulu.id])
        let merged = try store.mergeNotes([apple.id,zulu.id],versions:[apple.id:apple.updatedAt,zulu.id:zulu.updatedAt],
                                          title:"Together",spaceID:"personal")
        precondition(merged.body.contains("<h2>Zulu &amp; café</h2>"))
        precondition(store.note(id:zulu.id)?.title == "")
        print("PASS: Display titles sort, search and merge consistently without overwriting blank titles.")
        try checkNotebookTree(directory.appendingPathComponent("notebook-tree"))
        print("Note and notebook links, access checks, catalog search, pins, notebook ordering, tags, tasks, spaces, tree, templates, trash and lock checks passed.")
    }

    @MainActor private static func checkNotebookTree(_ directory: URL) throws {
        let store = try LibraryStore(directory: directory)
        func catalog(_ space: String = "personal") -> LibraryCatalog {
            LibraryCatalog(store: store, space: space)
        }
        func rejects(_ operation: () throws -> Void) throws {
            do { try operation() } catch LibraryBatchError.changed { return }
            preconditionFailure("Invalid or stale notebook arrangement was accepted")
        }
        let alpha = try store.createNotebook(title: "Alpha")
        let beta = try store.createNotebook(title: "Beta")
        let zulu = try store.createNotebook(title: "Zulu")
        let first = try store.createNotebook(title: "Volume 2", parentID: alpha.id)
        let last = try store.createNotebook(title: "Volume 10", parentID: alpha.id)
        let target = try store.createNotebook(title: "Café", parentID: last.id)
        let space = try store.createSpace(title: "Work")
        let separate = try store.createNotebook(title: "Café Work", parentID: alpha.id, spaceID: space.id)
        let workBook = try store.createNotebook(title: "Archive", spaceID: space.id)
        let initial = catalog()
        let alphabetic = [alpha.id, first.id, last.id, target.id, beta.id, zulu.id]
        precondition(initial.rows(collapsed: []).map { $0.book.id } == alphabetic)
        let filtered = initial.rows(collapsed: [alpha.id, last.id], query: " CAFE ")
        precondition(filtered.map { $0.book.id } == [alpha.id, last.id, target.id])
        precondition(filtered.map(\.depth) == [0, 1, 2] && filtered.map(\.hasChildren) == [true, true, false])
        precondition(initial.rows(collapsed: [alpha.id], query: "  ").count == 3)
        precondition(initial.rows(collapsed: [], query: "missing").isEmpty)
        precondition(initial.ancestorIDs(of: target.id) == [alpha.id, last.id])
        precondition(initial.ancestorIDs(of: separate.id).isEmpty && initial.siblings(of: separate.id).isEmpty)
        let work = catalog(space.id)
        precondition(work.visibleParentID(of: separate.id) == nil && work.ancestorIDs(of: separate.id).isEmpty)
        precondition(work.siblings(of: separate.id).map(\.id) == [workBook.id, separate.id])
        precondition(work.rows(collapsed: [], query: "work   CAFE").map(\.book.id) == [separate.id])
        let originalBooks = store.visibleNotebooks
        let rootOrder = [zulu.id, beta.id, alpha.id]
        try initial.arrangeNotebooks(parentID: nil, orderedIDs: rootOrder)
        try rejects { try initial.arrangeNotebooks(parentID: nil, orderedIDs: [beta.id, alpha.id, zulu.id]) }
        try catalog().arrangeNotebooks(parentID: alpha.id, orderedIDs: [last.id, first.id])
        try work.arrangeNotebooks(parentID: nil, orderedIDs: [separate.id, workBook.id])
        precondition(store.visibleNotebooks == originalBooks)
        let raw = LibraryOrganization(store.data).treeOrders
        precondition(raw["tree.personal.root"] == rootOrder)
        precondition(raw["tree.personal." + alpha.id] == [last.id, first.id])
        precondition(raw["tree." + space.id + ".root"] == [separate.id, workBook.id])
        let ordered = catalog()
        precondition(ordered.rows(collapsed: []).map { $0.book.id } == alphabetic)
        let custom = rootOrder + [last.id, target.id, first.id]
        precondition(ordered.rows(collapsed: [], manual: true).map { $0.book.id } == custom)
        precondition(ordered.rows(collapsed: [alpha.id], query: "volume", manual: true).map { $0.book.id }
                     == [alpha.id, last.id, first.id])
        try rejects { try ordered.arrangeNotebooks(parentID: alpha.id, orderedIDs: [target.id, last.id]) }
        try rejects { try ordered.arrangeNotebooks(parentID: alpha.id, orderedIDs: [last.id, last.id]) }
        try rejects { try ordered.arrangeNotebooks(parentID: nil, orderedIDs: [alpha.id, beta.id, separate.id]) }
        let peer = try LibraryStore(directory: directory.appendingPathComponent("peer"))
        try peer.applySyncPage(store.pendingSyncItems().map { .upsert($0.item) }, cursor: "1", account: "tree")
        let synced = LibraryCatalog(store: peer, space: "personal")
        precondition(synced.rows(collapsed: [], manual: true).map { $0.book.id } == custom)
        precondition(synced.rows(collapsed: []).map { $0.book.id } == alphabetic)
        try store.setLocked(notebookID: beta.id, locked: true)
        let locked = catalog()
        precondition(locked.rows(collapsed: [], query: "beta").isEmpty)
        precondition(locked.siblings(of: alpha.id, manual: true).map(\.id) == [zulu.id, alpha.id])
        try rejects { try ordered.arrangeNotebooks(parentID: nil, orderedIDs: rootOrder) }
        try locked.arrangeNotebooks(parentID: nil, orderedIDs: [alpha.id, zulu.id])
        precondition(store.isDirectlyLocked(id: beta.id))
        store.setUnlocked(true)
        precondition(catalog().siblings(of: alpha.id, manual: true).map(\.id) == [alpha.id, beta.id, zulu.id])
        try store.trashNotebook(id: beta.id)
        precondition(catalog().rows(collapsed: [], query: "beta").isEmpty)
        try catalog().arrangeNotebooks(parentID: nil, orderedIDs: [zulu.id, alpha.id])
        try store.restoreNotebook(id: beta.id)
        precondition(catalog().siblings(of: alpha.id, manual: true).map(\.id) == rootOrder)
        let old = catalog()
        let added = try store.createNotebook(title: "Aardvark")
        precondition(catalog().siblings(of: added.id, manual: true).map(\.id) == rootOrder + [added.id])
        try rejects { try old.arrangeNotebooks(parentID: nil, orderedIDs: rootOrder) }
        let beforeLock = catalog()
        store.setApplicationLocked(true)
        precondition(catalog().rows(collapsed: [], manual: true).isEmpty)
        try rejects { try beforeLock.arrangeNotebooks(parentID: nil, orderedIDs: rootOrder + [added.id]) }
        let reopened = try LibraryStore(directory: directory)
        reopened.setUnlocked(true)
        let saved = LibraryCatalog(store: reopened, space: "personal")
        precondition(saved.siblings(of: alpha.id, manual: true).map(\.id) == rootOrder + [added.id])
        let revision = reopened.changeSequence
        try saved.arrangeNotebooks(parentID: nil, orderedIDs: rootOrder + [added.id])
        precondition(reopened.changeSequence == revision)
        try reopened.applySharedNotebook(id: added.id, shareID: "work-share")
        try reopened.applySharePermissions(["work-share": false], owned: [])
        let shared = reopened.data.items[added.id]
        let sharedTree = LibraryCatalog(store: reopened, space: "personal")
        precondition(sharedTree.byID[added.id]?.readOnly == true)
        try sharedTree.arrangeNotebooks(parentID: nil, orderedIDs: [added.id] + rootOrder)
        precondition(reopened.data.items[added.id] == shared)
        let metadata = reopened.data.items.values.first(where: LibraryOrganization.isCatalog)!
        try reopened.setLocked(notebookID: metadata.id, locked: true)
        reopened.setUnlocked(false)
        do {
            try LibraryCatalog(store: reopened, space: "personal")
                .arrangeNotebooks(parentID: alpha.id, orderedIDs: [first.id, last.id])
            preconditionFailure("Cannot rewrite a protected organization catalog")
        } catch LibraryError.unavailable {}
        precondition(reopened.data.items[metadata.id] == metadata)
        print("PASS: Notebook path filtering, sibling order, space boundaries, private sync, hidden slots and stale screens.")
    }
}
