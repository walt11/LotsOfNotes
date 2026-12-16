import SwiftUI
import WidgetKit
import AppIntents

enum WidgetTextSize: String, AppEnum {
    case compact, standard, large, extraLarge

    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Text size"
    static var caseDisplayRepresentations: [Self: DisplayRepresentation] = [
        .compact: "Compact", .standard: "Standard", .large: "Large", .extraLarge: "Extra large"
    ]

    // Use semantic fonts so each choice still follows Dynamic Type.
    func font(default normal: Font) -> Font {
        switch self {
        case .compact: return .caption
        case .standard: return normal
        case .large: return .body
        case .extraLarge: return .title3
        }
    }
}

struct WidgetNoteChoice: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Widget note"
    static var defaultQuery = WidgetNoteQuery()
    static let useDefault = WidgetNoteChoice(id: "default", title: "App default")

    let id: String
    let title: String
    var detail: String? = nil
    var displayRepresentation: DisplayRepresentation {
        if let detail { return DisplayRepresentation(title: "\(title)", subtitle: "\(detail)") }
        return DisplayRepresentation(title: "\(title)")
    }
}

struct WidgetNoteQuery: EntityStringQuery {
    private func choices() -> [WidgetNoteChoice] {
        let notes = WidgetNotes.read()?.choices ?? []
        let groups = Dictionary(grouping: notes) { $0.title.lowercased() }
        return [.useDefault] + notes.map { note in
            let repeated = (groups[note.title.lowercased()]?.count ?? 0) > 1
            let detail = repeated ? note.edited?.formatted(date: .abbreviated, time: .shortened) : nil
            return WidgetNoteChoice(id: note.id, title: note.title, detail: detail)
        }
    }

    func suggestedEntities() async throws -> [WidgetNoteChoice] { choices() }

    func entities(matching string: String) async throws -> [WidgetNoteChoice] {
        choices().filter { string.isEmpty || $0.title.localizedStandardContains(string) }
    }

    func entities(for identifiers: [String]) async throws -> [WidgetNoteChoice] {
        let available = choices()
        // Keep the ID without disclosing the old title when permission is lost.
        return identifiers.map { id in
            available.first { $0.id == id } ?? WidgetNoteChoice(id: id, title: "Unavailable note")
        }
    }
}

struct SingleNoteOptions: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Single note"
    @Parameter(title: "Note") var note: WidgetNoteChoice?
    @Parameter(title: "Text size", default: .standard) var size: WidgetTextSize
    @Parameter(title: "Show title", default: true) var showTitle: Bool
    @Parameter(title: "Hide completed tasks", default: false) var hideCompleted: Bool
}

struct RecentNotesOptions: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Recent notes"
    @Parameter(title: "Text size", default: .standard) var size: WidgetTextSize
    @Parameter(title: "Number of notes", default: 4, inclusiveRange: (1,4)) var count: Int
}

private struct NotesEntry<Options: WidgetConfigurationIntent>: TimelineEntry {
    let date = Date()
    let notes: WidgetNotes?
    let options: Options
}

private struct NotesProvider<Options: WidgetConfigurationIntent>: AppIntentTimelineProvider {
    private func snapshotNotes(_ options: Options) -> WidgetNotes? {
        guard let snapshot = WidgetNotes.read() else { return nil }
        if let single = options as? SingleNoteOptions {
            let id = single.note?.id
            return snapshot.resolved(for: id == WidgetNoteChoice.useDefault.id ? nil : id)
        }
        return snapshot.hidden == true ? .locked : WidgetNotes(list: snapshot.list, selected: nil)
    }

    func placeholder(in context: Context) -> NotesEntry<Options> {
        NotesEntry(notes: .empty, options: Options())
    }

    func snapshot(for configuration: Options, in context: Context) async -> NotesEntry<Options> {
        NotesEntry(notes: context.isPreview ? .empty : snapshotNotes(configuration), options: configuration)
    }

    func timeline(for configuration: Options, in context: Context) async -> Timeline<NotesEntry<Options>> {
        let entry = NotesEntry(notes: snapshotNotes(configuration), options: configuration)
        let retry = WidgetNotes.refreshInterval(for: entry.notes)
        return Timeline(entries: [entry], policy: .after(entry.date.addingTimeInterval(retry)))
    }
}

struct SingleNoteFace: View {
    let notes: WidgetNotes
    var size: WidgetTextSize = .standard
    var showTitle = true
    var hideCompleted = false
    var unavailable = false
    @Environment(\.widgetFamily) private var family

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            if notes.hidden == true {
                Label("Notes are hidden", systemImage: "lock").font(.subheadline)
            } else if let note = notes.selected {
                let content = note.displayPreview(hideCompleted: hideCompleted)
                if note.preview.characters.isEmpty {
                    Text(note.title).font(size.font(default: .subheadline).weight(.semibold)).privacySensitive()
                } else {
                    if showTitle && note.showsTitle {
                        Text(note.title)
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(.secondary)
                            .lineLimit(1).truncationMode(.middle)
                            .layoutPriority(1)
                            .accessibilityAddTraits(.isHeader)
                            .privacySensitive()
                    }
                    if content.characters.isEmpty {
                        Label("No open tasks in this preview", systemImage: "checkmark.circle")
                            .font(.footnote).foregroundStyle(.secondary).privacySensitive()
                    } else if let revision = note.revision, note.taskLines?.isEmpty == false {
                        WidgetChecklist(note: note, revision: revision, hideCompleted: hideCompleted,
                                        size: size, large: family == .systemLarge)
                    } else {
                        Text(content)
                            .font(size.font(default: family == .systemLarge ? .subheadline : .footnote))
                            .multilineTextAlignment(.leading)
                            .privacySensitive()
                    }
                }
            } else if unavailable {
                Text("Note unavailable").font(.subheadline.weight(.semibold))
                Text("Tap to review widget access.").font(.caption).foregroundStyle(.secondary)
            } else {
                Label("Choose a note", systemImage: "note.text").font(.subheadline).foregroundStyle(.tint)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .padding(.horizontal, 12)
        .padding(.vertical, 11)
    }
}

struct RecentNotesFace: View {
    let notes: WidgetNotes
    var size: WidgetTextSize = .standard
    var count = 4
    @Environment(\.widgetFamily) private var family

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if notes.hidden == true {
                Label("Notes are hidden", systemImage: "lock").font(.subheadline)
            } else if notes.list.isEmpty {
                Label("Set up widgets", systemImage: "gearshape").font(.subheadline).foregroundStyle(.tint)
            } else {
                if family == .systemLarge {
                    Label("Recent notes", systemImage: "clock").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
                }
                ForEach(notes.list.prefix(min(4, max(1, count)))) { note in
                    if note.id != notes.list.first?.id { Divider() }
                    Link(destination: note.url) {
                        Text(note.title)
                            .foregroundStyle(.primary)
                            .font(size.font(default: family == .systemLarge ? .callout : .subheadline))
                            .truncationMode(.middle)
                            .lineLimit(family == .systemLarge ? 3 : (count <= 2 ? 2 : 1))
                            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                    }.buttonStyle(.plain).privacySensitive()
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}

private struct WaitingForNotes: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Label("Waiting for notes", systemImage: "arrow.clockwise")
                .font(.subheadline.weight(.semibold))
            Text("Tap to refresh").font(.caption).foregroundStyle(.secondary)
        }
        .widgetURL(CaptureRoute.allNotes.url)
        .containerBackground(.fill.tertiary, for: .widget)
    }
}

struct RecentNotesWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "LotsRecentNotes", intent: RecentNotesOptions.self,
                               provider: NotesProvider<RecentNotesOptions>()) { entry in
            if let notes = entry.notes {
                RecentNotesFace(notes: notes, size: entry.options.size, count: entry.options.count)
                    .widgetURL(notes.recentURL)
                    .containerBackground(.fill.tertiary, for: .widget)
            } else {
                WaitingForNotes()
            }
        }.configurationDisplayName("Recent notes").description("Open recently edited notes from the Home Screen.")
         .supportedFamilies([.systemMedium, .systemLarge])
    }
}

struct SingleNoteWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "LotsSelectedNote", intent: SingleNoteOptions.self,
                               provider: NotesProvider<SingleNoteOptions>()) { entry in
            if let notes = entry.notes {
                SingleNoteFace(notes: notes, size: entry.options.size, showTitle: entry.options.showTitle,
                               hideCompleted: entry.options.hideCompleted,
                               unavailable: entry.options.note.map { $0.id != WidgetNoteChoice.useDefault.id } ?? false)
                    .widgetURL(notes.selectedURL)
                    .containerBackground(.fill.tertiary, for: .widget)
            } else {
                WaitingForNotes()
            }
        }.contentMarginsDisabled()
         .configurationDisplayName("Single note").description("Choose a note for this widget and tap to open it.")
         .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}

// The system routes LiveActivityIntent to the app. Never open a second
// library or claim a successful write if invoked inside the extension.
enum WidgetTaskHandler {
    static func run(_ intent: SetWidgetTask) throws { throw CocoaError(.fileWriteNoPermission) }
}

struct WidgetChecklist: View {
    let note: WidgetNote
    let revision: String
    let hideCompleted: Bool
    let size: WidgetTextSize
    let large: Bool
    @ScaledMetric(relativeTo: .body) private var lineHeight: CGFloat = 21

    private var textHeight: CGFloat {
        let points: CGFloat
        switch size {
        case .compact: points = 16
        case .standard: points = large ? 19 : 17
        case .large: points = 21
        case .extraLarge: points = 25
        }
        return ceil(points * lineHeight / 21)
    }

    private var taskHeight: CGFloat { size == .compact ? max(36,textHeight) : max(44,2 * textHeight) }
    struct Row: Identifiable {
        let id: Int
        let text: AttributedString
        let checked: Bool?
    }

    private var rows: [Row] {
        let preview = note.preview
        let tasks = Set(note.taskLines ?? [])
        let done = Set(note.completedLines ?? [])
        return preview.characters.split(separator: "\n", omittingEmptySubsequences: false)
            .enumerated().compactMap { line, part in
                if hideCompleted && done.contains(line) { return nil }
                let task = tasks.contains(line)
                let start = task ? part.dropFirst(2).startIndex : part.startIndex
                return Row(id: line, text: AttributedString(preview[start..<part.endIndex]),
                           checked: task ? done.contains(line) : nil)
            }
    }

    // Do not archive offscreen buttons or partial hit targets. Keep original
    // line identifiers when the widget filters completed rows.
    private func visibleRows(_ height: CGFloat) -> [Row] {
        var available = height
        var visible = [Row]()
        let all = rows
        let lastTask = all.lastIndex { $0.checked != nil }
        for (index, row) in all.enumerated() {
            let height = row.checked == nil ? textHeight : taskHeight
            guard available >= height else { break }
            if let lastTask, index > lastTask {
                var remainder = row.text
                for next in all.dropFirst(index + 1) {
                    remainder.append(AttributedString("\n"))
                    remainder.append(next.text)
                }
                visible.append(Row(id: row.id, text: remainder, checked: nil))
                break
            }
            visible.append(row)
            available -= height
        }
        return visible
    }

    var body: some View {
        GeometryReader { bounds in
            let visible = visibleRows(bounds.size.height)
            VStack(alignment: .leading, spacing: 0) {
                ForEach(visible) { row in
                    if let checked = row.checked {
                        HStack(spacing: 2) {
                            Button(intent: SetWidgetTask(noteID: note.id, revision: revision, line: row.id, checked: !checked)) {
                                Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                                    .font(.body).foregroundStyle(checked ? Color.accentColor : .secondary)
                                    .frame(width: 44, height: taskHeight).contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(Text(row.text))
                            .accessibilityValue(checked ? "Completed" : "Open")
                            .accessibilityHint(checked ? "Mark incomplete" : "Mark complete")
                            Link(destination:note.url) {
                                Text(row.text).foregroundStyle(checked ? Color.secondary : Color.primary)
                                    .lineLimit(size == .compact ? 1 : 2).truncationMode(.tail)
                                    .frame(maxWidth:.infinity,alignment:.leading)
                            }.accessibilityHint("Open note to read the full task")
                        }
                        .invalidatableContent()
                    } else {
                        Text(row.text)
                            .lineLimit(visible.last?.id == row.id ? nil : 1)
                            .frame(minHeight: textHeight, alignment: .leading)
                    }
                }
            }
            .font(size.font(default: large ? .subheadline : .footnote))
            .frame(width: bounds.size.width, height: bounds.size.height, alignment: .topLeading)
            .privacySensitive()
        }
    }
}
