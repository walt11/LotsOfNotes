import CryptoKit
import BackgroundTasks
import SwiftUI
import WidgetKit

@main
struct LotsOfNotesApp: App {
    @UIApplicationDelegateAdaptor(CaptureAppDelegate.self) private var appDelegate
    @StateObject private var routes = MobileRouteInbox()
    @State private var store: LibraryStore?
    @State private var openError: String?
    @State private var safeMode = false
    @State private var checkedDatabase = false
    @AppStorage("appAppearance") private var appearance = "System"
    @AppStorage("workspaceTheme") var workspaceTheme = WorkspaceTheme.classic
    @AppStorage("appAccent") private var accent = "Ocean"

    fileprivate static var uiTestID: UUID? {
        #if DEBUG
        return ProcessInfo.processInfo.environment["LOTS_UI_TEST_LIBRARY"].flatMap(UUID.init(uuidString:))
        #else
        return nil
        #endif
    }

    fileprivate static var isEditorTestHost: Bool {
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
        where ["capture.shareBook", "capture.quickBook", "library.mobile.space", "library.mobile.expandedBooks", "library.mobile.showBooks",
               "widgets.scope", "widgets.selectedNote", "widgets.additionalNotes"].contains(key)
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
                        Label(safeMode ? "Safe mode" : "Couldn’t open your notes", systemImage: "externaldrive.badge.exclamationmark")
                    } description: {
                        Text(openError)
                    } actions: {
                        if safeMode && !checkedDatabase {
                            Button("Check local database") {
                                do {
                                    try LibraryStore.openDefault().verifyDatabase()
                                    self.openError = "The database passed its integrity check. You can try opening normally."
                                } catch {
                                    self.openError = "The database could not be verified. Keep the app installed to preserve local changes. Check free space and restart the device."
                                }
                                checkedDatabase = true
                            }
                        }
                        Button(safeMode ? "Try normal startup" : "Try again") { openLibrary(override:true) }
                    }
                } else {
                    ProgressView("Opening notes…").task { openLibrary() }
                }
            }
            .defaultAppStorage(Self.preferences)
            .environmentObject(routes)
            .preferredColorScheme(appearance == "System" ? nil : (appearance == "Dark" ? .dark : .light))
            .fontDesign(workspaceTheme.design)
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

    #if DEBUG
    @MainActor private static func seedAttachment(in store: LibraryStore, photo: Bool) throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: root) }
        let file = root.appendingPathComponent(photo ? "Photo.png" : "Slides.xps")
        if photo {
            try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
            let renderer = UIGraphicsImageRenderer(size: CGSize(width: 320, height: 180))
            try renderer.pngData { context in
                UIColor.systemBlue.setFill()
                context.fill(CGRect(x: 0, y: 0, width: 320, height: 180))
            }.write(to: file)
        } else {
            let parts = root.appendingPathComponent("parts")
            try FileManager.default.createDirectory(at: parts, withIntermediateDirectories: true)
            func part(_ name: String, _ xml: String) throws {
                try Data(xml.utf8).write(to: parts.appendingPathComponent(name))
            }
            try part("Doc.fdseq", #"<FixedDocumentSequence><DocumentReference Source="Doc.fdoc"/></FixedDocumentSequence>"#)
            try part("Doc.fdoc", #"<FixedDocument><PageContent Source="1.fpage"/><PageContent Source="2.fpage"/></FixedDocument>"#)
            for page in 1...2 {
                try part("\(page).fpage", ##"<FixedPage Width="200" Height="100"><Path Fill="#336699" Data="M0,0 H200 V100 H0 Z"/></FixedPage>"##)
            }
            try CollectionArchive.compress(parts, to: file)
        }
        let book = try store.createNotebook(title: "Prints")
        let note = try store.createNote(notebookID: book.id, title: "Page controls")
        let item = try store.attachFile(file, to: note.id)
        let markup = photo ? #"<img src=":/\#(item.id)" alt="Photo">"# : #"<a href=":/\#(item.id)">Slides.xps</a>"#
        try store.saveNote(id: note.id, title: note.title,
            body: "<p>\(markup)</p><p>Editable text</p>",
            expectedUpdatedAt: note.updatedAt, markupLanguage: 2)
    }
    #endif

    @MainActor private func openLibrary(override:Bool = false) {
        do {
            if let id = Self.uiTestID {
                let root = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
                store = try LibraryStore(directory: root.appendingPathComponent("UITests", isDirectory: true).appendingPathComponent(id.uuidString, isDirectory: true))
                #if DEBUG
                let photo = ProcessInfo.processInfo.arguments.contains("-testPhotoAttachment")
                if photo || ProcessInfo.processInfo.arguments.contains("-testPagedAttachment"), let store {
                    try Self.seedAttachment(in: store, photo: photo)
                }
                #endif
            } else {
                if !override, LaunchHealth.requiresRecovery {
                    safeMode = true
                    openError = LaunchHealth.updateInProgress
                        ? "This update has not opened successfully. Sync and cleanup are paused. Keep the app installed. iOS manages app versions through the App Store or TestFlight."
                        : "Startup was interrupted twice. Sync and cleanup are paused. You can check the database before opening your notes."
                    return
                }
                LaunchHealth.begin()
                safeMode = false
                let library = try AttachmentMaintenance.sharedStore()
                if LaunchHealth.updateInProgress && !library.data.items.isEmpty {
                    try LaunchHealth.snapshotBeforeUpgrade(library)
                }
                store = library
                Task { @MainActor in
                    try? await Task.sleep(for:.seconds(8))
                    LaunchHealth.succeeded()
                }
            }
            openError = nil
        }
        catch {
            if Self.uiTestID == nil { LaunchHealth.failed() }
            openError = error.localizedDescription
        }
    }
}

// This marker covers only startup. Suspension or termination later in a
// session must never trigger safe mode. No automatic downgrade or destructive
// data restoration is attempted on a failed launch.
@MainActor enum LaunchHealth {
    static var defaults = UserDefaults.standard
    private static let key = "launch.incomplete"
    private static let knownBuild = "launch.workingBuild"
    private static let version = Bundle.main.object(forInfoDictionaryKey:"CFBundleVersion") as? String ?? ""
    private static var starting = false
    static var requiresRecovery:Bool { !starting && defaults.integer(forKey:key) >= 2 }
    static var updateInProgress:Bool {
        guard let working = defaults.string(forKey:knownBuild) else { return false }
        return working != version
    }
    static func snapshotBeforeUpgrade(_ store:LibraryStore) throws {
        let marker = "launch.snapshotBuild"
        guard defaults.string(forKey:marker) != version else { return }
        try store.makeRecoverySnapshot()
        defaults.set(version,forKey:marker)
    }
    static func begin() {
        guard !starting else { return }
        starting = true
        defaults.set(min(3,defaults.integer(forKey:key)+1),forKey:key)
    }
    static func failed() { starting = false }
    static func succeeded() {
        guard starting else { return }
        defaults.set(version,forKey:knownBuild)
        defaults.removeObject(forKey:key)
        starting = false
    }
}

/// Keeps the app running briefly after it leaves the screen, so an edit made
/// just before switching away does not wait for the next launch.
@MainActor
enum BackgroundUpload {
    private static var task = UIBackgroundTaskIdentifier.invalid

    private static var generation = UUID()
    private static var work: Task<Void, Never>?

    static func begin(_ sync: JoplinSync) {
        guard task == .invalid, sync.needsHandoff else { return }
        let owner = UUID()
        generation = owner
        let inherited = sync.passID
        task = UIApplication.shared.beginBackgroundTask(withName: "Upload edits") {
            // iOS ends the app if this time runs out. Queued edits stay saved.
            MainActor.assumeIsolated {
                guard generation == owner, task != .invalid else { return }
                work?.cancel()
                if let inherited { sync.expireBackgroundPass(inherited) }
                sync.expireBackgroundPass(owner)
                end()
            }
        }
        guard task != .invalid else { return }
        work = Task { @MainActor in
            guard generation == owner, !Task.isCancelled else { return }
            await sync.uploadBeforeSuspension(owner:owner)
            if !Task.isCancelled, generation == owner { end() }
        }
    }
    static func returnToForeground() {
        // Retire the previous waiter, leaving the owned sync task running.
        // It must not wake up on a later trip to the background.
        generation = UUID()
        work?.cancel()
        end()
    }
    private static func end() {
        guard task != .invalid else { return }
        work = nil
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
        guard !LaunchHealth.requiresRecovery else { throw LibraryError.unavailable }
        if let current { return current }
        let store = try LibraryStore.openDefault()
        current = store
        return store
    }
    private static let syncID = "net.lotsofnotes.ios.server-sync"
    private static weak var engine: JoplinSync?

    static func sharedEngine(_ store: LibraryStore) -> JoplinSync {
        if let engine, engine.store === store { return engine }
        let sync = JoplinSync(store:store)
        engine = sync
        return sync
    }

    static func scheduleSync(_ sync: JoplinSync) {
        guard LotsOfNotesApp.uiTestID == nil, !LotsOfNotesApp.isEditorTestHost else { return }
        guard sync.canSchedule else {
            BGTaskScheduler.shared.cancel(taskRequestWithIdentifier:syncID)
            return
        }
        let request = BGProcessingTaskRequest(identifier:syncID)
        request.requiresNetworkConnectivity = true
        request.requiresExternalPower = false
        // Don't request a minute-by-minute retry of a refused upload.
        let urgent = sync.isSyncing || (sync.needsHandoff && sync.lastError == nil)
        request.earliestBeginDate = Date(timeIntervalSinceNow:urgent ? 60 : 1800)
        do { try BGTaskScheduler.shared.submit(request) }
        catch { print("iOS background sync scheduling unavailable") }
    }

    static func register() {
        BGTaskScheduler.shared.register(forTaskWithIdentifier:syncID, using:.main) { task in
            let owner = UUID()
            let work = Task { @MainActor in
                var success = false
                defer { task.setTaskCompleted(success:success && !Task.isCancelled) }
                guard !Task.isCancelled, LotsOfNotesApp.uiTestID == nil, !LotsOfNotesApp.isEditorTestHost,
                      UIApplication.shared.applicationState == .background else { return }
                // The existing database and device-only Keychain item use
                // after-first-unlock protection. Never create a cold library
                // when the saved account is unavailable.
                guard engine != nil || JoplinKeychain.load() != nil else { return }
                do {
                    let store = try sharedStore()
                    guard store.syncCursor(for:"mobile-account") != nil else { return }
                    let sync = sharedEngine(store)
                    defer { scheduleSync(sync) }
                    try await sync.scheduledRefresh(id:owner, conservingPower:ProcessInfo.processInfo.isLowPowerModeEnabled)
                    success = true
                } catch { return }
            }
            task.expirationHandler = {
                work.cancel()
                Task { @MainActor in engine?.expireBackgroundPass(owner) }
            }
        }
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
        if !Task.isCancelled, !ProcessInfo.processInfo.isLowPowerModeEnabled, !store.applicationLocked,
           !checker.isSyncing {
            _ = try? await checker.checkCachedAttachments(limit:8)
        }
        if !Task.isCancelled { UserDefaults.standard.set(Date(), forKey: lastSweepKey) }
    }
}

enum MobileAccent {
    // The native controls and the embedded editor share the same color roles.
    static func rgb(_ name: String, dark: Bool, increasedContrast: Bool) -> Int {
        let palette: (light:Int, dark:Int, strongerLight:Int, strongerDark:Int)
        switch name {
        case "Forest": palette = (0x166E4D, 0x7AD7AB, 0x095236, 0xB2F9D7)
        case "Plum": palette = (0x864A92, 0xD7A7EC, 0x682B75, 0xF4D6FF)
        case "Amber": palette = (0x985309, 0xF9BE75, 0x743D03, 0xFFDCAB)
        default: palette = (0x1462AE, 0x8FC5FF, 0x084A87, 0xC5E3FF)
        }
        if increasedContrast { return dark ? palette.strongerDark : palette.strongerLight }
        return dark ? palette.dark : palette.light
    }
}

func mobileAccent(_ name: String) -> Color {
    Color(uiColor: UIColor { traits in
        let rgb = MobileAccent.rgb(name, dark:traits.userInterfaceStyle == .dark,
                                   increasedContrast:traits.accessibilityContrast == .high)
        return UIColor(red:CGFloat((rgb >> 16) & 255) / 255, green:CGFloat((rgb >> 8) & 255) / 255,
                       blue:CGFloat(rgb & 255) / 255, alpha:1)
    })
}

private struct NotesWorkspace: View {
    @ObservedObject var store: LibraryStore
    @StateObject private var sync: JoplinSync
    @StateObject private var privacy: MobilePrivacy
    @Environment(\.scenePhase) private var phase
    @State private var captureError: String?
    @AppStorage("capture.shareBook") private var captureBook = ""
    @AppStorage("capture.retry") private var captureRetry = 0
    @AppStorage("capture.waiting") private var failedCaptures = 0
    @AppStorage("widgets.showTitles") private var widgetTitles = false
    @AppStorage("widgets.scope") private var widgetScope = "all"
    @AppStorage("widgets.additionalNotes") private var widgetAdditional = ""
    @AppStorage("widgets.selectedNote") private var widgetSelection = ""

    init(store: LibraryStore) {
        self.store = store
        if LotsOfNotesApp.uiTestID == nil {
            _sync = StateObject(wrappedValue: AttachmentMaintenance.sharedEngine(store))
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
                    Label("LotsOfNotes is locked", systemImage: "lock.fill")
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
                ZStack { Color(uiColor: .systemBackground); Image(systemName: "book.closed").font(.largeTitle).foregroundStyle(.secondary) }
                    .ignoresSafeArea().accessibilityHidden(true)
            }
        }
        .onChange(of: phase, initial: true) { _, next in
            if next == .background {
                // Notes are open, so leaving early is a normal exit, not a failed launch.
                LaunchHealth.succeeded()
                captureError = nil
                sync.suspend()
                BackgroundUpload.begin(sync)
                AttachmentMaintenance.scheduleSync(sync)
                privacy.relock()
                AttachmentMaintenance.schedule(for: store)
            }
            if next == .active {
                BackgroundUpload.returnToForeground()
                // Catch up if iOS suspended the app during the unlock notification.
                refreshWidgets(recovering: true)
                if !privacy.appLocked { sync.resume(); importInbox() }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.protectedDataDidBecomeAvailableNotification)) { _ in
            refreshWidgets(recovering: true)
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
        .onChange(of: store.notebooks) { _, _ in refreshWidgets() }
        .onChange(of: widgetAdditional) { _, _ in refreshWidgets() }
        .onChange(of: widgetTitles) { _, _ in refreshWidgets() }
        .onChange(of: widgetScope) { _, _ in refreshWidgets() }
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

    private func refreshWidgets(recovering: Bool = false) {
        guard LotsOfNotesApp.uiTestID == nil else { return }
        guard !recovering || UIApplication.shared.isProtectedDataAvailable else { return }
        WidgetTaskHandler.refresh(store: store, recovering: recovering)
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

@MainActor
enum WidgetTaskHandler {
    static func run(_ intent: SetWidgetTask) throws {
        guard LotsOfNotesApp.uiTestID == nil, !LotsOfNotesApp.isEditorTestHost else { throw LibraryError.unavailable }
        let store = try AttachmentMaintenance.sharedStore()
        defer { refresh(store: store) }
        try apply(intent, store: store, defaults: .standard)
    }

    static func revision(_ note: LibraryNote) -> String {
        let digest = SHA256.hash(data: Data(note.body.utf8))
        return "\(note.updatedAt):\(note.markupLanguage):" + Data(digest).base64EncodedString()
    }

    static func apply(_ intent: SetWidgetTask, store: LibraryStore, defaults: UserDefaults) throws {
        let id = intent.noteID
        guard defaults.bool(forKey: "widgets.showTitles"), !defaults.bool(forKey: "mobile.appLockEnabled"),
              !store.applicationLocked, store.canRead(noteID: id),
              defaults.string(forKey: "widgets.selectedNote") == id ||
                (defaults.string(forKey: "widgets.additionalNotes") ?? "").split(separator: ",").contains(Substring(id)),
              let note = store.eligibleWidgetNotes().first(where: { $0.id == id }),
              !note.readOnly, store.data.settings.sourceDrafts?[id] == nil else { throw LibraryError.unavailable }
        guard revision(note) == intent.revision else { throw LibraryError.stale }

        var completed: [Int] = [], tasks: [Int] = []
        let before = MobileNoteText.widgetPreview(note, completed: &completed, tasks: &tasks)
        guard let index = tasks.firstIndex(of: intent.line),
              completed.contains(intent.line) != intent.checked else { throw LibraryError.stale }
        let rows = MobileNoteText.checklistMarkers(note, includeCompleted: true).filter { !$0.native }
        guard rows.indices.contains(index) else { throw LibraryError.stale }
        let row = rows[index]
        var changed = note
        changed.body = (note.body as NSString).replacingCharacters(in: row.marker, with: row.replacement)

        // A Markdown renderer can omit a source marker or generate extra rows.
        // Prove the edit flips only the requested visible checkbox before saving.
        var expected = String(before.characters).components(separatedBy: "\n")
        let old = intent.checked ? "☐" : "☑"
        guard expected.indices.contains(intent.line), expected[intent.line].hasPrefix(old) else { throw LibraryError.stale }
        expected[intent.line] = (intent.checked ? "☑" : "☐") + expected[intent.line].dropFirst()
        guard String(MobileNoteText.widgetPreview(changed).characters) == expected.joined(separator: "\n") else {
            throw LibraryError.stale
        }
        try store.saveNote(id: id, title: note.title, body: changed.body, expectedUpdatedAt: note.updatedAt)
    }

    static func refresh(store: LibraryStore, recovering: Bool = false) {
        let defaults = LotsOfNotesApp.preferences
        let widgetTitles = defaults.bool(forKey: "widgets.showTitles")
        let widgetSelection = defaults.string(forKey: "widgets.selectedNote") ?? ""
        let widgetAdditional = defaults.string(forKey: "widgets.additionalNotes") ?? ""
        let widgetScope = defaults.string(forKey: "widgets.scope") ?? "all"
        let locked = defaults.bool(forKey: "mobile.appLockEnabled") || store.applicationLocked
        let snapshot: WidgetNotes
        if widgetTitles && !locked {
            let eligible = store.eligibleWidgetNotes()
            func summary(_ note: LibraryNote, includeText: Bool) -> WidgetNote {
                var completed: [Int] = [], tasks: [Int] = []
                var spans: [WidgetSpan] = []
                let preview = includeText ? MobileNoteText.widgetPreview(note, completed: &completed, tasks: &tasks, spans: &spans) : nil
                let interactive = !tasks.isEmpty && !note.readOnly && store.data.settings.sourceDrafts?[note.id] == nil
                let title = note.title.trimmingCharacters(in: .whitespacesAndNewlines)
                return WidgetNote(id: note.id, title: String((title.isEmpty ? "Untitled" : title).prefix(160)),
                                  excerpt: preview.map { String($0.characters.prefix(220)) } ?? "", formatted: preview,
                                  edited: includeText ? Date(timeIntervalSince1970: Double(note.updatedAt) / 1000) : nil,
                                  completedLines: completed.isEmpty ? nil : completed,
                                  taskLines: interactive ? tasks : nil,
                                  revision: interactive ? revision(note) : nil, spans: spans.isEmpty ? nil : spans)
            }
            let scoped = eligible.filter { note in
                note.matchesWidgetScope(widgetScope) { store.isProtected(notebookID:$0) }
            }
            let allowed = Set(widgetAdditional.split(separator: ",").map(String.init))
            let extra = eligible.filter { $0.id != widgetSelection && allowed.contains($0.id) }
                .map { summary($0, includeText: true) }
            snapshot = WidgetNotes(list: scoped.prefix(4).map { summary($0, includeText: false) },
                                   selected: eligible.first { $0.id == widgetSelection }.map { summary($0, includeText: true) },
                                   additional: extra.isEmpty ? nil : extra)
        } else { snapshot = locked ? .locked : .empty }
        publish(recovering: recovering && widgetTitles, write: { try snapshot.writeIfChanged() }) {
            WidgetCenter.shared.reloadTimelines(ofKind: $0)
        }
    }

    static func publish(recovering: Bool, write: () throws -> Bool, reload: (String) -> Void) {
        // The extension may be displaying a failed read even when the snapshot
        // bytes never changed. Retry the write before requesting fresh timelines.
        guard let changed = try? write(), changed || recovering else { return }
        reload("LotsRecentNotes")
        reload("LotsSelectedNote")
    }
}
