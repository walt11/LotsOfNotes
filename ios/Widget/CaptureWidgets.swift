import SwiftUI
import WidgetKit
import AppIntents

struct ShortcutOptions: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Shortcuts"
    @Parameter(title: "Text size", default: .standard) var size: WidgetTextSize
}

private struct Entry: TimelineEntry {
    let date = Date()
    let size: WidgetTextSize
}
private struct Provider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(size: .standard) }
    func snapshot(for configuration: ShortcutOptions, in context: Context) async -> Entry {
        Entry(size: configuration.size)
    }
    func timeline(for configuration: ShortcutOptions, in context: Context) async -> Timeline<Entry> {
        Timeline(entries: [Entry(size: configuration.size)], policy: .never)
    }
}
private struct WidgetFace: View {
    @Environment(\.widgetFamily) private var family
    var library: Bool
    var size: WidgetTextSize = .standard
    private var links: [(CaptureRoute,String,String)] {
        library ? [(.allNotes,"All notes","books.vertical"),(.quickAccess,"Quick access","star"),(.search,"Search","magnifyingglass")]
                : [(.newNote,"New note","square.and.pencil"),(.checklist,"Checklist","checklist"),
                   (.scan,"Scan","doc.viewfinder"),(.drawing,"Draw","pencil.tip"),
                   (.camera,"Camera","camera"),(.photos,"Photos","photo.on.rectangle")]
    }
    var body: some View {
        VStack(alignment:.leading, spacing:8) {
            if family == .systemSmall {
                Image(systemName:links[0].2).font(.title).foregroundStyle(.tint)
                Text(links[0].1).font(size.font(default: .subheadline).weight(.semibold)).lineLimit(2)
            } else {
                LazyVGrid(columns:Array(repeating:GridItem(.flexible(),spacing:6),count:3),spacing:6) {
                    ForEach(links, id:\.0) { item in
                        Link(destination:item.0.url) {
                            VStack(spacing:4) {
                                Image(systemName:item.2).font(.body).foregroundStyle(.tint)
                                Text(item.1).font(size.font(default: .footnote).weight(.medium))
                                    .lineLimit(library ? 2 : 1).minimumScaleFactor(0.75)
                            }
                            .frame(maxWidth:.infinity,minHeight:library ? 72 : 50)
                            .background(.quaternary, in: RoundedRectangle(cornerRadius:12))
                        }.buttonStyle(.plain).accessibilityLabel(item.1)
                    }
                }
            }
        }.frame(maxWidth:.infinity,maxHeight:.infinity,alignment:.leading)
        .widgetURL(links[0].0.url)
        .containerBackground(.fill.tertiary, for:.widget)
    }
}
private struct ComposeWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind:"LotsQuickCapture", intent: ShortcutOptions.self, provider: Provider()) { entry in
            WidgetFace(library: false, size: entry.size)
        }
            .configurationDisplayName("Quick capture").description("Write, make a checklist, scan, draw, take a photo, or choose an image.")
            .supportedFamilies([.systemSmall,.systemMedium])
    }
}
private struct LibraryWidget: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind:"LotsLibraryShortcuts", intent: ShortcutOptions.self, provider: Provider()) { entry in
            WidgetFace(library: true, size: entry.size)
        }
            .configurationDisplayName("Notebook shortcuts").description("Open your notes, Quick Access, or search.")
            .supportedFamilies([.systemSmall,.systemMedium])
    }
}
@main
struct LotsCaptureWidgets: WidgetBundle {
    var body: some Widget { ComposeWidget(); LibraryWidget(); RecentNotesWidget(); SingleNoteWidget() }
}
