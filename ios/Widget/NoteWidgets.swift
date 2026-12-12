import SwiftUI
import WidgetKit

private struct NotesEntry: TimelineEntry {
    let date: Date
    let notes: WidgetNotes
}
private struct NotesProvider: TimelineProvider {
    func placeholder(in context: Context) -> NotesEntry { NotesEntry(date: .now, notes: .empty) }
    func getSnapshot(in context: Context, completion: @escaping (NotesEntry) -> Void) {
        completion(NotesEntry(date: .now, notes: context.isPreview ? .empty : WidgetNotes.read()))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<NotesEntry>) -> Void) {
        completion(Timeline(entries: [NotesEntry(date: .now, notes: WidgetNotes.read())], policy: .after(Date.now.addingTimeInterval(1800))))
    }
}

struct RecentNotesWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "LotsRecentNotes", provider: NotesProvider()) { entry in
            VStack(alignment: .leading, spacing: 6) {
                Label("Recent notes", systemImage: "books.vertical").font(.caption.bold()).foregroundStyle(.secondary)
                if entry.notes.hidden == true {
                    Label("Notes are hidden", systemImage: "lock").font(.subheadline)
                } else if entry.notes.list.isEmpty {
                    Label("Set up widgets", systemImage: "gearshape").font(.subheadline).foregroundStyle(.tint)
                } else {
                    ForEach(entry.notes.list.prefix(4)) { note in
                        Link(destination: note.url) {
                            Text(note.title).lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                        }.privacySensitive()
                    }
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .widgetURL(entry.notes.recentURL)
            .containerBackground(.fill.tertiary, for: .widget)
        }.configurationDisplayName("Recent notes").description("Open recently edited notes from the Home Screen.")
         .supportedFamilies([.systemMedium, .systemLarge])
    }
}

struct SingleNoteWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "LotsSelectedNote", provider: NotesProvider()) { entry in
            VStack(alignment: .leading, spacing: 6) {
                if entry.notes.hidden == true {
                    Image(systemName: "lock").foregroundStyle(.secondary)
                    Text("Notes are hidden").font(.subheadline)
                } else if let note = entry.notes.selected {
                    Image(systemName: "note.text").foregroundStyle(.tint)
                    Text(note.title).font(.headline).lineLimit(2).privacySensitive()
                    Text(note.excerpt).font(.subheadline).privacySensitive()
                } else {
                    Image(systemName: "note.text").foregroundStyle(.tint)
                    Text("Single note").font(.headline)
                    Text("Choose a note").font(.subheadline).foregroundStyle(.tint)
                }
                Spacer(minLength: 0)
            }
             .frame(maxWidth: .infinity, alignment: .leading)
             .widgetURL(entry.notes.selectedURL)
             .containerBackground(.fill.tertiary, for: .widget)
        }.configurationDisplayName("Single note").description("Read a selected note and tap to open it.")
         .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    }
}
