import CommonCrypto
import CryptoKit
import Foundation
import Security

/// Personal Joplin sync-v3 keyring. The master keys never leave this value or get written to disk.
struct JoplinE2EE: Sendable {
    enum Failure: Error, LocalizedError {
        case configuration, keyMethod(String), locked, keyMissing, format, authentication, oversized, destination

        var errorDescription: String? {
            switch self {
            case .configuration: return "The server’s Joplin encryption configuration is incomplete or has changed."
            case .keyMethod(let id): return "Joplin key \(id.prefix(8)) uses an unsupported encryption method. Upgrade it in Joplin or retire it there after its notes have been re-encrypted."
            case .locked: return "The passphrase could not unlock all enabled personal Joplin keys."
            case .keyMissing: return "This item requires a Joplin master key this device has not unlocked."
            case .format: return "This item uses an unsupported or damaged Joplin encryption format."
            case .authentication: return "The encrypted item failed authentication."
            case .oversized: return "The encrypted item exceeds the supported size."
            case .destination: return "The encrypted file operation requires a new destination."
            }
        }
    }

    private static let stringMethod = "0a"
    private static let fileMethod = "09"
    private static let chunkBytes = 131_072
    private static let maxRecord = 196_608
    private static let maxStringBytes = 64 * 1024 * 1024
    private static let prefix = "JED01000022"
    private let keys: [String: Data]
    let activeMasterKeyID: String
    let unavailableIDs: Set<String>
    private let fingerprint: Data

    private struct Configuration {
        let active: String
        let wrapped: [(String, Data)]
        let unavailable: Set<String>
        let fingerprint: Data

        init(_ info: [String: Any]) throws {
            guard let version = info["version"] as? NSNumber, CFGetTypeID(version) != CFBooleanGetTypeID(), version == 3,
                  let flag = (info["e2ee"] as? [String: Any])?["value"] as? NSNumber,
                  CFGetTypeID(flag) == CFBooleanGetTypeID(), flag.boolValue,
                  let active = (info["activeMasterKeyId"] as? [String: Any])?["value"] as? String,
                  JoplinE2EE.validID(active), let rows = info["masterKeys"] as? [[String: Any]],
                  !rows.isEmpty, rows.count <= 64 else { throw Failure.configuration }

            var entries = [(String, Data)]()
            var ids = Set<String>()
            var unavailable = Set<String>()
            for row in rows {
                guard let id = row["id"] as? String, JoplinE2EE.validID(id), ids.insert(id).inserted else {
                    throw Failure.configuration
                }
                // Joplin treats missing "enabled" as true. Never let a disabled
                // key, a share key or an unknown method become the write key.
                let enabled: Bool
                if let value = row["enabled"] {
                    guard let flag = value as? NSNumber, flag == 0 || flag == 1 else { throw Failure.configuration }
                    enabled = flag.boolValue
                } else { enabled = true }
                if let share = row["share_id"], !(share is String || share is NSNull) {
                    throw Failure.configuration
                }
                if !enabled || !(row["share_id"] as? String ?? "").isEmpty {
                    guard id != active else { throw Failure.configuration }
                    unavailable.insert(id)
                    continue
                }
                guard let method = row["encryption_method"] as? NSNumber, CFGetTypeID(method) != CFBooleanGetTypeID(),
                      method == 8 else { throw Failure.keyMethod(id) }
                guard let content = row["content"] as? String, !content.isEmpty, content.utf8.count < 8192 else {
                    throw Failure.configuration
                }
                entries.append((id, Data(content.utf8)))
            }
            guard ids.contains(active) else { throw Failure.configuration }
            // Joplin also records in this file when it first uses a key, and adds
            // sharing keys. That changes no key held here. Compare only what
            // decides which keys are used, or each such note would lock sync.
            let security: [Any] = [active, unavailable.sorted(), entries.sorted { $0.0 < $1.0 }.map {
                [$0.0, String(decoding: $0.1, as: UTF8.self)] }]
            let encoded = try JSONSerialization.data(withJSONObject: security)
            self.active = active
            wrapped = entries
            self.unavailable = unavailable
            fingerprint = Data(SHA256.hash(data: encoded))
        }
    }

    static func unlock(info: [String: Any], password: String) throws -> JoplinE2EE {
        let config = try Configuration(info)
        guard !password.isEmpty else { throw Failure.locked }
        let passphrase = Data(password.utf8)
        var keys = [String: Data]()
        for (id, record) in config.wrapped {
            let key: Data
            do {
                key = try decrypt(record, password: passphrase, rounds: 220_000, maxClearBytes: 256)
            } catch Failure.authentication { throw Failure.locked }
            guard key.count == 256 else { throw Failure.configuration }
            // Joplin's PBKDF2 password for item and blob records is the lowercase hexadecimal text of the key.
            let alphabet = Array("0123456789abcdef".utf8)
            var hex = Data(capacity: key.count * 2)
            for byte in key { hex.append(alphabet[Int(byte >> 4)]); hex.append(alphabet[Int(byte & 15)]) }
            keys[id] = hex
        }
        return JoplinE2EE(keys: keys, activeMasterKeyID: config.active,
                          unavailableIDs: config.unavailable, fingerprint: config.fingerprint)
    }

    // Identify only known inaccessible envelopes. Unknown, truncated or damaged
    // ciphertext still goes through the normal strict validation path.
    func needsUnavailableKey(_ wire: String) -> Bool {
        let header = wire.prefix(45)
        return header.count == 45 && header.hasPrefix(Self.prefix)
            && unavailableIDs.contains(String(header.suffix(32)))
    }

    func matches(info: [String: Any]) -> Bool {
        (try? Configuration(info).fingerprint) == fingerprint
    }

    private static func validID(_ value: String) -> Bool {
        value.utf8.count == 32 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    private func header(_ method: String) -> Data {
        Data((Self.prefix + method + activeMasterKeyID).utf8)
    }

    private func key(for header: Data, method: String) throws -> Data {
        guard header.count == 45, let text = String(data: header, encoding: .ascii),
              text.hasPrefix(Self.prefix + method), Self.validID(String(text.suffix(32))) else {
            throw Failure.format
        }
        guard let password = keys[String(text.suffix(32))] else { throw Failure.keyMissing }
        return password
    }

    /// Each operation has a fresh extended nonce. Joplin hashes its 21 random bytes, 7-byte
    /// little-endian timestamp, and 8-byte big-endian chunk counter into a 256-bit salt.
    private struct SaltSequence {
        let prefix: Data
        var counter = UInt64(0)
        init() throws {
            var seed = [UInt8](repeating: 0, count: 21)
            guard SecRandomCopyBytes(kSecRandomDefault, seed.count, &seed) == errSecSuccess else {
                throw Failure.authentication
            }
            var prefix = Data(seed)
            var timestamp = UInt64(Date().timeIntervalSince1970 * 1000).littleEndian
            withUnsafeBytes(of: &timestamp) { prefix.append(contentsOf: $0.prefix(7)) }
            self.prefix = prefix
        }
        mutating func next() -> Data {
            var nonce = prefix
            var index = counter.bigEndian
            withUnsafeBytes(of: &index) { nonce.append(contentsOf: $0) }
            counter += 1
            return Data(SHA256.hash(data: nonce))
        }
    }

    private static func derive(password: Data, salt: Data, rounds: UInt32) throws -> SymmetricKey {
        var result = [UInt8](repeating: 0, count: 32)
        let status = password.withUnsafeBytes { pass in
            salt.withUnsafeBytes { saltBytes in
                CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2),
                    pass.bindMemory(to: CChar.self).baseAddress, pass.count,
                    saltBytes.bindMemory(to: UInt8.self).baseAddress, saltBytes.count,
                    CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA512), rounds, &result, 32)
            }
        }
        guard status == kCCSuccess else { throw Failure.authentication }
        return SymmetricKey(data: result)
    }

    private struct Record: Codable {
        let salt: Data
        let iv: Data
        let ct: Data
    }

    private static func decrypt(_ record: Data, password: Data, rounds: UInt32, maxClearBytes: Int) throws -> Data {
        guard let fields = try? JSONDecoder().decode(Record.self, from: record),
              fields.salt.count == 32, fields.iv.count == 12, fields.ct.count > 16,
              fields.ct.count <= maxClearBytes + 16 else { throw Failure.format }
        let secret = try derive(password: password, salt: fields.salt, rounds: rounds)
        do {
            let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: fields.iv),
                                            ciphertext: fields.ct.dropLast(16), tag: fields.ct.suffix(16))
            return try AES.GCM.open(box, using: secret)
        } catch { throw Failure.authentication }
    }

    private static func frame(_ data: Data, password: Data, salt: Data) throws -> Data {
        let key = try derive(password: password, salt: salt, rounds: 3)
        let box = try AES.GCM.seal(data, using: key)
        let fields = Record(salt: salt, iv: Data(box.nonce), ct: box.ciphertext + box.tag)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.withoutEscapingSlashes]
        let json = try encoder.encode(fields)
        let hex = String(json.count, radix: 16)
        var record = Data((String(repeating: "0", count: 6 - hex.count) + hex).utf8)
        record.append(json)
        return record
    }

    private static func length(_ field: Data) throws -> Int {
        guard field.count == 6, field.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }),
              let size = Int(String(decoding: field, as: UTF8.self), radix: 16),
              size > 0, size <= maxRecord else { throw Failure.format }
        return size
    }

    func encryptString(_ text: String) throws -> String {
        guard text.utf16.count <= Self.maxStringBytes / 2 else { throw Failure.oversized }
        guard let password = keys[activeMasterKeyID] else { throw Failure.keyMissing }
        var result = header(Self.stringMethod), salts = try SaltSequence()
        // Joplin splits JavaScript UTF-16 units, even between a surrogate pair.
        var bytes = Data(capacity: Self.chunkBytes)
        for unit in text.utf16 {
            bytes.append(UInt8(truncatingIfNeeded: unit)); bytes.append(UInt8(truncatingIfNeeded: unit >> 8))
            if bytes.count == Self.chunkBytes {
                result.append(try Self.frame(bytes, password: password, salt: salts.next()))
                bytes.removeAll(keepingCapacity: true)
            }
        }
        if !bytes.isEmpty { result.append(try Self.frame(bytes, password: password, salt: salts.next())) }
        return String(decoding: result, as: UTF8.self)
    }

    func decryptString(_ wire: String) throws -> String {
        guard wire.utf8.count <= Self.maxStringBytes * 2 else { throw Failure.oversized }
        let encoded = Data(wire.utf8)
        let password = try key(for: Data(encoded.prefix(45)), method: Self.stringMethod)
        var offset = 45, units = [UInt16]()
        while offset < encoded.count {
            guard encoded.count - offset >= 6 else { throw Failure.format }
            let count = try Self.length(encoded[offset..<offset + 6])
            offset += 6
            guard count <= encoded.count - offset else { throw Failure.format }
            let clear = try Self.decrypt(encoded[offset..<offset + count], password: password,
                                         rounds: 3, maxClearBytes: Self.chunkBytes)
            guard clear.count.isMultiple(of: 2) else { throw Failure.format }
            guard units.count + clear.count / 2 <= Self.maxStringBytes / 2 else { throw Failure.oversized }
            var i = clear.startIndex
            while i < clear.endIndex {
                units.append(UInt16(clear[i]) | UInt16(clear[i + 1]) << 8)
                i += 2
            }
            offset += count
        }
        let string = String(decoding: units, as: UTF16.self)
        guard string.utf16.elementsEqual(units) else { throw Failure.format }
        return string
    }

    private static func read(_ file: FileHandle, count: Int) throws -> Data {
        var bytes = Data()
        while bytes.count < count {
            guard let next = try file.read(upToCount: count - bytes.count), !next.isEmpty else { break }
            bytes.append(next)
        }
        return bytes
    }

    private func transformFile(from input: URL, to output: URL,
                               write: (FileHandle, FileHandle) throws -> Void) throws {
        let manager = FileManager.default
        guard input.isFileURL, output.isFileURL, !manager.fileExists(atPath: output.path) else {
            throw Failure.destination
        }
        let temp = output.deletingLastPathComponent().appendingPathComponent(".e2ee-" + UUID().uuidString)
        var attributes: [FileAttributeKey: Any] = [.posixPermissions: 0o600]
        #if os(iOS)
        attributes[.protectionKey] = FileProtectionType.complete
        #endif
        guard manager.createFile(atPath: temp.path, contents: nil, attributes: attributes) else {
            throw Failure.destination
        }
        defer { try? manager.removeItem(at: temp) }
        let source = try FileHandle(forReadingFrom: input)
        defer { try? source.close() }
        let target = try FileHandle(forWritingTo: temp)
        do {
            try write(source, target)
            try target.close()
        } catch {
            try? target.close()
            throw error
        }
        try manager.moveItem(at: temp, to: output)
    }

    func encryptFile(from input: URL, to output: URL) throws {
        guard let password = keys[activeMasterKeyID] else { throw Failure.keyMissing }
        try transformFile(from: input, to: output) { source, target in
            try target.write(contentsOf: header(Self.fileMethod))
            var salts = try SaltSequence()
            while true {
                try Task.checkCancellation()
                let clear = try Self.read(source, count: Self.chunkBytes)
                if clear.isEmpty { break }
                try target.write(contentsOf: Self.frame(clear, password: password, salt: salts.next()))
            }
        }
    }

    func decryptFile(from input: URL, to output: URL) throws {
        try transformFile(from: input, to: output) { source, target in
            let password = try key(for: Self.read(source, count: 45), method: Self.fileMethod)
            while true {
                try Task.checkCancellation()
                let field = try Self.read(source, count: 6)
                if field.isEmpty { break }
                let size = try Self.length(field)
                let data = try Self.read(source, count: size)
                guard data.count == size else { throw Failure.format }
                let clear = try Self.decrypt(data, password: password, rounds: 3, maxClearBytes: Self.chunkBytes)
                try target.write(contentsOf: clear)
            }
        }
    }
}
