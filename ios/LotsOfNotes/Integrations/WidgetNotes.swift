import Foundation

// Only presentation values cross the app group boundary. No HTML, URLs,
// attachment paths or raw CSS are retained. Offsets refer to the unfiltered preview.
struct WidgetSpan: Codable, Equatable {
    var start: Int
    var count: Int
    var style: WidgetStyle
}

struct WidgetStyle: Codable, Hashable {
    var heading: Int?
    var indent: Int?
    var quote: Bool?
    var paragraph: Bool?
    var codeBlock: Bool?
    var link: Bool?
    var underline: Bool?
    var ink: Int?
    var highlight: Int?
    var alignment: String?
    var scale: Double?
    var face: String?
}

struct WidgetNote: Codable, Equatable, Identifiable {
    var id: String
    var title: String
    var excerpt: String
    var formatted: AttributedString? = nil
    var edited: Date? = nil
    var completedLines: [Int]? = nil
    var taskLines: [Int]? = nil
    var revision: String? = nil
    var spans: [WidgetSpan]? = nil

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

    // WidgetKit owns the last rendering. Do not expire it just to reread
    // the same protected file while the phone may be locked.
    static func retryDelay(for snapshot: Self?) -> TimeInterval? {
        snapshot == nil ? 60 : nil
    }

    // Bridge brief protection transitions before publishing an unavailable
    // entry. Empty and explicitly locked snapshots are authoritative.
    static func readForDisplay(using load: () -> Self? = { WidgetNotes.read() }) async -> Self? {
        if let snapshot = load() { return snapshot }
        for delay in [150, 450] {
            do { try await Task.sleep(for: .milliseconds(delay)) }
            catch { return nil }
            if let snapshot = load() { return snapshot }
        }
        return nil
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

#if os(iOS)
import SwiftUI
import WidgetKit

// Materialize SwiftUI attributes only after loading the snapshot. Font scale and
// contrast depend on this widget's size, Dynamic Type and current appearance.
private enum WidgetStyleKey: AttributedStringKey {
    typealias Value = WidgetStyle
    static let name = "LotsOfNotes.WidgetStyle"
}

private extension WidgetStyle {
    func font(_ points: CGFloat, _ intent: InlinePresentationIntent) -> UIFont {
        let ratios: [Int:CGFloat] = [1:1.63, 2:1.35, 3:1.15, 4:1, 5:0.94, 6:0.88]
        let mono = intent.contains(.code) || face == "mono"
        let factor = scale.map { CGFloat($0) } ?? ratios[heading ?? 0] ?? (mono ? 0.9 : 1)
        let weight: UIFont.Weight = intent.contains(.stronglyEmphasized) ? .bold : .regular
        let pointSize = points * factor
        let base = mono ? UIFont.monospacedSystemFont(ofSize:pointSize,weight:weight)
                        : UIFont.systemFont(ofSize:pointSize,weight:weight)
        var descriptor = base.fontDescriptor
        if face == "serif", !mono { descriptor = descriptor.withDesign(.serif) ?? descriptor }
        if intent.contains(.emphasized) {
            descriptor = descriptor.withSymbolicTraits(descriptor.symbolicTraits.union(.traitItalic)) ?? descriptor
        }
        return UIFont(descriptor:descriptor,size:pointSize)
    }
    // Preserve the note's swatch when legible and adjust only low-contrast ink.
    func paint(_ text: inout AttributedString, dark: Bool, code: Bool, completed: Bool) {
        func color(_ rgb: Int) -> Color {
            Color(red:Double(rgb >> 16 & 255)/255, green:Double(rgb >> 8 & 255)/255, blue:Double(rgb & 255)/255)
        }
        func light(_ rgb: Int) -> Double {
            func component(_ byte: Int) -> Double {
                let v = Double(byte & 255)/255
                return v <= 0.04045 ? v/12.92 : pow((v+0.055)/1.055,2.4)
            }
            return 0.2126*component(rgb >> 16) + 0.7152*component(rgb >> 8) + 0.0722*component(rgb)
        }
        if underline == true { text.underlineStyle = .single }
        if completed { text.strikethroughStyle = .single }
        let background = highlight ?? (code && codeBlock != true ? (dark ? 0x30343b : 0xeff1f4) : nil)
        if let background { text.backgroundColor = color(background) }
        var foreground = ink
        if foreground == nil && link == true { foreground = dark ? 0x88c8ee : 0x1462ae }
        if foreground == nil && (completed || quote == true) { foreground = dark ? 0xabbbcb : 0x546374 }
        guard foreground != nil || background != nil else { return }
        let paper = light(background ?? (dark ? 0x1c1c1e : 0xffffff))
        let chosen = foreground ?? (dark ? 0xffffff : 0x20272f)
        let target = paper > 0.179 ? 0 : 255
        for step in 0...16 {
            func blend(_ byte: Int) -> Int { ((byte & 255) * (16-step) + target * step) / 16 }
            let rgb = (blend(chosen >> 16) << 16) | (blend(chosen >> 8) << 8) | blend(chosen)
            let fg = light(rgb)
            if (max(fg,paper)+0.05)/(min(fg,paper)+0.05) >= 4.5 || step == 16 {
                text.foregroundColor = color(rgb)
                return
            }
        }
    }
}

struct WidgetDocument: View {
    let note: WidgetNote
    let hideCompleted: Bool
    let points: CGFloat
    let compact: Bool
    @Environment(\.colorScheme) private var scheme

    // Keep measurement and the actual button column in sync. Scale the hit
    // area with text size instead of reserving two lines for every short task.
    private var symbolSize: CGFloat { min(26,points * 1.38) }
    private var checkboxWidth: CGFloat { max(26,ceil(symbolSize) + 9) }
    private var minimumTaskHeight: CGFloat {
        max(compact ? 26 : 28,min(44,ceil(points * 1.9)))
    }

    struct Row: Identifiable {
        let id: Int
        var text = AttributedString()
        var style = WidgetStyle()
        var checked: Bool?
        var height: CGFloat = 0
        var inset: CGFloat = 0
        var alignment: TextAlignment {
            switch style.alignment {
            case "center": return .center
            case "right","end": return .trailing
            default: return .leading
            }
        }
    }

    // Measure wrapped lines using the same fonts that are passed to Text. Never
    // create a partially visible button or renumber tasks after hiding a row.
    func rows(in bounds: CGSize, dark: Bool) -> [Row] {
        var preview = note.preview
        let characters = preview.characters
        let length = characters.count
        for span in note.spans ?? [] {
            guard span.start >= 0, span.start < length, span.count > 0, span.count <= length-span.start else { continue }
            let start = characters.index(characters.startIndex,offsetBy:span.start)
            let end = characters.index(start,offsetBy:span.count)
            preview[start..<end][WidgetStyleKey.self] = span.style
        }
        let tasks = Set(note.taskLines ?? [])
        let completed = Set(note.completedLines ?? [])
        var remaining = bounds.height
        var result = [Row]()
        for (id,line) in characters.split(separator:"\n",omittingEmptySubsequences:false).enumerated() {
            let done = completed.contains(id)
            if hideCompleted && done { continue }
            let task = note.revision != nil && tasks.contains(id)
            let start = task ? line.dropFirst(2).startIndex : line.startIndex
            let content = preview[start..<line.endIndex]
            var row = Row(id:id,checked:task ? done : nil)
            let measure = NSMutableAttributedString()
            var tallest: CGFloat = 0
            for run in content.runs {
                let style = run[WidgetStyleKey.self] ?? WidgetStyle()
                if row.text.characters.isEmpty { row.style = style }
                let intent = run.inlinePresentationIntent ?? []
                let font = style.font(points,intent)
                tallest = max(tallest,ceil(font.lineHeight))
                let raw = String(preview[run.range].characters)
                measure.append(NSAttributedString(string:raw,attributes:[.font:font]))
                var text = AttributedString(raw)
                text.font = Font(font)
                if intent.contains(.strikethrough) { text.strikethroughStyle = .single }
                style.paint(&text,dark:dark,code:intent.contains(.code),completed:done)
                row.text.append(text)
            }
            row.inset = min(bounds.width * 0.25, CGFloat(row.style.indent ?? 0) * points)
            let decoration: CGFloat = (row.style.quote == true ? 10 : 0) + (row.style.codeBlock == true ? 10 : 0)
            let width = bounds.width - row.inset - (task ? checkboxWidth : 0) - decoration
            guard width > 0 else { break }
            let needed = ceil(measure.boundingRect(with:CGSize(width:width,height:.greatestFiniteMagnitude),
                                                   options:[.usesLineFragmentOrigin,.usesFontLeading],context:nil).height)
            let gap: CGFloat = row.style.heading != nil ? 5 : row.style.paragraph == true || row.style.quote == true ? 3 : 1
            if task {
                let minimum = max(minimumTaskHeight,tallest)
                guard remaining >= minimum else { break }
                let wrapped = min(needed,2*tallest)
                row.height = min(remaining,max(minimum,wrapped + 4))
            } else {
                guard remaining >= tallest else { break }
                row.height = min(remaining,max(tallest,needed) + gap)
            }
            result.append(row)
            remaining -= row.height
            if remaining < points { break }
        }
        return result
    }

    private func label(_ row: Row) -> some View {
        Text(row.text)
            .multilineTextAlignment(row.alignment)
            .lineLimit(row.checked == nil ? nil : 2)
            .frame(maxWidth:.infinity,alignment:row.alignment == .center ? .center : row.alignment == .trailing ? .trailing : .leading)
            .padding(.horizontal,row.style.codeBlock == true ? 5 : 0)
            .frame(height:row.height,alignment:.leading)
            .background(row.style.codeBlock == true ? Color.secondary.opacity(0.11) : Color.clear)
            .padding(.leading,row.style.quote == true ? 10 : 0)
            .overlay(alignment:.leading) {
                if row.style.quote == true { Rectangle().fill(Color(red:0.47,green:0.66,blue:0.8)).frame(width:3) }
            }
    }

    var body: some View {
        GeometryReader { bounds in
            VStack(alignment:.leading,spacing:0) {
                ForEach(rows(in:bounds.size,dark:scheme == .dark)) { row in
                    Group {
                        if let checked = row.checked, let revision = note.revision {
                            HStack(spacing:0) {
                                Button(intent:SetWidgetTask(noteID:note.id,revision:revision,line:row.id,checked:!checked)) {
                                    Image(systemName:checked ? "checkmark.square.fill" : "square")
                                        .font(.system(size:symbolSize))
                                        .foregroundStyle(checked ? Color.accentColor : Color.secondary)
                                        .frame(width:checkboxWidth,height:row.height,alignment:.leading)
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .accessibilityLabel(Text(row.text))
                                .accessibilityValue(checked ? "Completed" : "Open")
                                .accessibilityHint(checked ? "Mark incomplete" : "Mark complete")
                                Link(destination:note.url) { label(row) }.buttonStyle(.plain)
                                    .accessibilityHint("Open note to read the full task")
                            }.invalidatableContent()
                        } else {
                            label(row)
                        }
                    }.padding(.leading,row.inset)
                }
            }
            .frame(width:bounds.size.width,height:bounds.size.height,alignment:.topLeading)
            .privacySensitive()
        }
    }
}
#endif
