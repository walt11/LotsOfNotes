import Foundation

/// Compile with CollectionArchive.swift and run on macOS, which provides /usr/bin/ditto.
@main private struct CollectionArchiveChecks {
    struct Failed: Error { let message: String }
    static func assert(_ condition: Bool, _ message: String) throws {
        if !condition { throw Failed(message:message) }
    }
    static func main() throws {
        let manager = FileManager.default
        let root = manager.temporaryDirectory.appendingPathComponent("lots-archive-check-" + UUID().uuidString)
        let input = root.appendingPathComponent("notes"), output = root.appendingPathComponent("output")
        defer { try? manager.removeItem(at:root) }
        for folder in [input,output] { try manager.createDirectory(at:folder,withIntermediateDirectories:true) }
        let records = [("1","Report"),("2","réport"),("3","//.."),("4",String(repeating:"文",count:200)),("5","Empty")]
        let names = CollectionArchive.fileNames(records,extension:"html")
        try assert(names["2"] == "réport (2).html" && names["3"] == "Untitled.html", "Title collisions and paths")
        try assert(names["4"]!.utf8.count <= 145, "Long Unicode filename")
        var prng: UInt64 = 91
        let large = Data((0...210_500).map { _ -> UInt8 in
            prng = prng &* 6_364_136_223_846_793_005 &+ 1
            return UInt8(truncatingIfNeeded:prng >> 33)
        })
        let payloads = [Data("First".utf8),Data("Another".utf8),Data("Path".utf8),large,Data()]
        for (i,note) in records.enumerated() {
            try payloads[i].write(to:input.appendingPathComponent(names[note.0]!))
        }
        let zip = root.appendingPathComponent("Export.zip")
        try CollectionArchive.compress(input,to:zip)
        let unzip = Process()
        unzip.executableURL = URL(fileURLWithPath:"/usr/bin/ditto")
        unzip.arguments = ["-x","-k",zip.path,output.path]
        try unzip.run();unzip.waitUntilExit()
        try assert(unzip.terminationStatus == 0,"Independent ZIP integrity and extraction")
        for (i,note) in records.enumerated() {
            let file = output.appendingPathComponent(names[note.0]!)
            try assert(try Data(contentsOf:file) == payloads[i],"Extracted bytes do not match")
        }
        try manager.createSymbolicLink(at:input.appendingPathComponent("outside"),withDestinationURL:zip)
        let rejected = root.appendingPathComponent("bad.zip")
        do { try CollectionArchive.compress(input,to:rejected); throw Failed(message:"Symbolic link accepted") }
        catch is Failed { throw Failed(message:"Symbolic link accepted") } catch {}
        try assert(!manager.fileExists(atPath:rejected.path),"Failed archive was exposed")
        print("PASS: independent ZIP extraction, chunked DEFLATE, empty file, Unicode names, safe collisions and failed-export cleanup")
    }
}
