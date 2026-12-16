import Foundation

struct WidgetNote: Codable, Equatable, Identifiable {
    var id: String
    var title: String
    var excerpt: String
    var formatted: AttributedString? = nil
    var edited: Date? = nil
    var completedLines: [Int]? = nil
    var taskLines: [Int]? = nil
    var revision: String? = nil

    // Only remove rows flagged by the editor parser. Literal checkbox symbols
    // in a quotation or code block must survive, along with inline formatting.
    func displayPreview(hideCompleted: Bool) -> AttributedString {
        guard hideCompleted, let completedLines, !completedLines.isEmpty else { return preview }
        let source = preview
        let excluded = Set(completedLines)
        var result = AttributedString()
        for (index, line) in source.characters.split(separator: "\n", omittingEmptySubsequences: false).enumerated() {
            guard !excluded.contains(index) else { continue }
            if !result.characters.isEmpty { result.append(AttributedString("\n")) }
            result.append(AttributedString(source[line.startIndex..<line.endIndex]))
        }
        return result
    }

    var preview: AttributedString { formatted ?? AttributedString(excerpt) }

    // Keep a title-only note identifiable. If the body repeats the title,
    // keep its original typography and spend no additional line on it.
    var showsTitle: Bool {
        let content = preview.characters
        guard !content.isEmpty else { return true }
        guard !title.isEmpty else { return false }
        let first = String(content.prefix { !$0.isNewline }).trimmingCharacters(in: .whitespaces)
        return first.caseInsensitiveCompare(title) != .orderedSame
    }

    var url: URL { LibraryAppLink(.note, id: id)?.url ?? CaptureRoute.allNotes.url }
}

struct WidgetNotes: Codable, Equatable {
    var list: [WidgetNote]
    var selected: WidgetNote?
    var additional: [WidgetNote]? = nil

    var choices: [WidgetNote] {
        guard hidden != true else { return [] }
        return [selected].compactMap { $0 } + (additional ?? [])
    }

    // Only unconfigured widgets follow the app default. Never substitute
    // another note if an explicitly chosen ID is no longer available.
    func resolved(for id: String?) -> Self {
        guard hidden != true else { return .locked }
        let note = id.map { key in choices.first { $0.id == key } } ?? selected
        return WidgetNotes(list: [], selected: note)
    }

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

    // nil means a read failed. Only an explicitly hidden snapshot is locked.
    // Don't preflight fileExists: protected files can appear to be missing.
    static func read() -> Self? {
        guard let file = location else { return nil }
        return read { try Data(contentsOf: file) }
    }

    static func read(using load: () throws -> Data) -> Self? {
        do {
            let snapshot = try JSONDecoder().decode(Self.self, from: load())
            return snapshot.hidden == true ? .locked : snapshot
        } catch CocoaError.fileReadNoSuchFile {
            return .empty
        } catch {
            return nil
        }
    }

    static func refreshInterval(for snapshot: Self?) -> TimeInterval {
        snapshot == nil ? 5 * 60 : 30 * 60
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

#if os(iOS)
import AppIntents

// LiveActivityIntent runs in the containing app, which owns the private
// library. The extension only supplies the displayed revision and row.
struct SetWidgetTask: LiveActivityIntent {
    static var title: LocalizedStringResource = "Update checklist item"
    static var isDiscoverable: Bool { false }
    static var authenticationPolicy: IntentAuthenticationPolicy { .requiresAuthentication }

    @Parameter(title: "Note ID") var noteID: String
    @Parameter(title: "Revision") var revision: String
    @Parameter(title: "Row") var line: Int
    @Parameter(title: "Complete") var checked: Bool

    init() {}
    init(noteID: String, revision: String, line: Int, checked: Bool) {
        self.noteID = noteID
        self.revision = revision
        self.line = line
        self.checked = checked
    }

    @MainActor func perform() async throws -> some IntentResult {
        try WidgetTaskHandler.run(self)
        return .result()
    }
}
#endif
