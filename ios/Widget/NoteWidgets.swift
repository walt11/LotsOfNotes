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
    private func snapshotNotes(_ options: Options) async -> WidgetNotes? {
        guard let snapshot = await WidgetNotes.readForDisplay() else { return nil }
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
        NotesEntry(notes: context.isPreview ? .empty : await snapshotNotes(configuration), options: configuration)
    }

    func timeline(for configuration: Options, in context: Context) async -> Timeline<NotesEntry<Options>> {
        let entry = NotesEntry(notes: await snapshotNotes(configuration), options: configuration)
        // WidgetTaskHandler requests fresh timelines on snapshot changes and
        // protected-data recovery. Only an unsuccessful read needs a timer.
        let policy = WidgetNotes.retryDelay(for: entry.notes).map {
            TimelineReloadPolicy.after(entry.date.addingTimeInterval($0))
        } ?? .never
        return Timeline(entries: [entry], policy: policy)
    }
}

struct SingleNoteFace: View {
    let notes: WidgetNotes
    var size: WidgetTextSize = .standard
    var showTitle = true
    var hideCompleted = false
    var unavailable = false
    @ScaledMetric(relativeTo:.body) private var scale: CGFloat = 1
    private var bodyPoints: CGFloat {
        switch size {
        case .compact: return 12 * scale
        case .standard: return (family == .systemLarge ? 15 : 13) * scale
        case .large: return 17 * scale
        case .extraLarge: return 20 * scale
        }
    }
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
                    } else {
                        WidgetDocument(note:note,hideCompleted:hideCompleted,points:bodyPoints,compact:size == .compact)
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
        .padding(.horizontal, family == .systemSmall ? 10 : 12)
        .padding(.vertical, 8)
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
            Text("Retrying automatically").font(.caption).foregroundStyle(.secondary)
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
