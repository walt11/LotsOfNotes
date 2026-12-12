import Foundation
import UniformTypeIdentifiers

enum CaptureProblem: LocalizedError {
    case unavailableGroup, invalidCapture, noItems, unsupported(String)
    var errorDescription: String? {
        switch self {
        case .unavailableGroup: return "The shared inbox is unavailable. Check the app’s App Group entitlement."
        case .invalidCapture: return "A shared capture could not be read. Its files have been kept in the inbox."
        case .noItems: return "Choose text, a web link, an image, or a file to capture."
        case .unsupported(let detail): return detail
        }
    }
}

/// Captures stay encrypted while the device is locked. Mac checks also compile
/// this file, and some Mac volumes refuse to set an iOS protection class.
private enum CaptureProtection {
    #if os(iOS)
    static let attributes: [FileAttributeKey: Any] = [.protectionKey: FileProtectionType.complete]
    static let writing: Data.WritingOptions = [.atomic, .completeFileProtection]
    #else
    static let attributes: [FileAttributeKey: Any] = [:]
    static let writing: Data.WritingOptions = .atomic
    #endif
}

extension UUID {
    fileprivate var joplinID: String { uuidString.replacingOccurrences(of: "-", with: "").lowercased() }
}

struct CaptureAttachment: Sendable, Identifiable {
    let id: String
    let url: URL
    let name: String
    let mime: String

    private static var staging: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("LotsCaptureStaging", isDirectory: true)
    }
    static func safeName(_ proposed: String) -> String {
        let last = (proposed.replacingOccurrences(of: "\\", with: "/") as NSString).lastPathComponent
        let clean = last.components(separatedBy: .controlCharacters).joined().trimmingCharacters(in: .whitespacesAndNewlines)
        return clean.isEmpty || clean == "." || clean == ".." ? "Attachment" : String(clean.prefix(150))
    }
    private static func stage(name: String, type: UTType?, write: (URL) throws -> Void) throws -> Self {
        let uuid = UUID()
        var name = safeName(name)
        if (name as NSString).pathExtension.isEmpty, let ext = type?.preferredFilenameExtension { name += "." + ext }
        let folder = staging.appendingPathComponent(uuid.uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
            attributes: CaptureProtection.attributes)
        let file = folder.appendingPathComponent(name)
        do {
            try write(file)
            try FileManager.default.setAttributes(CaptureProtection.attributes, ofItemAtPath:file.path)
            return Self(id: uuid.joplinID, url: file, name: name,
                        mime: type?.preferredMIMEType ?? UTType(filenameExtension: file.pathExtension)?.preferredMIMEType ?? "application/octet-stream")
        } catch {
            try? FileManager.default.removeItem(at: folder)
            throw error
        }
    }
    static func copying(_ source: URL, name: String? = nil, type: UTType? = nil) throws -> Self {
        let access = source.startAccessingSecurityScopedResource()
        defer { if access { source.stopAccessingSecurityScopedResource() } }
        guard source.isFileURL, try source.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
            throw CaptureProblem.unsupported("Choose a regular file.")
        }
        return try stage(name: name ?? source.lastPathComponent, type: type) { try FileManager.default.copyItem(at: source, to: $0) }
    }
    static func writing(name: String, type: UTType, using write: (URL) throws -> Void) throws -> Self {
        try stage(name: name, type: type, write: write)
    }
    func discardStaging() {
        let folder = url.deletingLastPathComponent().standardizedFileURL
        guard folder.deletingLastPathComponent().standardizedFileURL.path == Self.staging.standardizedFileURL.path,
              UUID(uuidString: folder.lastPathComponent)?.joplinID == id else { return }
        try? FileManager.default.removeItem(at: folder)
    }
}

struct ClippedArticle: Codable, Sendable {
    struct Block: Codable, Sendable {
        enum Kind: String, Codable, Sendable { case p, h1, h2, h3, h4, li, quote, code }
        let kind: Kind
        let text: String
    }
    let blocks: [Block]
    let truncated: Bool
    var plainText: String { blocks.map(\.text).joined(separator:"\n\n") }
}

struct InboxCapture: Identifiable, Sendable {
    let id: UUID
    var noteID: String { id.joplinID }
    let createdAt: Date
    let title: String
    let text: String
    let links: [URL]
    let files: [CaptureAttachment]
    let article: ClippedArticle?
}

enum SharedCaptureInbox {
    static let groupID = "group.net.lotsofnotes.shared"
    // The extension never needs private notebook names or IDs. The host
    // checks the actual destination and permissions when draining the queue.
    private static let destinationKey = "capture.usesPrivateDestination"
    static var hasCustomDestination: Bool {
        get { UserDefaults(suiteName:groupID)?.bool(forKey:destinationKey) == true }
        set { UserDefaults(suiteName:groupID)?.set(newValue,forKey:destinationKey) }
    }
    static func destinationLabel(custom: Bool) -> String {
        custom ? "Private notebook chosen in Capture settings" : "Personal › Inbox · Private"
    }
    private struct StoredFile: Codable { let id, name, mime: String }
    private struct Manifest: Codable {
        let version: Int
        let id: UUID
        let createdAt: Date
        let title, text: String
        let links: [URL]
        let files: [StoredFile]
        let article: ClippedArticle?
    }

    private static func inbox() throws -> URL {
        guard let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: groupID) else {
            throw CaptureProblem.unavailableGroup
        }
        let folder = group.appendingPathComponent("CaptureInbox", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
            attributes: CaptureProtection.attributes)
        return folder
    }
    static func enqueue(title: String, text: String, links: [URL], files: [CaptureAttachment], article: ClippedArticle? = nil,
                        in directory: URL? = nil) throws {
        let links = links.filter { ["https","http"].contains($0.scheme?.lowercased() ?? "") && $0.host != nil }
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !links.isEmpty || !files.isEmpty else {
            throw CaptureProblem.noItems
        }
        let root = try directory ?? inbox(), id = UUID(), manager = FileManager.default
        let staged = root.appendingPathComponent(".preparing-" + id.uuidString, isDirectory: true)
        try manager.createDirectory(at: staged, withIntermediateDirectories: false,
            attributes: CaptureProtection.attributes)
        defer { try? manager.removeItem(at: staged) }
        for file in files {
            guard validID(file.id) else { throw CaptureProblem.invalidCapture }
            let target = staged.appendingPathComponent(file.id)
            try manager.copyItem(at: file.url, to: target)
            try manager.setAttributes(CaptureProtection.attributes, ofItemAtPath: target.path)
        }
        let manifest = Manifest(version: 1, id: id, createdAt: Date(), title: title, text: text, links: links,
                                files: files.map { StoredFile(id: $0.id, name: $0.name, mime: $0.mime) }, article: article)
        try JSONEncoder().encode(manifest).write(to: staged.appendingPathComponent("capture.json"),
                                                 options: CaptureProtection.writing)
        try manager.moveItem(at: staged, to: root.appendingPathComponent(id.uuidString, isDirectory: true))
    }
    static func pending(in directory: URL? = nil) throws -> [InboxCapture] {
        let root = try directory ?? inbox(), manager = FileManager.default
        var captures: [InboxCapture] = [], firstError: Error?
        for folder in try manager.contentsOfDirectory(at: root, includingPropertiesForKeys: nil, options: [.skipsHiddenFiles]) {
            guard let id = UUID(uuidString: folder.lastPathComponent) else { continue }
            do {
                let data = try Data(contentsOf: folder.appendingPathComponent("capture.json"))
                let saved = try JSONDecoder().decode(Manifest.self, from: data)
                guard saved.id == id, saved.version == 1 else { throw CaptureProblem.invalidCapture }
                let files = try saved.files.map { file -> CaptureAttachment in
                    guard validID(file.id) else { throw CaptureProblem.invalidCapture }
                    let url = folder.appendingPathComponent(file.id)
                    guard try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else { throw CaptureProblem.invalidCapture }
                    return CaptureAttachment(id: file.id, url: url, name: CaptureAttachment.safeName(file.name), mime: file.mime)
                }
                captures.append(InboxCapture(id: id, createdAt: saved.createdAt, title: saved.title,
                                             text: saved.text, links: saved.links, files: files, article:saved.article))
            } catch { firstError = firstError ?? error }
        }
        if captures.isEmpty, let firstError { throw firstError }
        return captures.sorted { $0.createdAt < $1.createdAt }
    }
    static func acknowledge(_ id: UUID, in directory: URL? = nil) throws {
        let root = try directory ?? inbox()
        let url = root.appendingPathComponent(id.uuidString, isDirectory: true)
        do { try FileManager.default.removeItem(at: url) }
        catch let error as CocoaError where error.code == .fileNoSuchFile { }
    }
    private static func validID(_ id: String) -> Bool {
        id.utf8.count == 32 && id.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }
}
