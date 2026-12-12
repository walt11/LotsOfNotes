import Foundation

@main struct MarkdownDraftChecks {
    @MainActor static func main() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("lots-drafts-" + UUID().uuidString)
        defer { try? FileManager.default.removeItem(at:folder) }
        let id: String
        var draft: LibrarySourceDraft
        do {
            let store = try LibraryStore(directory:folder)
            let book = try store.createNotebook(title:"Markdown")
            let item = try store.createNote(notebookID:book.id,title:"Source",body:"Original")
            let note = try store.saveNote(id:item.id,title:item.title,body:item.body,expectedUpdatedAt:item.updatedAt,markupLanguage:1)
            id = item.id
            for change in store.pendingSyncItems() { try store.acknowledgeSync(token:change.token) }
            draft = LibrarySourceDraft(note:note)
            draft.body = "# Offline\nFirst line"
            try store.recordSourceDraft(id:id,draft:draft,replacing:nil)
            precondition(store.pendingSyncItems().isEmpty && store.note(id:id)?.body == "Original")
            var sameTick = note
            sameTick.body += " changed"
            precondition(!draft.matches(sameTick))
        }
        let store = try LibraryStore(directory:folder)
        precondition(store.sourceDraft(for:id) == draft)
        do {
            try store.recordSourceDraft(id:id,draft:draft,replacing:nil)
            fatalError("Second window overwrote a newer draft")
        } catch LibraryError.stale {}
        try store.setLocked(noteID:id,locked:true)
        store.setUnlocked(false)
        precondition(store.sourceDraft(for:id) == nil)
        store.setUnlocked(true)
        precondition(store.sourceDraft(for:id) == draft)
        let note = store.note(id:id)!
        let next = try store.saveNote(id:id,title:note.title,body:"Incoming",expectedUpdatedAt:note.updatedAt,markupLanguage:1)
        do {
            try store.commitSourceDraft(id:id,draft:draft,keepBoth:false)
            fatalError("Stale source overwrote the current note")
        } catch LibraryError.stale {}
        precondition(store.sourceDraft(for:id) == draft)
        try store.commitSourceDraft(id:id,draft:draft,keepBoth:true)
        precondition(store.sourceDraft(for:id) == nil && store.note(id:id)?.body == next.body)
        precondition(store.notes.contains { $0.isConflict && $0.body == draft.body && $0.locked })
        var empty = LibrarySourceDraft(note:next)
        empty.body = ""
        try store.recordSourceDraft(id:id,draft:empty,replacing:nil)
        try store.recordSourceDraft(id:id,draft:nil,replacing:empty)
        precondition(store.sourceDraft(for:id) == nil)
        try store.recordSourceDraft(id:id,draft:empty,replacing:nil)
        try store.commitSourceDraft(id:id,draft:empty,keepBoth:false)
        let reopened = try LibraryStore(directory:folder)
        reopened.setUnlocked(true)
        precondition(reopened.sourceDraft(for:id) == nil && reopened.note(id:id)?.body == "")
        print("PASS Markdown source journaling, relaunch, permissions, comparison, recovery, discard and save")
    }
}
