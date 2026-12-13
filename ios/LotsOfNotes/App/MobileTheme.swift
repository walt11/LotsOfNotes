import SwiftUI

/// A complete look: every surface, the text and the typeface. The classic accents
/// have no theme and keep the system backgrounds.
struct MobileTheme {
    enum Role: Int, CaseIterable { case paper, list, rail, header, ink, dim, rule, accent }

    let design: Font.Design?
    /// Colors in Role order. writing-settings.css holds the same values for the Mac;
    /// tests/themes.cjs compares them.
    let light: [Int]
    let dark: [Int]

    static let names = ["Teal", "Indigo", "Rose", "Olive", "Mocha"]
    static let layouts = ["Teal": "Timeline", "Indigo": "Blueprint", "Rose": "Keepsake",
                          "Olive": "Letterpress", "Mocha": "Field Journal"]
    static let symbols = ["Teal": "list.bullet.indent", "Indigo": "square.grid.3x3",
                          "Rose": "photo.on.rectangle", "Olive": "newspaper", "Mocha": "book.closed"]
    static func named(_ name: String) -> MobileTheme? { all[name] }

    private static let all: [String: MobileTheme] = [
        "Teal": .init(design: .rounded,
            light: [0xF3FAFA, 0xE7F4F4, 0xD3E9EA, 0xDFF0F0, 0x12323A, 0x34565A, 0xB5D4D6, 0x0A5F65],
            dark: [0x0D2226, 0x10282C, 0x091A1D, 0x132E33, 0xE2F5F5, 0xA9CACC, 0x2C4D52, 0x74D5DA]),
        "Indigo": .init(design: nil,
            light: [0xF6F6FF, 0xECECFC, 0xDCDCF6, 0xE5E5FA, 0x22224A, 0x4A4A76, 0xC6C6E8, 0x4546A8],
            dark: [0x15152E, 0x1A1A37, 0x101024, 0x202042, 0xECECFF, 0xB8B8DE, 0x393963, 0xB3B6FF]),
        "Rose": .init(design: .rounded,
            light: [0xFFF7F9, 0xFDEBF0, 0xF8DBE4, 0xFBE4EB, 0x43202D, 0x704755, 0xEABFCD, 0x98305A],
            dark: [0x29151D, 0x301A23, 0x1F0F16, 0x391F2A, 0xFFEAF0, 0xDEB7C4, 0x59343F, 0xFFA9C6]),
        "Olive": .init(design: .serif,
            light: [0xFAF9F5, 0xF4F3EF, 0xEBEAE6, 0xF6F5F1, 0x191917, 0x474743, 0xBEBDB8, 0x222220],
            dark: [0x191918, 0x20201F, 0x141413, 0x262625, 0xF7F6F1, 0xCAC9C4, 0x53534D, 0xECEBE6]),
        "Mocha": .init(design: .serif,
            light: [0xFBF5EE, 0xF4EADF, 0xE9DACB, 0xF1E5D8, 0x3A271B, 0x654B3B, 0xD8C1AC, 0x6E462E],
            dark: [0x231A15, 0x2A201A, 0x1A130F, 0x33271F, 0xF8ECE2, 0xD0B8A7, 0x503E32, 0xDDB79E]),
    ]

    func rgb(_ role: Role, dark isDark: Bool) -> Int { (isDark ? dark : light)[role.rawValue] }

    func uiColor(_ role: Role) -> UIColor {
        UIColor { traits in
            // Increased contrast drops the softer secondary text.
            let role = role == .dim && traits.accessibilityContrast == .high ? .ink : role
            return UIColor(rgb: rgb(role, dark: traits.userInterfaceStyle == .dark))
        }
    }
    func color(_ role: Role) -> Color { Color(uiColor: uiColor(role)) }

    /// The embedded editor's names for the same colors.
    func editorColors(dark: Bool, increasedContrast: Bool) -> [String: String] {
        func hex(_ role: Role) -> String { String(format: "#%06X", rgb(role, dark: dark)) }
        let dim = hex(increasedContrast ? .ink : .dim)
        return ["paper": hex(.paper), "header": hex(.header), "ink": hex(.ink),
                "dim": dim, "muted": dim, "rule": hex(.rule)]
    }
}

extension UIColor {
    convenience init(rgb: Int) {
        self.init(red: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
                  blue: CGFloat(rgb & 255) / 255, alpha: 1)
    }
}

// The modifiers below always build the same view tree, so changing themes
// never resets navigation, scrolling or an open sheet.

private struct ThemedSurface: ViewModifier {
    @AppStorage("appAccent") private var accent = "Ocean"
    let role: MobileTheme.Role

    func body(content: Content) -> some View {
        let theme = MobileTheme.named(accent)
        content
            .scrollContentBackground(theme == nil ? .automatic : .hidden)
            .background((theme?.color(role) ?? .clear).ignoresSafeArea())
            .fontDesign(theme?.design)
    }
}

private struct ThemedText: ViewModifier {
    @AppStorage("appAccent") private var accent = "Ocean"

    func body(content: Content) -> some View {
        let theme = MobileTheme.named(accent)
        content.foregroundStyle(theme?.color(.ink) ?? .primary, theme?.color(.dim) ?? .secondary)
    }
}

private struct ThemedRows: ViewModifier {
    @AppStorage("appAccent") private var accent = "Ocean"
    let card: Bool

    func body(content: Content) -> some View {
        let theme = MobileTheme.named(accent)
        content
            .listRowBackground(theme.map { card ? $0.color(.paper) : Color.clear })
            .listRowSeparatorTint(theme?.color(.rule))
    }
}

extension View {
    func themedSurface(_ role: MobileTheme.Role) -> some View { modifier(ThemedSurface(role: role)) }
    func themedEmptyPage() -> some View {
        themedText().frame(maxWidth: .infinity, maxHeight: .infinity).themedSurface(.paper)
    }
    /// For rows and labels, not whole screens: it would also recolor tinted buttons.
    func themedText() -> some View { modifier(ThemedText()) }
    /// Applied to a list's content. Rows can still set their own background.
    func themedRows(card: Bool = false) -> some View { modifier(ThemedRows(card: card)) }
}

/// Sheets and settings use these in place of Form and List.
struct ThemedForm<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View { Form { Group { content }.themedRows(card: true) }.themedSurface(.list) }
}

struct ThemedList<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View { List { Group { content }.themedRows(card: true) }.themedSurface(.list) }
}

/// Shared by the sidebar and note list. Draw in the row background so native
/// swipe actions, drag handles and selection hit areas stay full width.
struct LibraryRowSurface: View {
    let accent: String
    let tint: Color
    let selected: Bool
    let note: Bool
    let compact: Bool

    private var highlight: Color { selected ? tint.opacity(0.13) : .clear }

    @ViewBuilder var body: some View {
        if let theme = MobileTheme.named(accent) {
            let rule = theme.color(.rule)
            let paper = theme.color(.paper)
            let edge = selected ? tint : rule
            let gap: CGFloat = compact ? 1 : 4
            switch accent {
            case "Teal":
                RoundedRectangle(cornerRadius: 14).fill(highlight)
                    .padding(.horizontal, 5).padding(.vertical, 2)
                    .overlay(alignment: .leading) {
                        if note {
                            Rectangle().fill(rule).frame(width: 2)
                                .overlay { Circle().fill(selected ? tint : paper).frame(width: 9, height: 9)
                                    .overlay { Circle().stroke(tint, lineWidth: 2) } }
                                .padding(.leading, 16)
                        } else if selected {
                            Circle().fill(tint).frame(width: 7, height: 7).padding(.leading, 9)
                        }
                    }
            case "Indigo":
                highlight
                    .overlay(alignment: .bottom) { if note { rule.frame(height: 1) } }
                    .overlay(alignment: .leading) { if selected { tint.frame(width: 4) } }
            case "Rose":
                let shape = RoundedRectangle(cornerRadius: note ? 18 : 24, style: .continuous)
                shape.fill(note ? paper : Color.clear)
                    .overlay { shape.fill(highlight) }
                    .overlay { shape.strokeBorder(selected ? tint : note ? rule : .clear, lineWidth: selected ? 2 : 1) }
                    .padding(.horizontal, 8).padding(.vertical, note ? gap : 2)
            case "Olive":
                highlight
                    .overlay(alignment: .bottom) {
                        if note || selected {
                            VStack(spacing: 2) {
                                if selected { tint.frame(height: 2) }
                                edge.frame(height: 1)
                            }
                        }
                    }.padding(.horizontal, 12)
            default: // Mocha
                let leaf = RoundedRectangle(cornerRadius: 5)
                leaf.fill(note ? paper : Color.clear)
                    .overlay { leaf.fill(highlight) }
                    .overlay(alignment: .leading) {
                        if note || selected { edge.frame(width: selected ? 6 : 3) }
                    }
                    .overlay(alignment: .bottom) { if note { rule.frame(height: 1) } }
                    .padding(.horizontal, 9).padding(.vertical, note ? gap : 1)
            }
        } else if selected {
            RoundedRectangle(cornerRadius: 8).fill(highlight)
                .overlay(alignment: .leading) { Capsule().fill(tint).frame(width: 3).padding(.vertical, 5) }
                .padding(.horizontal, 5).padding(.vertical, 1)
        } else {
            Color.clear
        }
    }
}
