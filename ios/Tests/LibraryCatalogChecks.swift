import Foundation

@main struct LibraryCatalogChecks {
    @MainActor static func checkEditedOrder(_ directory: URL) throws {
        let store = try LibraryStore(directory:directory)
        let book = try store.createNotebook(title:"Ordering")
        let a = try store.createNote(notebookID:book.id,title:"A",body:"Old")
        let b = try store.createNote(notebookID:book.id,title:"B",body:"New")
        // A sync-only revision should not make the oldest edit appear first.
        try store.transaction(local:false) { state in
            state.items[a.id]?.fields["updated_time"] = "3000"
            state.items[a.id]?.fields["user_updated_time"] = "1000"
            state.items[b.id]?.fields["updated_time"] = "2000"
            state.items[b.id]?.fields["user_updated_time"] = "0"
        }
        @MainActor func order(_ source: LibraryStore) -> [String] {
            LibraryCatalog(store:source,space:"personal").notes(.all,query:"",preferences:source.preferences).map(\.id)
        }
        precondition(order(store) == [b.id,a.id])
        var rule = store.preferences
        rule.changeSort(for:nil,field:.updated,descending:false)
        try store.setPreferences(rule)
        precondition(order(store) == [a.id,b.id])
        rule.changeSort(for:nil,descending:true)
        try store.setPreferences(rule)
        let reopened = try LibraryStore(directory:directory)
        precondition(order(reopened) == [b.id,a.id])
        let edited = try reopened.saveNote(id:a.id,title:"A",body:"Changed",expectedUpdatedAt:3000,typing:true)
        precondition(edited.editedAt == edited.updatedAt && order(reopened) == [a.id,b.id])
        try reopened.setNotePinned(id:b.id,true)
        precondition(order(reopened) == [b.id,a.id])
    }

    @MainActor static func main() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("lots-catalog-" + UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        try checkEditedOrder(directory.appendingPathComponent("edited"))
        let store = try LibraryStore(directory: directory)
        var sample = LibraryNote(id:"test",title:"Sample",body:"Pick up the permit by six.",notebookID:"test",
            shareID:"",createdAt:1,updatedAt:1,deletedAt:0,markupLanguage:2,tagIDs:[],notebookIDs:[],
            pinned:false,shortcut:false,locked:false,readOnly:false,isConflict:false)
        precondition(LibraryQuery("permit").excerpt(in:sample,tags:[]) == sample.body)
        sample.body = "A considerably longer sentence about café reservations"
        let clip = LibraryQuery("cafe").excerpt(in:sample,tags:[])
        precondition(clip == "…sentence about café reservations")
        // Tags are removed by hand for speed. Compare with the original pattern.
        let tags = try NSRegularExpression(pattern: #"(?is)<!--.*?(?:-->|\z)|</?[a-z][\w:-]*(?:[^<>\"\x27]|\"[^\"]*\"|\x27[^\x27]*\x27)*>"#)
        let pieces = ["<", ">", "\"", "'", "/", "a", "p class", "=", " ", "\n", "<!--", "-->", "--", "é", "🎯", "<B>", "</b>", "<a href=\"x>y\">", "1", "&amp;"]
        var generator = SystemRandomNumberGenerator()
        for _ in 0..<20000 {
            let html = (0..<Int.random(in:0...14,using:&generator)).map { _ in pieces.randomElement(using:&generator)! }.joined()
            let expected = tags.stringByReplacingMatches(in:html,range:NSRange(html.startIndex...,in:html),withTemplate:" ")
            precondition(MobileNoteText.withoutTags(html) == expected, "Tags differ: " + html.debugDescription)
        }
        precondition(MobileNoteText.plain("<p>One</p>\u{a0}<script>x</script>\n two &lt;b&gt; ",markup:2) == "One two <b>")
        for text in ["plain words", "<p>Check</p>".lowercased().replacingOccurrences(of:"check",with:"chek")] {
            precondition(!MobileNoteText.mayHaveTasks(text))
        }
        for text in ["- [ ] a", "<INPUT TYPE=CHECKBOX>", "<li data-list=\"unchecked\">", "<li class=\"Task-list-item\">"] {
            precondition(MobileNoteText.mayHaveTasks(text), text)
        }
        precondition(MobileNoteText.contains(MobileNoteText.folded("CAFE"),in:MobileNoteText.folded("Un café")))
        // The same ID may be projected again after an edit or privacy change.
        precondition(store.searchBody(sample) { "original" } == "original")
        precondition(store.searchBody(sample) { "miss" } == "original")
        sample.body = "updated"
        precondition(store.searchBody(sample) { "new" } == "new")
        store.setApplicationLocked(true)
        precondition(store.searchBody(sample) { "uncached" } == "uncached")
        store.setApplicationLocked(false)
        precondition(store.searchBody(sample) { "reopened" } == "reopened")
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
        try store.setOrganization("tree.personal",other.id+","+personal.id)
        try store.setOrganization("muted."+personal.id,"1")
        let trimmed = LibraryCatalog(store:store,space:"personal")
        precondition(trimmed.rows(expanded:[]).map { $0.book.id } == [other.id])
        try store.setOrganization("muted."+personal.id,nil)
        let catalog = LibraryCatalog(store: store, space: "personal")
        precondition(catalog.rows(expanded:[]).map { $0.book.id } == [other.id,personal.id])
        try store.setOrganization("tree.personal",nil)
        let prefs = store.preferences
        func ids(_ records: [LibraryNote]) -> [String] { records.map(\.id) }
        precondition(catalog.books.map(\.id).sorted() == [personal.id, other.id].sorted())
        precondition(catalog.active.count == 2 && catalog.templates.count == 1)
        precondition(ids(catalog.notes(.all,query:"tag:maintenance is:today",preferences:prefs)) == [task.id])
        precondition(ids(catalog.notes(.all,query:"tag:maintenance tag:missing",preferences:prefs)).isEmpty)
        precondition(ids(catalog.notes(.all,query:"is:untagged",preferences:prefs)) == [done.id])
        precondition(ids(catalog.notes(.all, query: "Hull maintenance", preferences: prefs)) == [task.id])
        precondition(ids(catalog.notes(.quick, query: "", preferences: prefs)) == [task.id])
        precondition(ids(catalog.notes(.tasks, query: "", preferences: prefs)) == [task.id])
        precondition(catalog.notes(.all, query: "", preferences: prefs).first?.id == task.id)
        precondition(MobileNoteText.preview(task).contains("hull & fittings."))
        let studio = LibraryCatalog(store: store, space: space.id)
        precondition(studio.rows(expanded: [project.id]).map(\.depth) == [0,1])
        precondition(studio.rows(expanded: []).count == 1 && studio.nestedUnder(child.id, parent: project.id))
        let tree = studio.rows(expanded: [project.id])
        precondition(tree[0].family == tree[1].family && tree[0].guides.isEmpty && tree[1].guides == [false])
        precondition(tree[0].hasChildren && !tree[1].hasChildren)
        precondition(studio.templates.count == 1 && studio.active.count == 1)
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
        let widget = store.note(id:task.id)!
        precondition(widget.matchesWidgetScope("pinned") { _ in false })
        precondition(widget.matchesWidgetScope("tag."+catalog.tags[0].id) { _ in false })
        precondition(widget.matchesWidgetScope("book."+personal.id) { _ in false })
        precondition(!widget.matchesWidgetScope("book."+personal.id) { _ in true })
        precondition(!widget.matchesWidgetScope("tag.unknown") { _ in false })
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
        let pendingBefore = Set(store.data.pending.values.map { $0.item.id })
        custom.changeSort(for:bookKey, field:.title)
        custom.changeSort(for:tagKey, field:.created, descending:false)
        try store.setPreferences(custom)
        let persisted = try LibraryStore(directory:directory)
        precondition(persisted.preferences.sortRule(for:bookKey) == LibrarySortRule(sort:.title,descending:false))
        precondition(persisted.preferences.sortRule(for:tagKey) == LibrarySortRule(sort:.created,descending:false))
        precondition(persisted.preferences.sortRule(for:otherTagKey) == prefs.sortRule(for:nil))
        precondition(persisted.preferences.sort == prefs.sort && Set(persisted.data.pending.values.map { $0.item.id }) == pendingBefore)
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
        precondition(LibraryOrganization(store.data).sorts[bookKey] == nil)
        precondition(LibraryOrganization(store.data).sorts[tagKey] == nil)
        print("PASS: Synced scoped sorts, independent direction, legacy preferences, saved manual order and reset.")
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
        // A guide stops after the last child, including when a branch is collapsed.
        let root = try store.createNotebook(title:"Tree root")
        let branch = try store.createNotebook(title:"A branch",parentID:root.id)
        let leaf = try store.createNotebook(title:"Leaf",parentID:branch.id)
        let last = try store.createNotebook(title:"Z branch",parentID:root.id)
        let nested = LibraryCatalog(store:store,space:"personal")
        precondition(nested.subnotebooks(in:.notebook(root.id)).map(\.id) == [branch.id,last.id])
        precondition(nested.subnotebooks(in:.notebook(branch.id)).map(\.id) == [leaf.id])
        precondition(nested.subnotebooks(in:.notebook(leaf.id)).isEmpty && nested.subnotebooks(in:.all).isEmpty)
        try store.setOrganization("tree."+root.id,last.id+","+branch.id)
        precondition(LibraryCatalog(store:store,space:"personal").subnotebooks(in:.notebook(root.id)).first?.id == last.id)
        try store.setOrganization("muted."+last.id,"1")
        precondition(LibraryCatalog(store:store,space:"personal").subnotebooks(in:.notebook(root.id)).map(\.id) == [branch.id])
        try store.setOrganization("muted."+last.id,nil)
        try store.setOrganization("tree."+root.id,nil)
        var disclosure = NotebookExpansion()
        precondition(nested.rows(expanded:disclosure.ids).allSatisfy { $0.depth == 0 })
        disclosure.toggle(root.id, in:nested)
        precondition(nested.rows(expanded:disclosure.ids).contains { $0.book.id == branch.id })
        precondition(!nested.rows(expanded:disclosure.ids).contains { $0.book.id == leaf.id })
        disclosure.toggle(branch.id, in:nested)
        disclosure.toggle(project.id, in:studio)
        disclosure = NotebookExpansion(rawValue:disclosure.rawValue)
        precondition(nested.rows(expanded:disclosure.ids).contains { $0.book.id == leaf.id })
        disclosure.toggle(root.id, in:nested)
        precondition(disclosure.ids == [project.id])
        disclosure.revealParent(branch.id, in:nested)
        precondition(disclosure.ids == [project.id, root.id, branch.id])
        print("PASS: Collapsed defaults, single-level disclosure, restored expansion, independent spaces and new child paths.")
        let outlines = Dictionary(uniqueKeysWithValues:nested.rows(expanded:[root.id,branch.id]).map { ($0.book.id,$0) })
        precondition(outlines[branch.id]?.guides == [true])
        precondition(outlines[leaf.id]?.guides == [true,false])
        precondition(outlines[last.id]?.guides == [false])
        precondition(outlines[root.id]?.family == outlines[leaf.id]?.family)
        precondition(!nested.rows(expanded:[root.id]).contains { $0.book.id == leaf.id })
        let dynamic = try store.createNote(notebookID:root.id,title:"Log {{date}} {{YYYY}}-{{MM}}-{{DD}}",body:"<p>{{Time}} {{datetime}} {{HH}}:{{mm}} {{EEEE}}</p>")
        try store.setTemplate(noteID:dynamic.id,true)
        let blueprint = store.templates.first { $0.title == dynamic.title }!
        let expanded = try store.createFromTemplate(id:blueprint.id,notebookID:root.id)
        precondition(!expanded.title.contains("{{") && !expanded.body.contains("{{"))
        try store.setTags(noteID:expanded.id,titles:["example","intact"])
        let tagID = store.tags.first { $0.title == "example" }!.id
        try store.manageTag(id:tagID,expectedTitle:"example",replacement:"renamed",expectedIDs:[expanded.id])
        precondition(store.tagSnapshot(noteID:expanded.id)[tagID] == "renamed")
        do {
            try store.manageTag(id:tagID,expectedTitle:"example",replacement:nil,expectedIDs:[expanded.id])
            preconditionFailure("A stale confirmation deleted a renamed tag")
        } catch LibraryError.stale {}
        precondition(store.tagSnapshot(noteID:expanded.id)[tagID] == "renamed")
        try store.manageTag(id:tagID,expectedTitle:"renamed",replacement:nil,expectedIDs:[expanded.id])
        precondition(Set(store.tagSnapshot(noteID:expanded.id).values) == ["intact"])
        print("PASS: scope persistence, accent matching, excerpts, selection stability, protected and deleted items, conflict blockers")
        let inbox = try store.createNotebook(title:"Inbox")
        let nestedInbox = try store.createNotebook(title:"Inbox",parentID:root.id)
        try store.setOrganization("tree.personal",root.id+","+inbox.id)
        try store.setOrganization("tree."+root.id,last.id+","+nestedInbox.id)
        let arranged = LibraryCatalog(store:store,space:"personal")
        precondition(arranged.books.first?.id == inbox.id)
        precondition(arranged.rows(expanded:[]).first?.book.id == inbox.id)
        precondition(arranged.subnotebooks(in:.notebook(root.id)).first?.id == last.id)
        print("Note and notebook links, access checks, catalog search, pins, notebook ordering, tags, tasks, spaces, tree, templates, trash and lock checks passed.")
    }
}
