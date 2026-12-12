import Foundation
import UniformTypeIdentifiers

@main
enum CaptureStoreChecks {
    @MainActor static func main() throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        defer { try? FileManager.default.removeItem(at:root) }
        let inbox = root.appendingPathComponent("inbox",isDirectory:true)
        try FileManager.default.createDirectory(at:inbox,withIntermediateDirectories:true)
        let store = try LibraryStore(directory:root.appendingPathComponent("profile",isDirectory:true))
        let image = try CaptureAttachment.writing(name:"Picture.png",type:.png) { try Data([1,7,8]).write(to:$0) }
        defer { image.discardStaging() }
        let article = ClippedArticle(blocks:[.init(kind:.h2,text:"Herb garden"),.init(kind:.li,text:"Plant <thyme>"),
                                              .init(kind:.li,text:"Water"),.init(kind:.quote,text:"Grow & share")],truncated:false)
        let annotation = "Personal comment <test>\n\n" + article.plainText + "\n\nFollow up"
        try SharedCaptureInbox.enqueue(title:"Garden",text:annotation,links:[URL(string:"https://example.org/garden")!],
                                       files:[image],article:article,in:inbox)
        guard let saved = try SharedCaptureInbox.pending(in:inbox).first else { preconditionFailure("Missing capture") }
        try store.importCapture(saved)
        guard let note = store.note(id:saved.noteID) else { preconditionFailure("Missing imported note") }
        precondition(note.title == "Garden" && note.body.contains("<h2>Herb garden</h2>"))
        precondition(note.body.contains("<ul><li>Plant &lt;thyme&gt;</li><li>Water</li></ul>"))
        precondition(note.body.contains("Personal comment &lt;test&gt;") && note.body.contains("<p>Follow up</p>"))
        precondition(note.body.contains("https://example.org/garden") && note.body.contains(":/" + image.id))
        guard let url = store.localResourceURL(id:image.id,noteID:note.id) else { preconditionFailure("Missing image bytes") }
        let bytes = try Data(contentsOf:url)
        precondition(bytes == Data([1,7,8]))
        let before = store.notes.count
        try store.importCapture(saved); precondition(store.notes.count == before)
        let duplicate = try LibraryStore(directory:root.appendingPathComponent("profile",isDirectory:true))
        try duplicate.importCapture(saved); precondition(duplicate.notes.count == before)
        try SharedCaptureInbox.acknowledge(saved.id,in:inbox)
        let work = try store.createSpace(title:"Work")
        let chosen = try store.createNotebook(title:"Inbox",spaceID:work.id)
        let destination = try store.captureDestination(in:work.id)
        precondition(destination.notebookID == chosen.id)
        let otherFile = try CaptureAttachment.writing(name:"Work.png",type:.png) { try Data([3]).write(to:$0) }
        defer { otherFile.discardStaging() }
        let item = try store.importFilesAsNote([otherFile], notebookID:store.destinationForCapture(destination))
        precondition(item.notebookID == chosen.id)
        try store.assignNotebook(id:chosen.id,spaceID:nil)
        do { _ = try store.destinationForCapture(destination); fatalError("Reassigned capture destination") }
        catch LibraryError.destination {}
        try SharedCaptureInbox.enqueue(title:"A",text:"First",links:[],files:[],in:inbox)
        try SharedCaptureInbox.enqueue(title:"B",text:"Next",links:[],files:[],in:inbox)
        let batch = try SharedCaptureInbox.pending(in:inbox)
        let count = store.notes.count
        let failures = store.drainCaptures(batch) { id in
            if id == batch.first?.id { throw LibraryError.unavailable }
            try SharedCaptureInbox.acknowledge(id,in:inbox)
        }
        precondition(failures.count == 1 && store.notes.count == count + 2)
        let waiting = try SharedCaptureInbox.pending(in:inbox)
        precondition(waiting.count == 1)
        let reopened = try LibraryStore(directory:root.appendingPathComponent("profile",isDirectory:true))
        reopened.setApplicationLocked(true)
        _ = reopened.drainCaptures(waiting) { _ in fatalError("Acknowledged a capture while locked") }
        reopened.setApplicationLocked(false)
        let retried = reopened.drainCaptures(waiting) { try SharedCaptureInbox.acknowledge($0,in:inbox) }
        let nowEmpty = try SharedCaptureInbox.pending(in:inbox)
        precondition(nowEmpty.isEmpty && retried.isEmpty && reopened.notes.count == count + 2)
        // The first capture's file vanishes after enumeration. The second
        // must still import. Restoring the bytes permits a clean retry.
        let file = try CaptureAttachment.writing(name:"Recovered.png",type:.png) { try Data([9,5]).write(to:$0) }
        defer { file.discardStaging() }
        try SharedCaptureInbox.enqueue(title:"Incomplete",text:"",links:[],files:[file],in:inbox)
        try SharedCaptureInbox.enqueue(title:"Good",text:"Independent",links:[],files:[],in:inbox)
        let pending = try SharedCaptureInbox.pending(in:inbox)
        let broken = pending.first { $0.title == "Incomplete" }!
        let good = pending.first { $0.title == "Good" }!
        let missing = broken.files[0].url
        let original = try Data(contentsOf:missing)
        try FileManager.default.removeItem(at:missing)
        let errors = reopened.drainCaptures([broken,good]) { try SharedCaptureInbox.acknowledge($0,in:inbox) }
        precondition(errors.count == 1 && errors[broken.id] != nil && reopened.note(id:good.noteID) != nil)
        precondition(reopened.note(id:broken.noteID) == nil)
        try original.write(to:missing)
        let afterRestart = try LibraryStore(directory:root.appendingPathComponent("profile",isDirectory:true))
        let retriedFiles = afterRestart.drainCaptures(try SharedCaptureInbox.pending(in:inbox)) { try SharedCaptureInbox.acknowledge($0,in:inbox) }
        precondition(retriedFiles.isEmpty && afterRestart.notes.count == count + 4)
        precondition(afterRestart.localResourceURL(id:file.id,noteID:broken.noteID) != nil)
        print("PASS: secondary-space capture, destination move rejection, missing bytes and independent capture retries.")
        print("PASS: Safari article structure and annotations, escaped text, imported binary links, durable duplicate suppression across store restart.")
    }
}
