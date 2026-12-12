import CryptoKit
import Foundation

/// Frozen when a capture starts. Do not route to an arbitrary Inbox if the
/// operator changes space, sync moves the notebook or its permissions change.
struct CaptureDestination: Equatable {
    let spaceID: String
    let notebookID: String?
    let title: String
}

extension LibraryStore {
    func captureBooks(in space: String? = nil) -> [LibraryNotebook] {
        let templates = templateNotebookIDs
        return visibleNotebooks.filter { book in
            book.deletedAt == 0 && book.shareID.isEmpty && !book.locked && !book.readOnly &&
                !templates.contains(book.id) && (space == nil || (book.spaceID ?? "personal") == space)
        }
    }

    func captureDestination(in space: String, preferred: String? = nil) throws -> CaptureDestination {
        guard !applicationLocked, let zone = spaces.first(where: { $0.id == space }) else { throw LibraryError.destination }
        let eligible = captureBooks(in:space)
        let chosen: LibraryNotebook?
        if let preferred, !preferred.isEmpty {
            guard let book = eligible.first(where: { $0.id == preferred }) else { throw LibraryError.destination }
            chosen = book
        } else {
            chosen = eligible.filter { $0.parentID == nil && $0.title == "Inbox" }.min { $0.id < $1.id }
        }
        var path = [chosen?.title ?? "Inbox"]
        var parent = chosen?.parentID, seen = Set<String>()
        while let id = parent, seen.insert(id).inserted, let book = eligible.first(where:{ $0.id == id }) {
            path.append(book.title)
            parent = book.parentID
        }
        path.append(zone.title)
        return CaptureDestination(spaceID:space,notebookID:chosen?.id,title:path.reversed().joined(separator:" › "))
    }

    func destinationForCapture(_ choice: CaptureDestination) throws -> String {
        let current = try captureDestination(in:choice.spaceID, preferred:choice.notebookID)
        if let chosen = current.notebookID { return chosen }
        return try createNotebook(title:"Inbox",spaceID:choice.spaceID == "personal" ? nil : choice.spaceID).id
    }

    // A failed entry stays in the queue, but does not block unrelated captures.
    // If acknowledgement fails, the persisted source ID prevents duplicate notes.
    func drainCaptures(_ captures: [InboxCapture], notebookID: String? = nil,
                       acknowledge: (UUID) throws -> Void) -> [UUID: String] {
        var failures = [UUID:String]()
        for capture in captures {
            guard !applicationLocked else { break }
            do {
                try importCapture(capture, notebookID:notebookID)
                try acknowledge(capture.id)
            } catch { failures[capture.id] = error.localizedDescription }
        }
        return failures
    }

    func importCapture(_ capture: InboxCapture, notebookID: String? = nil) throws {
        if hasImportedCapture(capture.noteID) { return }
        let escaped: (String) -> String = { value in
            value.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;")
                .replacingOccurrences(of: ">", with: "&gt;").replacingOccurrences(of: "\"", with: "&quot;")
        }
        let lines = capture.text.components(separatedBy: .newlines)
        let paragraphs: (String) -> String = { text in
            let trimmed = text.trimmingCharacters(in:.whitespacesAndNewlines)
            return trimmed.isEmpty ? "" : "<p>" + trimmed.components(separatedBy:.newlines).map(escaped).joined(separator:"<br>") + "</p>"
        }
        var body = paragraphs(capture.text)
        if let article = capture.article, !article.blocks.isEmpty, let range = capture.text.range(of:article.plainText) {
            var listing = false
            body = paragraphs(String(capture.text[..<range.lowerBound]))
            for block in article.blocks {
                let content = escaped(block.text)
                if block.kind == .li {
                    if !listing { body += "<ul>"; listing = true }
                    body += "<li>" + content + "</li>"; continue
                }
                if listing { body += "</ul>"; listing = false }
                let tag = block.kind == .quote ? "blockquote" : block.kind == .code ? "pre" : block.kind.rawValue
                body += "<" + tag + ">" + content + "</" + tag + ">"
            }
            if listing { body += "</ul>" }
            if article.truncated { body += "<p>Article excerpt. Open the source link to continue reading.</p>" }
            body += paragraphs(String(capture.text[range.upperBound...]))
        }
        for link in capture.links where ["https","http"].contains(link.scheme?.lowercased() ?? "") && link.host != nil {
            let href = escaped(link.absoluteString)
            body += "<p><a href=\"\(href)\">\(href)</a></p>"
        }
        let name = capture.title.trimmingCharacters(in: .whitespacesAndNewlines)
        let fallback = lines.first(where:{ !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty })
            ?? capture.files.first?.name ?? capture.links.first?.host ?? "Shared note"
        _ = try importCapturedNote(sourceID: capture.noteID, notebookID: notebookID,
            title: name.isEmpty ? String(fallback.prefix(120)) : name, body: body,
            attachments: capture.files.map { (id:$0.id, url:$0.url, name:$0.name) })
    }

    @discardableResult
    func importFilesAsNote(_ files: [CaptureAttachment], title: String? = nil, notebookID: String? = nil) throws -> LibraryNote {
        guard let first = files.first else { throw CaptureProblem.noItems }
        // The same staged selection can be retried after a failed import. Keep
        // its note identifier separate from all of its resource identifiers.
        let bytes = Data(("files:" + files.map(\.id).joined(separator:",")).utf8)
        let sourceID = SHA256.hash(data: bytes).prefix(16).map { String(format:"%02x",$0) }.joined()
        return try importCapturedNote(sourceID: sourceID, notebookID: notebookID, title: title ?? first.name, body: "",
                                      attachments: files.map { (id:$0.id, url:$0.url, name:$0.name) })
    }
}
