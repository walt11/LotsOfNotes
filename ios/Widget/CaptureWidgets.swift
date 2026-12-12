import SwiftUI
import WidgetKit

private struct Entry: TimelineEntry { let date: Date }
private struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(date:.now) }
    func getSnapshot(in context: Context, completion: @escaping (Entry)->Void) { completion(Entry(date:.now)) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>)->Void) {
        completion(Timeline(entries:[Entry(date:.now)], policy:.never))
    }
}
private struct WidgetFace: View {
    @Environment(\.widgetFamily) private var family
    var library: Bool
    private var links: [(CaptureRoute,String,String)] {
        library ? [(.allNotes,"All notes","books.vertical"),(.quickAccess,"Quick access","star"),(.search,"Search","magnifyingglass")]
                : [(.newNote,"New note","square.and.pencil"),(.checklist,"Checklist","checklist"),
                   (.scan,"Scan","doc.viewfinder"),(.drawing,"Draw","pencil.tip"),
                   (.camera,"Camera","camera"),(.photos,"Photos","photo.on.rectangle")]
    }
    var body: some View {
        VStack(alignment:.leading, spacing:8) {
            Text("Lots of Notes").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
            Spacer(minLength:2)
            if family == .systemSmall {
                Image(systemName:links[0].2).font(.title).foregroundStyle(.tint)
                Text(links[0].1).font(.headline)
            } else {
                LazyVGrid(columns:Array(repeating:GridItem(.flexible(),spacing:4),count:3),spacing:3) {
                    ForEach(links, id:\.0) { item in
                        Link(destination:item.0.url) {
                            VStack(spacing:2) { Image(systemName:item.2).font(.body); Text(item.1).font(.caption2) }
                            .frame(maxWidth:.infinity,minHeight:38)
                        }.accessibilityLabel(item.1)
                    }
                }
            }
            Spacer(minLength:0)
        }.frame(maxWidth:.infinity,maxHeight:.infinity,alignment:.leading)
        .widgetURL(links[0].0.url)
        .containerBackground(.fill.tertiary, for:.widget)
    }
}
private struct ComposeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind:"LotsQuickCapture",provider:Provider()) { _ in WidgetFace(library:false) }
            .configurationDisplayName("Quick capture").description("Write, make a checklist, scan, draw, take a photo, or choose an image.")
            .supportedFamilies([.systemSmall,.systemMedium])
    }
}
private struct LibraryWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind:"LotsLibraryShortcuts",provider:Provider()) { _ in WidgetFace(library:true) }
            .configurationDisplayName("Notebook shortcuts").description("Open your notes, Quick Access, or search.")
            .supportedFamilies([.systemSmall,.systemMedium])
    }
}
@main
struct LotsCaptureWidgets: WidgetBundle {
    var body: some Widget { ComposeWidget(); LibraryWidget(); RecentNotesWidget(); SingleNoteWidget() }
}
