// Run via E2EEInterop.cjs with ephemeral ciphertext from the official desktop client.
import Foundation

@main private struct E2EEChecks {
    enum Check: Error { case failed(String) }

    static func expect(_ condition: Bool, _ description: String) throws {
        if !condition { throw Check.failed(description) }
    }

    static func rejects<T>(_ message: String, _ f: () throws -> T) throws {
        do { _ = try f() }
        catch is JoplinE2EE.Failure { return }
        throw Check.failed(message)
    }

    static func damagedLastTag(_ wire: Data) throws -> Data {
        var offset = 45
        var start = 0
        while offset < wire.count {
            start = offset
            let length = Int(String(decoding: wire[offset..<offset+6], as: UTF8.self), radix: 16)!
            offset += 6 + length
        }
        try expect(offset == wire.count, "Bad fixture framing")
        var record = try JSONSerialization.jsonObject(with: wire.suffix(from: start + 6)) as! [String: String]
        var cipher = Data(base64Encoded: record["ct"]!)!
        cipher[cipher.count - 1] ^= 1
        record["ct"] = cipher.base64EncodedString()
        let json = try JSONSerialization.data(withJSONObject: record, options: [.withoutEscapingSlashes])
        let size = String(json.count, radix: 16)
        return wire.prefix(start) + Data((String(repeating:"0", count:6-size.count) + size).utf8) + json
    }

    static func main() throws {
        let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        func path(_ name: String) -> URL { root.appendingPathComponent(name) }
        let info = try JSONSerialization.jsonObject(with: Data(contentsOf:path("info.json"))) as! [String: Any]
        let passphrase = "Fixture 🔑 e\u{0301}"
        let ring = try JoplinE2EE.unlock(info: info, password: passphrase)
        try expect(ring.matches(info: info), "Unlocked key configuration")
        try rejects("Incorrect passphrase unlocked data") { try JoplinE2EE.unlock(info: info, password: "different") }
        try rejects("Passphrase normalization must match upstream UTF-8") { try JoplinE2EE.unlock(info: info, password: passphrase.precomposedStringWithCanonicalMapping) }

        var revised = info
        var rows = info["masterKeys"] as! [[String: Any]]
        try expect(rows.count == 2, "Expected two native keys")
        revised["masterKeys"] = Array(rows.reversed())
        try expect(ring.matches(info: revised), "Reordering a keyring must be harmless")
        // Joplin writes these after it first encrypts with a key or adds a sharing key.
        var used = rows
        used[0]["hasBeenUsed"] = true
        used[0]["updated_time"] = 1_800_000_000_000
        revised["masterKeys"] = used
        revised["activeMasterKeyId"] = ["value": (info["activeMasterKeyId"] as! [String: Any])["value"]!, "updatedTime": 2]
        revised["noteLockKey"] = NSNull()
        revised["ppk"] = ["value": ["id": "fixture"], "updatedTime": 3]
        try expect(ring.matches(info: revised), "Bookkeeping by another Joplin app locked encrypted sync")
        revised = info
        revised["activeMasterKeyId"] = ["value": rows[1]["id"]!]
        try expect(!ring.matches(info: revised), "Rotation must invalidate a cached keyring")
        revised = info
        rows[1]["encryption_method"] = 2
        revised["masterKeys"] = rows
        try expect(!ring.matches(info: revised), "Old wrapping algorithm accepted")
        try rejects("Legacy master key should fail explicitly") { try JoplinE2EE.unlock(info: revised, password: passphrase) }
        revised = info
        revised["e2ee"] = ["value":false]
        try expect(!ring.matches(info: revised), "Disabled encryption reused a keyring")
        revised["e2ee"] = ["value":1]
        try rejects("Numeric configuration flag accepted") { try JoplinE2EE.unlock(info: revised, password: passphrase) }
        revised = info
        rows = info["masterKeys"] as! [[String: Any]]
        rows[0]["content"] = rows[1]["content"]
        revised["masterKeys"] = rows
        try expect(!ring.matches(info: revised), "Replacing the active wrapped bytes must pause encrypted writes")
        revised["masterKeys"] = [rows[0],rows[0]]
        try rejects("Repeated master key IDs accepted") { try JoplinE2EE.unlock(info: revised, password: passphrase) }

        let stock = try Data(contentsOf:path("string.jed"))
        let text = try String(contentsOf:path("string.txt"), encoding:.utf8)
        let recovered = try ring.decryptString(String(decoding: stock, as: UTF8.self))
        try expect(recovered.utf16.elementsEqual(text.utf16), "Stock Unicode text differs")
        let wire = try ring.encryptString(text)
        try expect(wire.hasPrefix("JED010000220a" + ring.activeMasterKeyID), "New text did not use the active StringV1 key")
        try expect(wire != (try ring.encryptString(text)), "Repeated encryptions reused ciphertext")
        try Data(wire.utf8).write(to:path("swift-string.jed"))
        for edge in ["", "\u{FEFF}begins with BOM", "👩🏽‍🚀\u{0}e\u{0301}"] {
            try expect(try ring.decryptString(ring.encryptString(edge)).utf16.elementsEqual(edge.utf16), "Unicode edge case")
        }
        try rejects("Plaintext decoded as ciphertext") { try ring.decryptString("plain") }
        let alteredTag = try damagedLastTag(stock)
        try rejects("Modified GCM tag accepted") { try ring.decryptString(String(decoding: alteredTag, as: UTF8.self)) }
        let suffix = stock.dropFirst(45)
        try rejects("Unknown key decoded") { try ring.decryptString("JED010000220a" + String(repeating:"0",count:32) + String(decoding:suffix,as:UTF8.self)) }
        try rejects("Wrong algorithm decoded") { try ring.decryptString("JED0100002209" + String(ring.activeMasterKeyID) + String(decoding:suffix,as:UTF8.self)) }
        try rejects("Truncated frame decoded") { try ring.decryptString(String(decoding: stock.dropLast(), as: UTF8.self)) }

        let clear = try Data(contentsOf:path("resource.bin"))
        let stockFile = try Data(contentsOf:path("resource.jed"))
        let decoded = path("decoded-resource.bin")
        try ring.decryptFile(from:path("resource.jed"), to:decoded)
        try expect(try Data(contentsOf:decoded) == clear, "Stock FileV1 bytes differ")
        try rejects("Existing destination was overwritten") { try ring.encryptFile(from:path("resource.bin"), to:decoded) }
        try expect(try Data(contentsOf:decoded) == clear, "Existing file was changed")
        let output = path("swift-resource.jed")
        try ring.encryptFile(from:path("resource.bin"),to:output)
        let prefix = try Data(contentsOf:output).prefix(45)
        try expect(String(decoding:prefix, as:UTF8.self) == "JED0100002209" + ring.activeMasterKeyID, "Resource was not encrypted with FileV1")
        let badSource = path("corrupt-resource.jed"), badDestination = path("partial-resource.bin")
        try damagedLastTag(stockFile).write(to:badSource)
        try rejects("Last resource chunk was not authenticated") { try ring.decryptFile(from:badSource,to:badDestination) }
        try expect(!FileManager.default.fileExists(atPath:badDestination.path), "Partial cleartext resource remained visible")
        let files = try FileManager.default.contentsOfDirectory(atPath:root.path)
        try expect(!files.contains(where:{$0.hasPrefix(".e2ee-")}), "Failed decrypt left staged plaintext")
        let empty = path("empty.bin"), encryptedEmpty = path("empty.jed"), decodedEmpty = path("decoded-empty.bin")
        try Data().write(to:empty)
        try ring.encryptFile(from:empty,to:encryptedEmpty)
        try ring.decryptFile(from:encryptedEmpty,to:decodedEmpty)
        try expect(try Data(contentsOf:decodedEmpty).isEmpty, "Empty file serialization")
        print("PASS: native key unlock and rotation, stock note and file reads, Unicode chunk boundaries, fresh encryption, wrong passphrase, tampering and atomic resource handling")
    }
}
