import Foundation

struct WidgetNote: Codable, Equatable, Identifiable {
    var id: String
    var title: String
    var excerpt: String
    var url: URL { LibraryAppLink(.note, id: id)?.url ?? CaptureRoute.allNotes.url }
}

struct WidgetNotes: Codable, Equatable {
    var list: [WidgetNote]
    var selected: WidgetNote?
    // Optional for snapshots saved before we distinguished hidden and empty.
    private(set) var hidden: Bool? = nil
    static let empty = WidgetNotes(list: [], selected: nil)
    static let locked = WidgetNotes(list: [], selected: nil, hidden: true)
    var recentURL: URL { list.isEmpty ? CaptureRoute.widgetSetup.url : CaptureRoute.allNotes.url }
    var selectedURL: URL { selected?.url ?? CaptureRoute.widgetSetup.url }

    private static var location: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.net.lotsofnotes.shared")?
            .appendingPathComponent("home-screen-notes.json")
    }

    static func read() -> Self {
        guard let file = location, FileManager.default.fileExists(atPath:file.path) else { return .empty }
        guard let data = try? Data(contentsOf: file),
              let snapshot = try? JSONDecoder().decode(Self.self, from: data), snapshot.hidden != true else { return .locked }
        return snapshot
    }

    @discardableResult
    func writeIfChanged() throws -> Bool {
        guard let file = Self.location else { return false }
        if self == .empty {
            guard FileManager.default.fileExists(atPath: file.path) else { return false }
            try FileManager.default.removeItem(at: file)
        } else {
            guard self != Self.read() else { return false }
            let data = try JSONEncoder().encode(self)
            try data.write(to: file, options: [.atomic, .completeFileProtection])
        }
        return true
    }
}
