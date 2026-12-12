import Foundation

enum CaptureRoute: String, CaseIterable, Hashable, Identifiable {
    case newNote = "new", checklist, scan, drawing, camera, photos, search, quickAccess = "quick-access", allNotes = "all"
    case widgetSetup = "widgets"
    var id: Self { self }
    var url: URL { URL(string: "lotsofnotes://capture/" + rawValue)! }

    init?(url: URL) {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false),
              parts.scheme?.lowercased() == "lotsofnotes", parts.host == "capture",
              parts.user == nil, parts.password == nil, parts.port == nil,
              parts.query == nil, parts.fragment == nil, parts.path.first == "/"
        else { return nil }
        self.init(rawValue: String(parts.path.dropFirst()))
    }
}

/// App links address an existing Joplin item without embedding titles, accounts or access tokens.
struct LibraryAppLink: Equatable, Sendable {
    enum Kind: String, Sendable { case note, notebook }
    let kind: Kind
    let id: String

    init?(_ kind: Kind, id: String) {
        guard id.utf8.count == 32, id.allSatisfy({ $0.isASCII && $0.isHexDigit }) else { return nil }
        self.kind = kind
        self.id = id.lowercased()
    }

    init?(url: URL) {
        guard let kind = Kind(rawValue: url.host?.lowercased() ?? ""),
              let link = Self(kind, id: String(url.path.dropFirst())),
              url.absoluteString.lowercased() == link.url.absoluteString else { return nil }
        self = link
    }

    var url: URL { URL(string: "lotsofnotes://" + kind.rawValue + "/" + id)! }
}
