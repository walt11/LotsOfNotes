// Compile this macOS-hosted check with CaptureRoute.swift, WidgetNotes.swift and SharedCaptureInbox.swift.
import Foundation
import UniformTypeIdentifiers

@main
enum CaptureInboxChecks {
    static func main() throws {
        let itemID = "0123456789abcdef0123456789abcdef"
        let incoming = IncomingAction(URL(string:"lotsofnotes://action/new-note?title=A%20B&text=Hello%26there&notebook="+itemID)!)
        precondition(incoming?.title == "A B" && incoming?.text == "Hello&there" && incoming?.destination == itemID)
        precondition(IncomingAction(URL(string:"lotsofnotes://action/delete?title=Bad")!) == nil)
        precondition(IncomingAction(URL(string:"lotsofnotes://user@action/new-note?title=Bad")!) == nil)
        for kind in [LibraryAppLink.Kind.note, .notebook] {
            let link = LibraryAppLink(kind, id: itemID.uppercased())!
            let address = "lotsofnotes://" + kind.rawValue + "/" + itemID
            precondition(link.url.absoluteString == address)
            precondition(LibraryAppLink(url: link.url) == link)
            precondition(LibraryAppLink(url: URL(string: address.uppercased())!) == link)
            precondition(CaptureRoute(url: link.url) == nil)
            for suffix in ["/", "/extra", "?id=other", "#top", "0"] {
                precondition(LibraryAppLink(url: URL(string: address + suffix)!) == nil)
            }
        }
        for prefix in ["https://note/", "lotsofnotes://notebook:42/", "lotsofnotes://user@note/",
                       "lotsofnotes://capture/", "lotsofnotes://note//", "lotsofnotes://book/"] {
            precondition(LibraryAppLink(url:URL(string:prefix + itemID)!) == nil)
        }
        precondition(LibraryAppLink(.note, id: String(itemID.dropFirst())) == nil)
        precondition(LibraryAppLink(.notebook, id: String(repeating:"z", count:32)) == nil)
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:directory) }
        let original = Data([0,12,203,45,255])
        let file = try CaptureAttachment.writing(name:"../../kit.bin",type:.data) { try original.write(to:$0) }
        defer { file.discardStaging() }
        precondition(file.name == "kit.bin")
        try SharedCaptureInbox.enqueue(title:"Meeting",text:"Decisions",links:[URL(string:"https://example.org")!,
            URL(string:"file:///private/file")!],files:[file],in:directory)
        file.discardStaging()
        let entries = try SharedCaptureInbox.pending(in:directory)
        precondition(entries.count == 1)
        let first = entries[0]
        precondition(first.title == "Meeting" && first.text == "Decisions" && first.files[0].id == file.id)
        precondition(first.links.map(\.scheme) == ["https"] && first.noteID.count == 32)
        precondition(first.noteID != file.id)
        let bytes = try Data(contentsOf:first.files[0].url)
        precondition(bytes == original)
        first.files[0].discardStaging()  // Ownership stays with the inbox until acknowledged.
        precondition(FileManager.default.fileExists(atPath:first.files[0].url.path))
        let reloaded = try SharedCaptureInbox.pending(in:directory)
        precondition(reloaded[0].noteID == first.noteID)
        let malformed = directory.appendingPathComponent(UUID().uuidString,isDirectory:true)
        try FileManager.default.createDirectory(at:malformed,withIntermediateDirectories:false)
        let stillAvailable = try SharedCaptureInbox.pending(in:directory)
        precondition(stillAvailable.count == 1)
        try SharedCaptureInbox.acknowledge(first.id,in:directory)
        try SharedCaptureInbox.acknowledge(first.id,in:directory)
        do { _ = try SharedCaptureInbox.pending(in:directory); preconditionFailure("Unusable manifests should surface after valid captures drain") }
        catch { precondition(FileManager.default.fileExists(atPath:malformed.path)) }
        try FileManager.default.removeItem(at:malformed)
        do {
            try SharedCaptureInbox.enqueue(title:"Lost file",text:"",links:[],files:[file],in:directory)
            preconditionFailure("Expected staging to reject the removed original")
        } catch {
            let leftovers = try FileManager.default.contentsOfDirectory(atPath:directory.path)
            precondition(leftovers.isEmpty)
        }
        for route in CaptureRoute.allCases { precondition(CaptureRoute(url:route.url) == route) }
        precondition(SharedCaptureInbox.destinationLabel(custom:false).contains("Inbox"))
        precondition(!SharedCaptureInbox.destinationLabel(custom:true).contains("Inbox"))
        precondition(CaptureRoute.widgetSetup.url.absoluteString == "lotsofnotes://capture/widgets")
        for snapshot in [WidgetNotes.empty, WidgetNotes.locked] {
            precondition(snapshot.list.isEmpty && snapshot.selected == nil)
            precondition(snapshot.recentURL == CaptureRoute.widgetSetup.url && snapshot.selectedURL == CaptureRoute.widgetSetup.url)
        }
        let oldSnapshot = try JSONDecoder().decode(WidgetNotes.self, from:Data(#"{"list":[]}"#.utf8))
        precondition(oldSnapshot == .empty)
        let selected = WidgetNote(id:itemID, title:"Test", excerpt:"Excerpt")
        let configured = WidgetNotes(list:[selected],selected:selected)
        precondition(configured.recentURL == CaptureRoute.allNotes.url && configured.selectedURL == selected.url)
        let other = WidgetNote(id:String(repeating:"a",count:32), title:"Test", excerpt:"Different note")
        var pair = WidgetNotes(list:[],selected:selected,additional:[other])
        pair = try JSONDecoder().decode(WidgetNotes.self,from:JSONEncoder().encode(pair))
        precondition(pair.resolved(for:nil).selected == selected)
        precondition(pair.resolved(for:selected.id).selectedURL == selected.url)
        precondition(pair.resolved(for:other.id).selected == other)
        precondition(pair.resolved(for:other.id).selectedURL == other.url)
        precondition(pair.resolved(for:other.id).additional == nil)
        pair.selected = nil
        precondition(pair.resolved(for:nil).selected == nil && pair.resolved(for:other.id).selected == other)
        precondition(configured.resolved(for:other.id).selected == nil)
        precondition(configured.resolved(for:other.id).selectedURL == CaptureRoute.widgetSetup.url)
        precondition(WidgetNotes.locked.resolved(for:other.id) == .locked)
        precondition(WidgetNotes.locked.choices.isEmpty && WidgetNotes.empty.choices.isEmpty)
        print("PASS: Independent widget selections, duplicate titles, deep links, removed access and lock state.")
        // Simulate an inaccessible, then readable, protected snapshot without
        // touching the owner's App Group or changing its file protection.
        let snapshotBytes = try JSONEncoder().encode(configured)
        let denied = WidgetNotes.read { throw CocoaError(.fileReadNoPermission) }
        precondition(denied == nil && WidgetNotes.refreshInterval(for:denied) == 300)
        precondition(WidgetNotes.read { Data("incomplete".utf8) } == nil)
        let missing = WidgetNotes.read { try Data(contentsOf: directory.appendingPathComponent("absent.json")) }
        precondition(missing == .empty)
        let recovered = WidgetNotes.read { snapshotBytes }
        precondition(recovered == configured && WidgetNotes.refreshInterval(for:recovered) == 1800)
        let privateData = try JSONEncoder().encode(WidgetNotes.locked)
        let locked = WidgetNotes.read { privateData }
        precondition(locked == .locked && WidgetNotes.refreshInterval(for:locked) == 1800)
        precondition(locked?.choices.isEmpty == true)
        print("PASS: Protected snapshot denial, decode failure, missing file, retry, unchanged recovery and explicit lock.")
        precondition(!String(decoding:privateData,as:UTF8.self).contains(itemID))
        for invalid in ["https://capture/scan","lotsofnotes://capture/delete","lotsofnotes://capture/scan?file=foo",
                         "lotsofnotes://capture/../scan","lotsofnotes://other/new"] {
            precondition(CaptureRoute(url:URL(string:invalid)!) == nil)
        }
        print("PASS: staged binary and text captures, stable IDs, isolated file ownership, partial failures, independent recovery and widget routes.")
    }
}
