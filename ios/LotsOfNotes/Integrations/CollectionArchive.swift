import Foundation
import zlib

enum CollectionArchive {
    static func safeStem(_ title: String) -> String {
        let forbidden = CharacterSet(charactersIn: "/\\:*?\"<>|").union(.controlCharacters)
        let cleaned = title.components(separatedBy: forbidden).filter { !$0.isEmpty }.joined(separator: " ")
            .trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: ".")))
        var stem = "", byteCount = 0
        for letter in cleaned {
            let count = String(letter).utf8.count
            guard byteCount + count <= 140 else { break }
            stem.append(letter); byteCount += count
        }
        return stem.isEmpty ? "Untitled" : stem.precomposedStringWithCanonicalMapping
    }

    static func fileNames(_ names: [(id: String, title: String)], extension ext: String) -> [String: String] {
        var result = [String:String](), used = Set<String>()
        for note in names where result[note.id] == nil {
            let stem = safeStem(note.title)
            var next = 1, name = stem + "." + ext
            while !used.insert(name.folding(options:[.caseInsensitive,.diacriticInsensitive],
                                            locale:Locale(identifier:"en_US_POSIX"))).inserted {
                next += 1
                name = stem + " (" + String(next) + ")." + ext
            }
            result[note.id] = name
        }
        return result
    }

    private enum ArchiveError: LocalizedError {
        case tooLarge, invalidEntry, compression
        var errorDescription: String? {
            switch self {
            case .tooLarge: return "Choose fewer notes. A ZIP export can hold up to 4 GB and 65,535 files."
            case .invalidEntry: return "An exported note could not be written."
            case .compression: return "The notes could not be compressed."
            }
        }
    }

    private static func size32(_ count: UInt64) throws -> UInt32 {
        guard count < UInt64(UInt32.max) else { throw ArchiveError.tooLarge }
        return UInt32(count)
    }

    /// Write a regular ZIP with streamed raw DEFLATE entries and UTF-8 names. No file presenter
    /// or share extension needs access to the plaintext staging folder.
    static func compress(_ folder: URL, to destination: URL) throws {
        let manager = FileManager.default
        var files = [(url:URL, path:String)]()
        func visit(_ parent:URL, _ prefix:String) throws {
            try Task.checkCancellation()
            guard prefix.utf8.count <= 4096 else { throw ArchiveError.tooLarge }
            for child in try manager.contentsOfDirectory(at:parent,includingPropertiesForKeys:[.isDirectoryKey,.isSymbolicLinkKey,.isRegularFileKey]) {
                let attrs = try child.resourceValues(forKeys:[.isDirectoryKey,.isSymbolicLinkKey,.isRegularFileKey])
                let name = child.lastPathComponent.precomposedStringWithCanonicalMapping
                guard attrs.isSymbolicLink != true, name != ".", name != "..", !name.contains("\\") else { throw ArchiveError.invalidEntry }
                if attrs.isDirectory == true { try visit(child,prefix + name + "/") }
                else if attrs.isRegularFile == true { files.append((child,prefix + name)) }
                else { throw ArchiveError.invalidEntry }
            }
        }
        try visit(folder,"")
        files.sort { $0.path < $1.path }
        guard files.count <= Int(UInt16.max) else { throw ArchiveError.tooLarge }
        guard !manager.fileExists(atPath:destination.path), manager.createFile(atPath:destination.path,
            contents:nil, attributes:[.posixPermissions:0o600]) else { throw ArchiveError.invalidEntry }
        var finished = false
        defer { if !finished { try? manager.removeItem(at:destination) } }
        let archive = try FileHandle(forWritingTo:destination)
        defer { try? archive.close() }
        var directory = Data()
        for (file,relativePath) in files {
            try Task.checkCancellation()
            let values = try file.resourceValues(forKeys:[.isRegularFileKey,.isSymbolicLinkKey])
            let name = Data(relativePath.utf8)
            guard values.isRegularFile == true, values.isSymbolicLink != true,
                  !name.isEmpty, name.count <= Int(UInt16.max) else { throw ArchiveError.invalidEntry }
            let offset = try size32(archive.offset())
            let flag: UInt16 = 0x0808 // UTF-8 and trailing data descriptor.
            let method: UInt16 = 8
            var local = Data()
            local.u32(0x04034b50); local.u16(20); local.u16(flag); local.u16(method)
            local.u16(0); local.u16(0x21) // ZIP's earliest legal date, January 1, 1980.
            local.u32(0); local.u32(0); local.u32(0); local.u16(UInt16(name.count)); local.u16(0)
            local.append(name)
            try archive.write(contentsOf:local)
            let start = try archive.offset()
            let input = try FileHandle(forReadingFrom:file)
            let counts: (crc: UInt32, raw: UInt32)
            do { counts = try deflateFile(input, into:archive); try input.close() }
            catch { try? input.close(); throw error }
            let compressed = try size32(archive.offset() - start)
            var descriptor = Data()
            descriptor.u32(0x08074b50); descriptor.u32(counts.crc); descriptor.u32(compressed); descriptor.u32(counts.raw)
            try archive.write(contentsOf:descriptor)
            directory.u32(0x02014b50); directory.u16(20); directory.u16(20); directory.u16(flag)
            directory.u16(method); directory.u16(0); directory.u16(0x21); directory.u32(counts.crc)
            directory.u32(compressed); directory.u32(counts.raw); directory.u16(UInt16(name.count))
            directory.u16(0); directory.u16(0); directory.u16(0); directory.u16(0); directory.u32(0)
            directory.u32(offset); directory.append(name)
        }
        let start = try size32(archive.offset()), length = try size32(UInt64(directory.count))
        _ = try size32(UInt64(start) + UInt64(length) + 22)
        directory.u32(0x06054b50); directory.u16(0); directory.u16(0)
        directory.u16(UInt16(files.count)); directory.u16(UInt16(files.count)); directory.u32(length)
        directory.u32(start); directory.u16(0)
        try archive.write(contentsOf:directory)
        try archive.close()
        finished = true
    }

    private static func deflateFile(_ source: FileHandle, into archive: FileHandle) throws -> (UInt32, UInt32) {
        var stream = z_stream()
        guard deflateInit2_(&stream, Z_DEFAULT_COMPRESSION, Z_DEFLATED, -MAX_WBITS, 8,
                            Z_DEFAULT_STRATEGY, zlibVersion(), Int32(MemoryLayout<z_stream>.size)) == Z_OK else {
            throw ArchiveError.compression
        }
        defer { deflateEnd(&stream) }
        var output = [UInt8](repeating:0, count:65536), checksum = crc32(0,nil,0), size: UInt64 = 0
        while true {
            try Task.checkCancellation()
            let chunk = try source.read(upToCount:65536) ?? Data()
            size += UInt64(chunk.count)
            _ = try size32(size)
            let finished: Bool = try chunk.withUnsafeBytes { buffer in
                let bytes = buffer.bindMemory(to:UInt8.self)
                if !bytes.isEmpty { checksum = crc32(checksum, bytes.baseAddress, UInt32(bytes.count)) }
                stream.next_in = UnsafeMutablePointer(mutating:bytes.baseAddress)
                stream.avail_in = UInt32(bytes.count)
                defer { stream.next_in = nil }
                repeat {
                    let status = try output.withUnsafeMutableBufferPointer { target in
                        stream.avail_out = UInt32(target.count)
                        stream.next_out = target.baseAddress
                        defer { stream.next_out = nil }
                        let status = deflate(&stream, chunk.isEmpty ? Z_FINISH : Z_NO_FLUSH)
                        guard status == Z_OK || status == Z_STREAM_END else { throw ArchiveError.compression }
                        let produced = target.count - Int(stream.avail_out)
                        if produced > 0 { try archive.write(contentsOf:Data(bytes:target.baseAddress!, count:produced)) }
                        return status
                    }
                    if status == Z_STREAM_END { return true }
                } while stream.avail_in > 0 || chunk.isEmpty
                return false
            }
            if finished { return (UInt32(checksum), UInt32(size)) }
        }
    }
}

private extension Data {
    mutating func u16(_ value: UInt16) { var x = value.littleEndian; Swift.withUnsafeBytes(of:&x) { append(contentsOf:$0) } }
    mutating func u32(_ value: UInt32) { var x = value.littleEndian; Swift.withUnsafeBytes(of:&x) { append(contentsOf:$0) } }
}
