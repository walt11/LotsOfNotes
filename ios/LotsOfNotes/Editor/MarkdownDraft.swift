import Foundation
import CryptoKit

extension LibrarySourceDraft {
    init(note: LibraryNote) {
        self.init(body:note.body, baseUpdatedAt:note.updatedAt, shareID:note.shareID,
                  baseDigest:Self.digest(note.body))
    }

    private static func digest(_ text: String) -> String {
        Data(SHA256.hash(data:Data(text.utf8))).base64EncodedString()
    }

    // Equal timestamps alone do not identify the same Joplin revision.
    func matches(_ note: LibraryNote) -> Bool {
        note.markupLanguage == 1 && shareID == note.shareID && baseUpdatedAt == note.updatedAt &&
            baseDigest == Self.digest(note.body)
    }
}

extension LibraryStore {
    func sourceDraft(for id: String) -> LibrarySourceDraft? {
        guard let draft = data.settings.sourceDrafts?[id], let note = note(id:id),
              canRead(noteID:id), draft.shareID == note.shareID else { return nil }
        return draft
    }

    // A different iPad window may already have saved or discarded this draft.
    // Write only if the journal is still exactly the one we opened.
    func recordSourceDraft(id: String, draft: LibrarySourceDraft?, replacing prior: LibrarySourceDraft?) throws {
        _ = try writableNote(id)
        guard let note = note(id:id), !note.isConflict, (draft ?? prior)?.shareID == note.shareID,
              data.settings.sourceDrafts?[id] == prior else { throw LibraryError.stale }
        try transaction(local:false,project:false,scope:.settings) { state in
            if state.settings.sourceDrafts == nil { state.settings.sourceDrafts = [:] }
            state.settings.sourceDrafts?[id] = draft
        }
    }

    func commitSourceDraft(id: String, draft: LibrarySourceDraft, keepBoth: Bool) throws {
        guard let note = note(id:id), sourceDraft(for:id) == draft else { throw LibraryError.stale }
        if keepBoth {
            try preserveFailedEdit(id:id,title:note.title,text:draft.body,format:1,clearSourceDraft:true)
        } else {
            guard draft.matches(note) else { throw LibraryError.stale }
            try saveNote(id:id,title:note.title,body:draft.body,expectedUpdatedAt:draft.baseUpdatedAt,
                         markupLanguage:1,preserveCurrent:true,clearSourceDraft:true)
        }
    }
}
