import BackgroundTasks
import SwiftUI
import WidgetKit

@main
struct LotsOfNotesApp: App {
    @UIApplicationDelegateAdaptor(CaptureAppDelegate.self) private var appDelegate
    @StateObject private var routes = MobileRouteInbox()
    @State private var store: LibraryStore?
    @State private var openError: String?
    @AppStorage("appAppearance", store: Self.preferences) private var appearance = "System"
    @AppStorage("appAccent", store: Self.preferences) private var accent = "Ocean"

    fileprivate static var uiTestID: UUID? {
        #if DEBUG
        return ProcessInfo.processInfo.environment["LOTS_UI_TEST_LIBRARY"].flatMap(UUID.init(uuidString:))
        #else
        return nil
        #endif
    }

    private static var isEditorTestHost: Bool {
        #if DEBUG
        return uiTestID == nil && ProcessInfo.processInfo.environment["XCTestConfigurationFilePath"] != nil
        #else
        return false
        #endif
    }

    static var preferences: UserDefaults {
        guard let id = uiTestID, let defaults = UserDefaults(suiteName: "ui-tests." + id.uuidString) else { return .standard }
        return defaults
    }

    /// Clears settings that name notebooks or notes from a removed library.
    static func forgetLibraryChoices() {
        let defaults = preferences
        for key in defaults.dictionaryRepresentation().keys
        where ["capture.shareBook", "capture.quickBook", "library.mobile.space", "widgets.selectedNote"].contains(key)
            || key.hasPrefix("capture.space.") {
            defaults.removeObject(forKey: key)
        }
    }

    var body: some Scene {
        WindowGroup {
            Group {
                if Self.isEditorTestHost {
                    Color.clear
                } else if let store {
                    NotesWorkspace(store: store)
                } else if let openError {
                    ContentUnavailableView {
                        Label("Couldn’t open your notes", systemImage: "externaldrive.badge.exclamationmark")
                    } description: {
                        Text(openError)
                    } actions: {
                        Button("Try again") { openLibrary() }
                    }
                } else {
                    ProgressView("Opening notes…").task { openLibrary() }
                }
            }
            .defaultAppStorage(Self.preferences)
            .environmentObject(routes)
            .preferredColorScheme(appearance == "System" ? nil : (appearance == "Dark" ? .dark : .light))
            .tint(mobileAccent(accent))
            .onOpenURL { routes.receive($0) }
            .onReceive(CaptureQuickActions.shared.$pending) { event in
                if let event {
                    routes.receive(event.route.url)
                    CaptureQuickActions.shared.consume(event.id)
                }
            }
        }
    }

    @MainActor private func openLibrary() {
        do {
            if let id = Self.uiTestID {
                let root = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
                store = try LibraryStore(directory: root.appendingPathComponent("UITests", isDirectory: true).appendingPathComponent(id.uuidString, isDirectory: true))
            } else {
                store = try AttachmentMaintenance.sharedStore()
            }
            openError = nil
        }
        catch { openError = error.localizedDescription }
    }
}

/// Keeps the app running briefly after it leaves the screen, so an edit made
/// just before switching away does not wait for the next launch.
@MainActor
enum BackgroundUpload {
    private static var task = UIBackgroundTaskIdentifier.invalid

    static func begin(_ sync: JoplinSync) {
        guard task == .invalid, sync.isConnected else { return }
        var work: Task<Void, Never>?
        task = UIApplication.shared.beginBackgroundTask(withName: "Upload edits") {
            // iOS ends the app if this time runs out. Queued edits stay saved.
            MainActor.assumeIsolated { work?.cancel(); sync.cancelPass(); end() }
        }
        guard task != .invalid else { return }
        work = Task { @MainActor in
            await sync.uploadBeforeSuspension()
            if !Task.isCancelled { end() }
        }
    }
    private static func end() {
        guard task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }
}

@MainActor
enum AttachmentMaintenance {
    private static let identifier = "net.lotsofnotes.ios.attachment-cleanup"
    private static let lastSweepKey = "lastAttachmentCacheSweep"
    private static weak var current: LibraryStore?
    private static var running = false

    static func sharedStore() throws -> LibraryStore {
        if let current { return current }
        let store = try LibraryStore.openDefault()
        current = store
        return store
    }
    static func register() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier: identifier, using: .main) { task in
            let work = Task { @MainActor in
                do {
                    let store = try sharedStore()
                    schedule(for: store)
                    await sweepIfDue(store)
                    task.setTaskCompleted(success: !Task.isCancelled)
                } catch { task.setTaskCompleted(success: false) }
            }
            task.expirationHandler = { work.cancel() }
        }
    }
    static func schedule(for store: LibraryStore) {
        guard LotsOfNotesApp.uiTestID == nil, store.syncCursor(for: "mobile-account") != nil else { return }
        let request = BGAppRefreshTaskRequest(identifier: identifier)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 24 * 3600)
        try? BGTaskScheduler.shared.submit(request)
    }
    static func sweepIfDue(_ store: LibraryStore, active:JoplinSync? = nil) async {
        guard !running, !Task.isCancelled, LotsOfNotesApp.uiTestID == nil,
              store.syncCursor(for: "mobile-account") != nil else { return }
        if let last = UserDefaults.standard.object(forKey: lastSweepKey) as? Date,
           Date().timeIntervalSince(last) >= 0 && Date().timeIntervalSince(last) < 6 * 3600 { return }
        running = true
        defer { running = false }
        let checker = active ?? JoplinSync(store:store)
        await store.offloadUnusedAttachments(verify:checker.canRedownload)
        if !Task.isCancelled { UserDefaults.standard.set(Date(), forKey: lastSweepKey) }
    }
}

enum MobileAccent {
    static let names = ["Ocean", "Forest", "Plum", "Amber"]

    // The native controls and the embedded editor share the same color roles.
    static func rgb(_ name: String, dark: Bool, increasedContrast: Bool) -> Int {
        let palette: (light:Int, dark:Int, strongerLight:Int, strongerDark:Int)
        switch name {
        case "Forest": palette = (0x166E4D, 0x7AD7AB, 0x095236, 0xB2F9D7)
        case "Plum": palette = (0x864A92, 0xD7A7EC, 0x682B75, 0xF4D6FF)
        case "Amber": palette = (0x985309, 0xF9BE75, 0x743D03, 0xFFDCAB)
        case "Teal": palette = (0x0A5F65, 0x74D5DA, 0x064C51, 0xB5F3F6)
        case "Indigo": palette = (0x4546A8, 0xB3B6FF, 0x33348A, 0xDADCFF)
        case "Rose": palette = (0x98305A, 0xFFA9C6, 0x7F2347, 0xFFD5E3)
        case "Olive": palette = (0x535A10, 0xCBD47A, 0x434908, 0xE8EFB0)
        case "Mocha": palette = (0x6E462E, 0xDDB79E, 0x5A3822, 0xF5DCCB)
        default: palette = (0x1462AE, 0x8FC5FF, 0x084A87, 0xC5E3FF)
        }
        if increasedContrast { return dark ? palette.strongerDark : palette.strongerLight }
        return dark ? palette.dark : palette.light
    }
}

func mobileAccent(_ name: String) -> Color { Color(uiColor: mobileAccentColor(name)) }

// Menus tint symbols with the current accent, so a swatch has to carry its own color.
func mobileAccentSwatch(_ name: String) -> Image {
    // A half-filled circle marks a full theme.
    let symbol = MobileTheme.named(name) == nil ? "circle.fill" : "circle.righthalf.filled"
    let circle = UIImage(systemName: symbol) ?? UIImage()
    return Image(uiImage: circle.withTintColor(mobileAccentColor(name), renderingMode: .alwaysOriginal))
}

private func mobileAccentColor(_ name: String) -> UIColor {
    UIColor { traits in
        let rgb = MobileAccent.rgb(name, dark:traits.userInterfaceStyle == .dark,
                                   increasedContrast:traits.accessibilityContrast == .high)
        return UIColor(rgb: rgb)
    }
}

private struct NotesWorkspace: View {
    @ObservedObject var store: LibraryStore
    @StateObject private var sync: JoplinSync
    @StateObject private var privacy: MobilePrivacy
    @Environment(\.scenePhase) private var phase
    @State private var captureError: String?
    @AppStorage("appAccent") private var accent = "Ocean"
    @AppStorage("capture.shareBook") private var captureBook = ""
    @AppStorage("capture.retry") private var captureRetry = 0
    @AppStorage("capture.waiting") private var failedCaptures = 0
    @AppStorage("widgets.showTitles") private var widgetTitles = false
    @AppStorage("widgets.selectedNote") private var widgetSelection = ""

    init(store: LibraryStore) {
        self.store = store
        if LotsOfNotesApp.uiTestID == nil {
            _sync = StateObject(wrappedValue: JoplinSync(store: store))
        } else {
            _sync = StateObject(wrappedValue: JoplinSync(store: store, defaults: LotsOfNotesApp.preferences, readCredentials: { nil },
                writeCredentials: { _ in throw JoplinFault.message("Server access is disabled during UI testing.") },
                deleteCredentials: {}))
        }
        _privacy = StateObject(wrappedValue: MobilePrivacy(store: store, defaults: LotsOfNotesApp.preferences))
    }

    var body: some View {
        Group {
            if privacy.appLocked {
                ContentUnavailableView {
                    Label("Lots of Notes is locked", systemImage: "lock.fill")
                } description: {
                    if !privacy.message.isEmpty { Text(privacy.message) }
                } actions: {
                    Button("Unlock") { Task { _ = await privacy.unlock() } }
                        .buttonStyle(.borderedProminent).disabled(privacy.authenticating)
                }
            } else {
                LibraryView()
            }
        }
        .environmentObject(store)
        .environmentObject(sync)
        .environmentObject(privacy)
        .overlay {
            if phase != .active {
                ZStack { (MobileTheme.named(accent)?.color(.rail) ?? Color(uiColor: .systemBackground)); Image(systemName: "book.closed").font(.largeTitle).foregroundStyle(.secondary) }
                    .ignoresSafeArea().accessibilityHidden(true)
            }
        }
        .onChange(of: phase, initial: true) { _, next in
            if next == .background {
                captureError = nil
                sync.suspend()
                BackgroundUpload.begin(sync)
                privacy.relock()
                AttachmentMaintenance.schedule(for: store)
            }
            if next == .active && !privacy.appLocked { sync.resume(); importInbox() }
        }
        .task(id: phase) {
            guard phase == .active else { return }
            while !Task.isCancelled {
                await AttachmentMaintenance.sweepIfDue(store,active:sync)
                do { try await Task.sleep(for: .seconds(6 * 3600)) } catch { return }
            }
        }
        .onChange(of: privacy.appLocked) { _, locked in
            // The encryption key stays in memory so queued edits can upload. App
            // lock hides the library, whose notes are already readable on disk.
            if locked { captureError = nil; sync.suspend() }
            else if phase == .active { sync.resume(); importInbox() }
        }
        .onChange(of: store.notes, initial: true) { _, _ in refreshWidgets() }
        .onChange(of: widgetTitles) { _, _ in refreshWidgets() }
        .onChange(of: widgetSelection) { _, _ in refreshWidgets() }
        .onChange(of: privacy.appLockEnabled) { _, _ in refreshWidgets() }
        .onChange(of: captureBook, initial: true) { _, selected in
            if LotsOfNotesApp.uiTestID == nil {
                SharedCaptureInbox.hasCustomDestination = !selected.isEmpty
            }
        }
        .onChange(of: store.changeSequence) { _, _ in
            if phase == .active && !privacy.appLocked { sync.scheduleSync() }
        }
        .onChange(of:captureRetry) { _,_ in importInbox() }
        .alert("Shared items waiting", isPresented: Binding(get: {captureError != nil}, set: {if !$0 {captureError = nil}})) {
            Button("Retry") { captureError = nil; captureRetry += 1 }
            Button("Later",role:.cancel) { captureError = nil }
        } message: { Text(captureError ?? "") }
    }

    private func refreshWidgets() {
        guard LotsOfNotesApp.uiTestID == nil else { return }
        let snapshot: WidgetNotes
        if widgetTitles && !privacy.appLockEnabled {
            let eligible = store.eligibleWidgetNotes()
            func summary(_ note: LibraryNote, includeText: Bool) -> WidgetNote {
                WidgetNote(id: note.id, title: String((note.title.isEmpty ? "Untitled" : note.title).prefix(160)),
                           excerpt: includeText ? String(MobileNoteText.preview(note).prefix(260)) : "")
            }
            snapshot = WidgetNotes(list: eligible.prefix(4).map { summary($0, includeText: false) },
                                   selected: eligible.first { $0.id == widgetSelection }.map { summary($0, includeText: true) })
        } else { snapshot = privacy.appLockEnabled ? .locked : .empty }
        if (try? snapshot.writeIfChanged()) == true {
            WidgetCenter.shared.reloadTimelines(ofKind: "LotsRecentNotes")
            WidgetCenter.shared.reloadTimelines(ofKind: "LotsSelectedNote")
        }
    }

    private func importInbox() {
        guard !privacy.appLocked, !store.applicationLocked, LotsOfNotesApp.uiTestID == nil else { return }
        do {
            let captures = try SharedCaptureInbox.pending()
            guard !captures.isEmpty else { failedCaptures = 0; captureError = nil; return }
            failedCaptures = captures.count
            let target: String?
            if captureBook.isEmpty {
                target = nil // A shared capture always defaults to the private Personal Inbox.
            } else {
                guard let book = store.captureBooks().first(where:{ $0.id == captureBook }) else {
                    captureError = "Your capture notebook is unavailable. Choose a private notebook in Settings → Capture and retry."
                    return
                }
                target = book.id
            }
            let errors = store.drainCaptures(captures,notebookID:target) { try SharedCaptureInbox.acknowledge($0) }
            failedCaptures = errors.count
            if let message = errors.values.first {
                captureError = "\(failedCaptures) waiting. \(message) The original items are still saved for retry."
            } else {
                // A corrupted manifest can have been skipped alongside good items.
                failedCaptures = try SharedCaptureInbox.pending().count
                captureError = nil
            }
        } catch {
            failedCaptures = max(failedCaptures,1)
            captureError = error.localizedDescription
        }
    }
}
