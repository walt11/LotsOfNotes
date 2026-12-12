import Combine
import Foundation
import LocalAuthentication
import UIKit
import UniformTypeIdentifiers

/// Device-owner authentication controls local access, independently of server share permissions.
@MainActor
final class MobilePrivacy: ObservableObject {
    private let store: LibraryStore
    private let defaults: UserDefaults
    private var context: LAContext?
    private var session: UInt = 0
    @Published private(set) var appLockEnabled: Bool
    @Published private(set) var authenticated = false
    @Published private(set) var authenticating = false
    @Published private(set) var message = ""

    init(store: LibraryStore, defaults: UserDefaults = .standard) {
        self.defaults = defaults
        self.store = store
        appLockEnabled = defaults.bool(forKey: "mobile.appLockEnabled")
        store.setUnlocked(false)
        store.setApplicationLocked(appLocked)
    }

    var appLocked: Bool { appLockEnabled && !authenticated }
    func isProtected(noteID: String) -> Bool { store.isProtected(noteID: noteID) }
    func isProtected(notebookID: String) -> Bool { store.isProtected(notebookID: notebookID) }
    func allows(noteID: String, notebookID: String) -> Bool {
        !appLocked && store.canRead(noteID: noteID) && store.canRead(notebookID: notebookID)
    }
    func allows(notebookID: String) -> Bool { !appLocked && store.canRead(notebookID: notebookID) }

    @discardableResult
    func unlock() async -> Bool {
        if authenticated { return true }
        guard !authenticating else { return false }
        authenticating = true
        message = ""
        let generation = session
        let challenge = LAContext()
        context = challenge
        var failure: NSError?
        defer {
            if generation == session {
                context = nil
                authenticating = false
            }
        }
        guard challenge.canEvaluatePolicy(.deviceOwnerAuthentication, error: &failure) else {
            message = "Set a device passcode in iOS Settings to use note locks."
            return false
        }
        do {
            let approved = try await challenge.evaluatePolicy(.deviceOwnerAuthentication,
                localizedReason: "Unlock your private notes in Lots of Notes.")
            guard approved, generation == session else { return false }
            authenticated = true
            store.setApplicationLocked(false)
            store.setUnlocked(true)
            return true
        } catch {
            if generation == session { message = "Authentication was canceled or unavailable. You can try again." }
            return false
        }
    }

    func relock() {
        session &+= 1
        context?.invalidate()
        context = nil
        authenticating = false
        authenticated = false
        message = ""
        store.setUnlocked(false)
        store.setApplicationLocked(appLocked)
    }

    func setAppLock(_ enabled: Bool) async {
        if appLockEnabled == enabled { return }
        guard await unlock() else { return }
        defaults.set(enabled, forKey: "mobile.appLockEnabled")
        appLockEnabled = enabled
        store.setApplicationLocked(appLocked)
    }

    func setLocked(noteID: String, locked: Bool) async {
        guard await unlock() else { return }
        do {
            try store.setLocked(noteID: noteID, locked: locked)
            if locked { relock() }
        } catch { message = error.localizedDescription }
    }

    func setLocked(notebookID: String, locked: Bool) async {
        guard await unlock() else { return }
        do {
            try store.setLocked(notebookID: notebookID, locked: locked)
            if locked { relock() }
        } catch { message = error.localizedDescription }
    }
}

@MainActor
final class MobileRouteInbox: ObservableObject {
    @Published private(set) var pending: URL?
    @Published private(set) var notice: String?
    private var dismissal: Task<Void, Never>?

    func announce(_ text: String) {
        dismissal?.cancel()
        notice = text
        UIAccessibility.post(notification: .announcement, argument: text)
        dismissal = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(2)) } catch { return }
            self?.notice = nil
        }
    }

    func copy(_ kind: LibraryAppLink.Kind, id: String, from store: LibraryStore, to pasteboard: UIPasteboard? = nil) {
        guard let link = LibraryAppLink(kind, id: id), link.destination(in: store) != nil else { return }
        (pasteboard ?? .general).setItems([[
            UTType.url.identifier: link.url as NSURL,
            UTType.utf8PlainText.identifier: link.url.absoluteString
        ]])
        announce(kind == .note ? "Note link copied" : "Notebook link copied")
    }

    func receive(_ url: URL) {
        guard url.scheme?.lowercased() == "lotsofnotes" else { return }
        pending = url
    }
    func consume(_ url: URL) {
        if pending == url { pending = nil }
    }
}
