import Foundation

struct IncomingAction: Identifiable {
    let id = UUID()
    let action, title, text, destination: String
    init?(_ url:URL) {
        guard url.absoluteString.utf8.count <= 20100,
              let parts = URLComponents(url:url,resolvingAgainstBaseURL:false),
              parts.scheme == "lotsofnotes", parts.host == "action", parts.port == nil,
              parts.user == nil, parts.password == nil, parts.fragment == nil,
              ["/new-note","/new-notebook","/tag","/filter"].contains(parts.path) else { return nil }
        func query(_ key:String) -> String { parts.queryItems?.first { $0.name == key }?.value ?? "" }
        action = parts.path
        title = String(query("title").prefix(255))
        text = query("text")
        destination = query(action == "/filter" ? "id" : "notebook")
    }
}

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
