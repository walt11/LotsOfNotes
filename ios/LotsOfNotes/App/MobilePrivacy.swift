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
    /// Returns nil when this device has no passcode. Tests supply their own answer.
    private let authenticate: (LAContext) async throws -> Bool?
    @Published private(set) var appLockEnabled: Bool
    // Locking one note must not lock the whole app, so these are separate.
    @Published private(set) var appUnlocked = false
    @Published private(set) var authenticated = false
    @Published private(set) var authenticating = false
    @Published private(set) var message = ""

    init(store: LibraryStore, defaults: UserDefaults = .standard,
         authenticate: @escaping (LAContext) async throws -> Bool? = MobilePrivacy.deviceOwner) {
        self.defaults = defaults
        self.authenticate = authenticate
        self.store = store
        appLockEnabled = defaults.bool(forKey: "mobile.appLockEnabled")
        store.setUnlocked(false)
        store.setApplicationLocked(appLocked)
    }

    var appLocked: Bool { appLockEnabled && !appUnlocked }
    func isProtected(noteID: String) -> Bool { store.isProtected(noteID: noteID) }
    func isProtected(notebookID: String) -> Bool { store.isProtected(notebookID: notebookID) }
    func allows(noteID: String, notebookID: String) -> Bool {
        !appLocked && store.canRead(noteID: noteID) && store.canRead(notebookID: notebookID)
    }
    func allows(notebookID: String) -> Bool { !appLocked && store.canRead(notebookID: notebookID) }

    private static func deviceOwner(_ context: LAContext) async throws -> Bool? {
        var failure: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &failure) else { return nil }
        return try await context.evaluatePolicy(.deviceOwnerAuthentication,
                                                localizedReason: "Unlock your private notes in Lots of Notes.")
    }

    @discardableResult
    func unlock() async -> Bool {
        if authenticated { return true }
        guard !authenticating else { return false }
        authenticating = true
        message = ""
        let generation = session
        let challenge = LAContext()
        context = challenge
        defer {
            if generation == session {
                context = nil
                authenticating = false
            }
        }
        do {
            guard let approved = try await authenticate(challenge) else {
                if generation == session { message = "Set a device passcode in iOS Settings to use note locks." }
                return false
            }
            guard approved, generation == session else { return false }
            appUnlocked = true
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
        appUnlocked = false
        hideProtectedNotes()
        store.setApplicationLocked(appLocked)
    }

    /// Protected notes need authentication again. The rest of the app stays open.
    private func hideProtectedNotes() {
        session &+= 1
        context?.invalidate()
        context = nil
        authenticating = false
        authenticated = false
        message = ""
        store.setUnlocked(false)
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
            if locked { hideProtectedNotes() }
        } catch { message = error.localizedDescription }
    }

    func setLocked(notebookID: String, locked: Bool) async {
        guard await unlock() else { return }
        do {
            try store.setLocked(notebookID: notebookID, locked: locked)
            if locked { hideProtectedNotes() }
        } catch { message = error.localizedDescription }
    }
}

@MainActor
final class MobileRouteInbox: ObservableObject {
    @Published private(set) var pending: URL?
    @Published private(set) var notice: String?
    private var dismissal: Task<Void, Never>?

    // Keep each reversible action available for its own lifetime. A temporary
    // sync or clipboard message should never consume the user's Undo action.
    struct TrashUndo: Identifiable {
        let id = UUID()
        var noteIDs: Set<String>
        let action: (Set<String>) -> Void
        var label: String { noteIDs.count == 1 ? "Moved to Trash" : "\(noteIDs.count) notes moved to Trash" }
    }
    @Published private var undos: [TrashUndo] = []
    var undo: TrashUndo? { undos.last }

    func announce(_ text: String) {
        dismissal?.cancel()
        notice = text
        UIAccessibility.post(notification: .announcement, argument: text)
        dismissal = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(2)) } catch { return }
            self?.notice = nil
        }
    }

    func offerTrashUndo(_ ids: [String], action: @escaping (Set<String>) -> Void) {
        guard !ids.isEmpty else { return }
        let entry = TrashUndo(noteIDs: Set(ids), action: action)
        undos.append(entry)
        UIAccessibility.post(notification: .announcement, argument: entry.label + ". Undo available.")
        let assisted = UIAccessibility.isVoiceOverRunning || UIAccessibility.isSwitchControlRunning
        Task { [weak self, id = entry.id] in
            try? await Task.sleep(for: .seconds(assisted ? 20 : 6))
            self?.undos.removeAll { $0.id == id }
        }
    }

    func undoTrash(_ id: UUID) {
        guard undos.last?.id == id else { return }
        let entry = undos.removeLast()
        entry.action(entry.noteIDs)
    }

    func restored(_ ids: [String]) {
        guard !undos.isEmpty else { return }
        let removed = Set(ids)
        undos = undos.compactMap { entry in
            var entry = entry
            entry.noteIDs.subtract(removed)
            return entry.noteIDs.isEmpty ? nil : entry
        }
    }

    func dismissNotice() {
        dismissal?.cancel()
        undos.removeAll()
        notice = nil
    }

    func copy(_ kind: LibraryAppLink.Kind, id: String, from store: LibraryStore, to pasteboard: UIPasteboard? = nil) {
        guard let link = LibraryAppLink(kind, id: id), link.destination(in: store) != nil else { return }
        if kind == .note { store.keepDraft(id: id) }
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
