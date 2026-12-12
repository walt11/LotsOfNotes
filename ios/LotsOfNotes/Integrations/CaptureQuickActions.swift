import SwiftUI
import UIKit

@MainActor
final class CaptureQuickActions: ObservableObject {
    struct Request: Identifiable { let id = UUID(); let route: CaptureRoute }
    static let shared = CaptureQuickActions()
    @Published private(set) var pending: Request?

    func consume(_ id: UUID) {
        if pending?.id == id { pending = nil }
    }
    @discardableResult
    fileprivate func receive(_ item: UIApplicationShortcutItem) -> Bool {
        guard item.type.hasPrefix("net.lotsofnotes.ios."),
              let route = CaptureRoute(rawValue: String(item.type.dropFirst("net.lotsofnotes.ios.".count))) else { return false }
        pending = Request(route:route)
        return true
    }
}
final class CaptureAppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey:Any]? = nil) -> Bool {
        AttachmentMaintenance.register()
        let actions: [(CaptureRoute,String,String)] = [(.newNote,"New Note","square.and.pencil"),(.checklist,"New Checklist","checklist"),
                                                     (.scan,"Scan Document","doc.viewfinder"),(.drawing,"New Drawing","pencil.tip")]
        application.shortcutItems = actions.map { route, label, icon in
            UIApplicationShortcutItem(type:"net.lotsofnotes.ios."+route.rawValue,localizedTitle:label,localizedSubtitle:nil,
                                      icon:UIApplicationShortcutIcon(systemImageName:icon),userInfo:nil)
        }
        return true
    }
    func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession,
                     options: UIScene.ConnectionOptions) -> UISceneConfiguration {
        let config = UISceneConfiguration(name:nil,sessionRole:connectingSceneSession.role)
        config.delegateClass = CaptureSceneDelegate.self
        return config
    }
}
final class CaptureSceneDelegate: NSObject, UIWindowSceneDelegate {
    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        if let item = connectionOptions.shortcutItem { CaptureQuickActions.shared.receive(item) }
    }
    func windowScene(_ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem,
                     completionHandler: @escaping (Bool) -> Void) {
        completionHandler(CaptureQuickActions.shared.receive(shortcutItem))
    }
}
