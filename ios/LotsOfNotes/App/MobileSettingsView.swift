import SwiftUI

enum WritingFonts {
    static let defaultFamily = "Arial"
    static let defaultSize = 14.0
    static let defaultLeading = 1.0
    static let defaultParagraph = 0.5
    static let presets = ["System","Serif","Monospaced"]
    static var families: [String] {
        Array(Set(UIFont.familyNames)).filter { !$0.hasPrefix(".") && !presets.contains($0) }
            .sorted { $0.localizedStandardCompare($1) == .orderedAscending }
    }
    static func preview(_ name: String, size: CGFloat) -> Font {
        switch name {
        case "System": return .system(size:size)
        case "Serif": return .custom("Georgia",size:size)
        case "Monospaced": return .system(size:size,design:.monospaced)
        default: return Font(UIFont(descriptor:UIFontDescriptor(fontAttributes:[.family:name]),size:size))
        }
    }
}

private struct WritingFontPicker: View {
    @Environment(\.dismiss) private var dismiss
    @Binding var selection: String
    @State private var search = ""
    @State private var names = WritingFonts.families

    // Keep the chosen family beside the defaults on reopen, even in a long catalog.
    private var visibleFonts: [String] {
        var result = WritingFonts.presets
        if !result.contains(selection) && !selection.isEmpty { result.append(selection) }
        result += names.filter { $0 != selection }
        return search.isEmpty ? result : result.filter { $0.localizedCaseInsensitiveContains(search) }
    }

    var body: some View {
        List(visibleFonts,id:\.self) { name in
            Button {
                selection = name
                dismiss()
            } label: {
                HStack {
                    VStack(alignment:.leading) {
                        Text(name).foregroundStyle(.primary)
                        if selection == name && !WritingFonts.presets.contains(name) && !names.contains(name) {
                            Text("Unavailable on this device").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    Spacer()
                    Text("Aa").font(WritingFonts.preview(name,size:20)).accessibilityHidden(true)
                    if selection == name { Image(systemName:"checkmark") }
                }
            }.accessibilityIdentifier("font." + name)
            .accessibilityAddTraits(selection == name ? .isSelected : [])
        }
        .navigationTitle("Font")
        .searchable(text:$search, prompt:"Search fonts")
        .onReceive(NotificationCenter.default.publisher(for:UIApplication.didBecomeActiveNotification)) { _ in
            names = WritingFonts.families
        }
    }
}

struct MobileSettingsView: View {
    @EnvironmentObject private var sync: JoplinSync
    @EnvironmentObject private var privacy: MobilePrivacy
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: LibraryStore
    @AppStorage("wifiOnlyAttachments") private var wifiOnly = false
    @AppStorage("cacheRetentionDays") private var retention = 7
    @State private var storage = ""
    @State private var upcoming = ""
    @AppStorage("downloadAttachmentsOnNoteOpen") private var autoDownloads = true
    @AppStorage("appAppearance") private var appearance = "System"
    @AppStorage("notebookTree") var notebookTree = NotebookTreeStyle.classic
    @AppStorage("workspaceTheme") var workspaceTheme = WorkspaceTheme.classic
    @AppStorage("appAccent") private var accent = "Ocean"
    @AppStorage("editorFontSize") private var size = WritingFonts.defaultSize
    @AppStorage("editorFontStyle") private var font = WritingFonts.defaultFamily
    @AppStorage("editorLineHeight") private var spacing = WritingFonts.defaultLeading
    @AppStorage("editorParagraphSpacing") private var paragraph = WritingFonts.defaultParagraph
    @AppStorage("editorLineWidth") private var lineWidth = "Full"

    @State private var undoDefaults: (() -> Void)?
    @State private var resetID = UUID()
    private func rememberReset(_ restore: @escaping () -> Void) {
        resetID = UUID()
        undoDefaults = restore
    }
    var body: some View {
        NavigationStack {
            Form {
                Section("Appearance") {
                    Picker("Theme", selection: $workspaceTheme) {
                        ForEach(WorkspaceTheme.allCases, id: \.self) { theme in
                            Label(theme.rawValue.capitalized, systemImage:theme.symbol).tag(theme)
                        }
                    }.accessibilityIdentifier("settings.theme")
                        .accessibilityValue(workspaceTheme.rawValue.capitalized)
                    Picker("Notebook tree", selection: $notebookTree) {
                        ForEach(NotebookTreeStyle.allCases,id: \.self) { style in
                            Text(style.rawValue).tag(style)
                        }
                    }.accessibilityIdentifier("settings.tree")
                        .accessibilityValue(notebookTree.rawValue)
                    Picker("Brightness", selection: $appearance) { ForEach(["System","Light","Dark"], id: \.self) { Text($0) } }
                    Picker("Accent", selection: $accent) {
                        ForEach(["Ocean","Forest","Plum","Amber"], id: \.self) { name in
                            Label { Text(name) } icon: { Image(systemName: "circle.fill").foregroundStyle(mobileAccent(name)) }.tag(name)
                        }
                    }
                    HStack {
                        Label("Trips",systemImage:workspaceTheme.symbol)
                        Image(systemName:"chevron.right").font(.caption)
                        Label("Hiking",systemImage:notebookTree == .minimal ? "folder" : "folder.fill")
                            .foregroundStyle(notebookTree.tint(family:1,accent:.accentColor))
                    }.fontDesign(workspaceTheme.design).frame(minHeight:notebookTree.height)
                    Button("Restore appearance defaults") {
                        rememberReset { [appearance, accent, workspaceTheme, notebookTree] in
                            self.appearance = appearance; self.accent = accent
                            self.workspaceTheme = workspaceTheme; self.notebookTree = notebookTree
                        }
                        appearance = "System"; accent = "Ocean"; workspaceTheme = .classic; notebookTree = .classic
                    }
                    Text("Resets theme, notebook tree, brightness and accent.").font(.caption).foregroundStyle(.secondary)
                }
                Section("Sync") {
                    NavigationLink { RecoveryPanel() } label: {
                        Label("Sync and recovery",systemImage:"arrow.clockwise.icloud")
                        if store.syncIssues > 0 { Text("\(store.syncIssues)").foregroundStyle(.orange) }
                    }
                    NavigationLink {
                        ServerSettingsView()
                    } label: {
                        Label(sync.isConnected ? "Joplin Server" : "Connect to Joplin Server", systemImage: "arrow.triangle.2.circlepath")
                    }
                }
                if sync.isConnected {
                    Section("Sharing") {
                        NavigationLink { InvitationsView() } label: { Label("Notebook invitations", systemImage: "envelope") }
                    }
                }
                Section("Writing") {
                    NavigationLink { WritingFontPicker(selection:$font) } label: { LabeledContent("Font",value:font) }
                        .accessibilityIdentifier("settings.font").accessibilityValue(font)
                    Stepper("Text size · \(Int(size)) px", value: $size, in: 12...30)
                    Picker("Line spacing", selection: $spacing) {
                        Text("Single (1×)").tag(1.0); Text("Compact").tag(1.3); Text("Regular").tag(1.55); Text("Relaxed").tag(1.85)
                    }
                    Stepper("Paragraph spacing · \(paragraph.formatted(.number.precision(.fractionLength(0...2)))) em",
                            value: $paragraph, in: 0...1.2, step: 0.05)
                    Picker("Line width", selection: $lineWidth) { Text("Full").tag("Full"); Text("Comfortable").tag("Comfortable") }
                    VStack(alignment:.leading,spacing:paragraph * size) {
                        Text("Field notes")
                        Text("Observations from the trail")
                    }
                        .font(WritingFonts.preview(font,size:size))
                        .lineSpacing(max(0,(spacing - 1.2) * size))
                        .frame(maxWidth:lineWidth == "Full" ? .infinity : 300,alignment:.leading)
                    Button("Restore writing defaults") {
                        rememberReset { [size, font, spacing, paragraph, lineWidth] in
                            self.size = size; self.font = font; self.spacing = spacing; self.paragraph = paragraph; self.lineWidth = lineWidth
                        }
                        size = WritingFonts.defaultSize; font = WritingFonts.defaultFamily
                        spacing = WritingFonts.defaultLeading; paragraph = WritingFonts.defaultParagraph
                        lineWidth = "Full"
                    }
                    Text("Resets font, text size, line spacing, paragraph spacing and width.").font(.caption).foregroundStyle(.secondary)
                }
                Section {
                    Toggle("Require device authentication", isOn: Binding(get: {privacy.appLockEnabled}, set: { choice in
                        Task { await privacy.setAppLock(choice) }
                    })).disabled(privacy.authenticating)
                    if privacy.appLockEnabled {
                        Button("Lock now", systemImage: "lock.fill") { dismiss(); privacy.relock() }
                    }
                    NavigationLink("Privacy Policy") { PrivacyPolicyView() }
                    if !privacy.message.isEmpty { Text(privacy.message).foregroundStyle(.secondary) }
                } header: { Text("Privacy") } footer: {
                    Text("Unlock with Face ID, Touch ID, or your device passcode when you return to the app.")
                }
                Section("Home Screen") {
                    NavigationLink("Capture") { CapturePreferences() }
                    NavigationLink("Widgets") { WidgetPrivacySettings() }
                }
                DisclosureGroup("Downloads and storage") {
                    Toggle("Download when opening a note", isOn: $autoDownloads)
                    Toggle("Wi-Fi only for attachments",isOn:$wifiOnly)
                    Stepper("Keep for \(retention) days",value:$retention,in:1...90)
                    Button("Show next files due for verification") {
                        let files = store.cacheSchedule()
                        upcoming = files.isEmpty ? "No eligible downloads" :
                          files.prefix(5).map { $0.name + " · " + $0.date.formatted() }.joined(separator:"\n")
                    }
                    if !upcoming.isEmpty { Text(upcoming).font(.caption) }
                    Button("Check storage and clean expired files") {
                        upcoming = ""
                        Task {
                            let count = await store.offloadUnusedAttachments(verify:sync.canRedownload)
                            let files = (try? FileManager.default.contentsOfDirectory(at:store.resourceDirectory,includingPropertiesForKeys:[.fileSizeKey])) ?? []
                            let bytes = files.reduce(0) { $0 + ((try? $1.resourceValues(forKeys:[.fileSizeKey]).fileSize) ?? 0) }
                            storage = "\(count) removed · " + ByteCountFormatter.string(fromByteCount:Int64(bytes),countStyle:.file)
                        }
                    }
                    if !storage.isEmpty { Text(storage) }
                    if let last = UserDefaults.standard.object(forKey:"lastAttachmentCacheSweep") as? Date { Text("Last automatic check " + last.formatted()).font(.caption) }
                    Text("Cleanup removes local copies of verified downloads. The originals stay on the server.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            .workspaceSurface(workspaceTheme)
            .safeAreaInset(edge:.bottom) {
                if let undoDefaults {
                    HStack {
                        Text("Defaults restored")
                        Spacer()
                        Button("Undo") { undoDefaults(); self.undoDefaults = nil }
                    }.padding().background(.regularMaterial)
                    .task(id: resetID) {
                        do { try await Task.sleep(for:.seconds(12)) } catch { return }
                        self.undoDefaults = nil
                    }
                }
            }
            .navigationTitle("Settings")
            .onChange(of: retention) { _,_ in upcoming = "" }
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
        }
    }
}

private struct PrivacyPolicyView: View {
    private static let sections: [[String]] = {
        guard let file = Bundle.main.url(forResource:"privacy-policy",withExtension:"txt"),
              let policy = try? String(contentsOf:file,encoding:.utf8) else { return [] }
        return policy.trimmingCharacters(in:.whitespacesAndNewlines).components(separatedBy:"\n\n")
            .map { $0.components(separatedBy:"\n") }
    }()

    var body: some View {
        ScrollView {
            VStack(alignment:.leading,spacing:20) {
                if Self.sections.isEmpty {
                    Text("The offline policy is unavailable. Open the public version below.")
                }
                ForEach(Self.sections.indices,id:\.self) { index in
                    let section = Self.sections[index]
                    VStack(alignment:.leading,spacing:6) {
                        if index > 0 {
                            Text(section[0]).font(.headline).accessibilityAddTraits(.isHeader)
                        }
                        Text(section.dropFirst().joined(separator:"\n"))
                            .foregroundStyle(index == 0 ? Color.secondary : Color.primary)
                            .textSelection(.enabled)
                    }
                }
                Divider()
                Link("View public privacy policy",destination:URL(string:"https://walt11.github.io/LotsOfNotes/privacy/")!)
                Link("Contact through GitHub",destination:URL(string:"https://github.com/walt11/LotsOfNotes/issues")!)
            }.frame(maxWidth:.infinity,alignment:.leading).padding()
        }.navigationTitle("Privacy Policy").navigationBarTitleDisplayMode(.inline)
    }
}

private struct ServerSettingsView: View {
    @EnvironmentObject private var sync: JoplinSync
    @EnvironmentObject private var store: LibraryStore
    @EnvironmentObject private var privacy: MobilePrivacy
    @State private var confirmSignOut = false
    @State private var confirmRemoval = false
    @State private var masterPassword = ""
    @State private var renewSession = false
    @State private var remember = false
    @State private var address = ""
    @State private var email = ""
    @State private var password = ""
    @State private var working = false
    @State private var message = ""

    var body: some View {
        Form {
            if sync.isConnected {
                Section("Account") {
                    NavigationLink("Sync and recovery") { RecoveryPanel() }
                    LabeledContent("Server", value: sync.serverURL)
                    LabeledContent("Email", value: sync.email)
                    if sync.automaticSignIn {
                        Button("Turn off automatic sign-in") {
                            run { try sync.forgetSignIn(); remember = false }
                        }.disabled(working || sync.isSyncing)
                    } else if !renewSession {
                        Text("To enable automatic sign-in, sign in again and choose Remember on this device.").font(.footnote)
                    }
                    Button("Sign in again") {
                        remember = sync.automaticSignIn
                        address = sync.serverURL
                        email = sync.email
                        renewSession = true
                    }
                    Button("Sign out") { confirmSignOut = true }.disabled(working)
                }
            }
            if !sync.isConnected || renewSession {
                Section("Compatibility") {
                    Text("Use HTTPS. If the server omits version headers, this device compares the server copy before and after each update. Avoid editing the same note simultaneously on two devices.")
                    Text("Personal sync supports native Joplin encryption keys. Use Joplin for legacy keys and encrypted shares. Note history stays on this device.")
                }
                Section("Server account") {
                    TextField("Server address", text: $address).textContentType(.URL).keyboardType(.URL)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    TextField("Email", text: $email).textContentType(.username).keyboardType(.emailAddress)
                        .textInputAutocapitalization(.never).autocorrectionDisabled()
                    SecureField("Password", text: $password).textContentType(.password)
                    Toggle("Remember on this device",isOn:$remember)
                    Text("Allows automatic sign-in if your session expires. The server password stays in this device’s Keychain until you turn it off or sign out. The encryption password is never saved here.").font(.footnote)
                    Button("Connect") {
                        run {
                            let secret = password
                            password = ""
                            try await sync.connect(serverURL: address.trimmingCharacters(in: .whitespacesAndNewlines),
                                                   email: email.trimmingCharacters(in: .whitespacesAndNewlines),
                                                   password: secret, remember: remember)
                            renewSession = false
                        }
                    }.disabled(working || address.isEmpty || email.isEmpty || password.isEmpty)
                }
            }
            if sync.encryptionEnabled {
                Section("End-to-end encryption") {
                    if sync.requiresEncryptionPassword {
                        SecureField("Joplin master password", text: $masterPassword).textContentType(.password)
                        Button("Unlock encrypted sync") {
                            run {
                                let secret = masterPassword
                                masterPassword = ""
                                try await sync.unlockEncryption(password: secret)
                            }
                        }.disabled(masterPassword.isEmpty || working)
                    } else {
                        Button("Lock encryption keys") { sync.lockEncryption() }
                    }
                }
            }
            if sync.hasLinkedAccount {
                Section {
                    Button("Remove notes and sign out", role: .destructive) { confirmRemoval = true }.disabled(working)
                } header: { Text("Switch accounts") } footer: {
                    Text("The notes on this device belong to one Joplin account. Remove them before connecting a different one. Notes already on your server are not affected.")
                }
            }
            Section {
                if sync.isConnected {
                    Button("Sync now", systemImage: "arrow.triangle.2.circlepath") { run { try await sync.sync() } }
                        .disabled(working || sync.isSyncing)
                }
                if working || sync.isSyncing { ProgressView() }
                Text(sync.recoverySummary).foregroundStyle(.secondary)
                if !message.isEmpty {
                    Text(message).foregroundStyle(.red).accessibilityLabel("Account error. " + message)
                } else if let reason = sync.lastError, !sync.isSyncing && reason != sync.recoverySummary {
                    Text(reason).foregroundStyle(.red).accessibilityLabel("Sync error. " + reason)
                }
            } footer: {
                Text("Notes are saved on this device. A connected account checks for changes while the app is open.")
            }
        }
        .navigationTitle("Sync settings")
        .onAppear {
            if sync.needsSignIn {
                address = sync.serverURL
                email = sync.email
                remember = sync.automaticSignIn
                renewSession = true
            }
        }.navigationBarTitleDisplayMode(.inline)
        .alert("Sign out?", isPresented: $confirmSignOut) {
            Button("Sign out") { run { try await sync.signOut(removingLibrary: false); renewSession = false } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Your notes stay on this device. " + (store.waitingCount > 0 ? waitingText + " until you sign in again. " : "") +
                 "Only the same account can reconnect to them.")
        }
        .alert("Remove all notes from this device?", isPresented: $confirmRemoval) {
            Button("Remove notes", role: .destructive) {
                run {
                    // Deleting protected notes needs the same approval as reading them.
                    if privacy.appLockEnabled || store.hasProtectedItems {
                        guard await privacy.unlock() else { throw JoplinFault.message("Authenticate to remove notes from this device.") }
                    }
                    try await sync.signOut(removingLibrary: true)
                    MobileBookCovers.eraseAll()
                    LotsOfNotesApp.forgetLibraryChoices()
                    renewSession = false
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text((store.waitingCount > 0 ? waitingText + " and will be lost. " : "") +
                 (store.syncIssues > 0 ? "Local conflict copies will be lost. " : "") +
                 "Note history and Markdown drafts exist only on this device and will also be deleted. This cannot be undone.")
        }
    }

    private var waitingText: String {
        store.waitingCount == 1 ? "1 change has not uploaded" : "\(store.waitingCount) changes have not uploaded"
    }

    private func run(_ operation: @escaping @MainActor () async throws -> Void) {
        working = true; message = ""
        Task { @MainActor in
            defer { working = false }
            do { try await operation() } catch {
                if sync.lastError != error.localizedDescription { message = error.localizedDescription }
            }
        }
    }
}

struct InvitationsView: View {
    @EnvironmentObject private var sync: JoplinSync
    @State private var working = false
    @State private var message = ""
    var body: some View {
        List {
            if !message.isEmpty { Text(message).foregroundStyle(.red) }
            if working { ProgressView() }
            if !working && sync.invitations.filter({$0.status == 0}).isEmpty && message.isEmpty {
                ContentUnavailableView("No pending invitations", systemImage: "envelope.open")
            }
            ForEach(sync.invitations.filter { $0.status == 0 }) { invitation in
                VStack(alignment: .leading, spacing: 6) {
                    Text(invitation.notebookTitle).font(.headline)
                    LabeledContent("From", value: invitation.sender)
                    LabeledContent("To", value: sync.email.isEmpty ? "Signed-in account" : sync.email)
                    LabeledContent("Access", value: invitation.access.label)
                    Text("Includes subnotebooks, attachments and future changes.").font(.footnote).foregroundStyle(.secondary)
                    if invitation.encrypted {
                        Label("Accept this invitation in Joplin to unlock its encrypted contents.", systemImage:"lock")
                            .font(.footnote)
                    }
                    HStack {
                        Button("Accept") { perform { try await sync.respond(invitation: invitation, accept: true) } }
                            .disabled(invitation.encrypted || invitation.access == .unavailable)
                        Button("Decline", role: .destructive) { perform { try await sync.respond(invitation: invitation, accept: false) } }
                    }.buttonStyle(.bordered).disabled(working)
                }
            }
        }.navigationTitle("Invitations").task { await reload() }.refreshable { await reload() }
    }
    private func reload() async {
        working = true; message = ""
        defer { working = false }
        do { try await sync.refreshInvitations() } catch { message = error.localizedDescription }
    }
    private func perform(_ action: @escaping @MainActor () async throws -> Void) {
        working = true; message = ""
        Task { @MainActor in
            do { try await action(); await reload() } catch { message = error.localizedDescription; working = false }
        }
    }
}

struct NotebookSharingView: View {
    let notebookID: String
    @EnvironmentObject private var sync: JoplinSync
    @EnvironmentObject private var privacy: MobilePrivacy
    @Environment(\.dismiss) private var dismiss
    @State private var email = ""
    @State private var canWrite = true
    @State private var working = false
    @State private var message = ""
    @State private var showSettings = false
    @EnvironmentObject private var store: LibraryStore
    @State private var members: [JoplinMember] = []
    @State private var removal: JoplinMember?
    @State private var reviewed: [String:String]? = nil
    @State private var stopRequested = false

    private var notebook: LibraryNotebook? { store.notebooks.first { $0.id == notebookID } }
    private var ownsShare: Bool { sync.ownedShares[notebookID] != nil }
    private var recipient: String { email.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var grantingEdit: Bool { sync.canSetSharePermissions ? canWrite : true }
    private var accessLabel: String {
        guard let options = sync.sharePermissionOptions else { return "Server default · may allow editing" }
        return options ? (canWrite ? "Can edit" : "Can view") : "Can edit · set by server"
    }
    private func notebookPath(_ id: String, in books: [String:LibraryNotebook]) -> String {
        var names = [String](), seen = Set<String>(), key: String? = id
        while let next = key, seen.insert(next).inserted, let book = books[next] {
            names.append(book.title.isEmpty ? "Untitled" : book.title)
            key = book.parentID
        }
        return names.reversed().joined(separator:" › ")
    }

    @ViewBuilder private var invitationForm: some View {
        let index = Dictionary(uniqueKeysWithValues: store.visibleNotebooks.map { ($0.id,$0) })
        let path = notebookPath(notebookID, in:index)
        Section("Invite to notebook") {
            Label(path, systemImage: "book.closed").font(.headline)
            TextField("Recipient’s Joplin email", text: $email)
                .keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
            if sync.canSetSharePermissions {
                Picker("Access", selection: $canWrite) { Text("Can edit").tag(true); Text("Can view").tag(false) }
            } else {
                LabeledContent("Access", value: accessLabel)
            }
            Button("Review notebook contents") {
                do { reviewed = try store.invitationContents(notebookID); message = "" }
                catch { reviewed = nil; message = error.localizedDescription }
            }.disabled(recipient.isEmpty)
        }.disabled(working)
        if let contents = reviewed {
            Section("Review invitation") {
                LabeledContent("Notebook", value: path)
                LabeledContent("To", value: recipient)
                LabeledContent("Access", value: accessLabel)
                DisclosureGroup("Included items (\(contents.count))") {
                    ForEach(contents.keys.sorted { (contents[$0] ?? "") < (contents[$1] ?? "") }, id: \.self) { key in
                        if store.data.items[key]?.type == 2 {
                            Label(notebookPath(key, in:index), systemImage: "book.closed")
                        } else {
                            Text(contents[key] ?? "")
                        }
                    }
                }
                Text("Recipients also see future changes to this notebook, its subnotebooks and attachments.")
                    .font(.footnote).foregroundStyle(.secondary)
                Button("Send invitation") { send(contents) }.disabled(working || recipient.isEmpty)
            }
        }
    }

    private func send(_ expected: [String:String]) {
        let address = recipient, edit = grantingEdit, role = accessLabel
        perform {
            try await sync.invite(notebookID: notebookID, email: address, canWrite: edit) {
                guard privacy.allows(notebookID: notebookID), recipient == address, accessLabel == role,
                      reviewed == expected, try store.invitationContents(notebookID) == expected else {
                    reviewed = nil
                    throw JoplinFault.message("Invitation details changed. Review this notebook again.")
                }
            }
            reviewed = nil
            email = ""
            members = try await sync.members(notebookID: notebookID)
            message = "Invitation sent."
        }
    }

    var body: some View {
        NavigationStack {
            Form {
                if !privacy.allows(notebookID: notebookID) {
                    Label("Unlock this notebook to share it.", systemImage: "lock")
                } else if !sync.isConnected {
                    Button("Connect to Joplin Server") { showSettings = true }
                } else if sync.encryptionEnabled {
                    Label("Manage encrypted notebook invitations in Joplin.", systemImage: "lock.shield")
                } else if let notebook, !notebook.shareID.isEmpty && !ownsShare {
                    Label("The owner manages access to this shared notebook.", systemImage: "person.2")
                } else if notebook?.readOnly == false {
                    invitationForm
                    if ownsShare {
                        Section("People with access") {
                            if notebook?.shareID.isEmpty == true {
                                Text("This notebook is still shared on the server. Retry Stop sharing to finish syncing every item before removing access.").foregroundStyle(.secondary)
                            }
                            if members.isEmpty { Text("No recipients").foregroundStyle(.secondary) }
                            ForEach(members) { member in
                                HStack {
                                    VStack(alignment: .leading) {
                                        Text(member.email)
                                        Text((member.status == 0 ? "Invited · " : "") + member.access.label)
                                            .font(.caption).foregroundStyle(.secondary)
                                    }
                                    Spacer()
                                    Menu {
                                        if sync.canSetSharePermissions && (member.access == .edit || member.access == .view) {
                                            Button(member.canWrite ? "Change to view only" : "Allow editing") {
                                                perform {
                                                    try await sync.setMember(id: member.id, notebookID: notebookID, canWrite: !member.canWrite)
                                                    members = try await sync.members(notebookID: notebookID)
                                                }
                                            }
                                        }
                                        Button("Remove access", role: .destructive) { removal = member }
                                    } label: { Image(systemName: "ellipsis.circle") }
                                    .accessibilityLabel("Manage access for " + member.email)
                                }
                            }
                            Button("Stop sharing notebook", role: .destructive) { stopRequested = true }
                        }.disabled(working)
                    }
                }
                if working { ProgressView() }
                if !message.isEmpty { Text(message) }
            }
            .navigationTitle("Share notebook").navigationBarTitleDisplayMode(.inline)
            .onChange(of: email) { _,_ in reviewed = nil }
            .onChange(of: accessLabel) { _,_ in reviewed = nil }
            .onChange(of: store.isUnlocked) { _,_ in reviewed = nil }
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } } }
            .navigationDestination(isPresented: $showSettings) { ServerSettingsView() }
            .task(id: sync.isConnected) {
                guard sync.isConnected, privacy.allows(notebookID: notebookID) else { return }
                do {
                    try await sync.refreshInvitations()
                    if ownsShare { members = try await sync.members(notebookID: notebookID) }
                } catch { message = error.localizedDescription }
            }
            .confirmationDialog("Remove this person’s access?", isPresented: Binding(get: { removal != nil }, set: { if !$0 { removal = nil } }), presenting: removal) { member in
                Button("Remove " + member.email, role: .destructive) {
                    perform {
                        try await sync.removeMember(id: member.id, notebookID: notebookID)
                        members = try await sync.members(notebookID: notebookID)
                    }
                }
            }
            .confirmationDialog("Stop sharing with everyone?", isPresented: $stopRequested) {
                Button("Stop sharing", role: .destructive) {
                    perform { try await sync.stopSharing(notebookID: notebookID); members = []; message = "Sharing stopped." }
                }
            }
        }
    }

    private func perform(_ action: @escaping @MainActor () async throws -> Void) {
        working = true
        message = ""
        Task { @MainActor in
            defer { working = false }
            do { try await action() } catch { message = error.localizedDescription }
        }
    }
}


private struct CapturePreferences: View {
    @EnvironmentObject private var store: LibraryStore
    @AppStorage("capture.quickBook") private var quick = ""
    @AppStorage("capture.shareBook") private var share = ""
    @AppStorage("capture.waiting") private var waiting = 0
    @AppStorage("capture.retry") private var retry = 0
    @State private var entries: [InboxCapture] = []
    @State private var inboxError: String?

    private func reloadInbox() {
        entries = []
        inboxError = nil
        guard waiting > 0, !store.applicationLocked else { return }
        do { entries = try SharedCaptureInbox.pending() }
        catch { inboxError = error.localizedDescription }
    }

    var body: some View {
        Form {
            Section {
                destinations("Widgets and shortcuts",selection:$quick,defaultName:"Current space default")
                destinations("Share extension",selection:$share,defaultName:"Personal › Inbox")
            } footer: {
                Text("Only private, writable notebooks are available. If a chosen notebook becomes unavailable, select a new one before retrying.")
            }
            if waiting > 0 {
                Section("Shared items · \(waiting) waiting") {
                    ForEach(entries) { item in
                        VStack(alignment:.leading,spacing:4) {
                            if store.hasImportedCapture(item.noteID) {
                                Label("Already saved",systemImage:"checkmark.circle")
                                Text("Retry to finish removing this item from the inbox. The saved note stays in place.")
                                    .font(.footnote).foregroundStyle(.secondary)
                            } else {
                                Label(item.title.isEmpty ? "Shared note" : item.title,systemImage:"square.and.arrow.down").lineLimit(2)
                            }
                            Text(item.createdAt.formatted(date:.abbreviated,time:.shortened))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    if let inboxError { Text(inboxError).font(.footnote).foregroundStyle(.secondary) }
                    Button(waiting == 1 ? "Retry import" : "Retry all") { retry += 1 }
                }
            }
            Section {
                ForEach(store.spaces) { space in
                    SpaceCapturePreference(space:space)
                }
            } header: { Text("Default per space") }
              footer: { Text("In an open private notebook, new captures use that notebook. Elsewhere they use the default for this space.") }
        }.navigationTitle("Capture")
            .onChange(of:waiting,initial:true) { _,_ in reloadInbox() }
            .onChange(of:retry) { _,_ in reloadInbox() }
    }
    private func destinations(_ title:String, selection:Binding<String>,defaultName:String) -> some View {
        let books = store.captureBooks()
        return Picker(title,selection:selection) {
            Text(defaultName).tag("")
            if !selection.wrappedValue.isEmpty && !books.contains(where:{ $0.id == selection.wrappedValue }) {
                Text("Unavailable notebook").tag(selection.wrappedValue)
            }
            ForEach(books) { book in
                let path = try? store.captureDestination(in:book.spaceID ?? "personal",preferred:book.id)
                Text(path?.title ?? book.title).tag(book.id)
            }
        }.pickerStyle(.navigationLink)
    }
}

private struct SpaceCapturePreference: View {
    let space: LibrarySpace
    @EnvironmentObject private var store: LibraryStore
    @AppStorage private var bookID: String
    init(space: LibrarySpace) {
        self.space = space
        _bookID = AppStorage(wrappedValue:"","capture.space." + space.id)
    }
    var body: some View {
        let books = store.captureBooks(in:space.id)
        Picker(space.title, selection:$bookID) {
            Text("Automatic Inbox").tag("")
            if !bookID.isEmpty && !books.contains(where:{ $0.id == bookID }) { Text("Unavailable notebook").tag(bookID) }
            ForEach(books) { book in Text(book.title).tag(book.id) }
        }.pickerStyle(.navigationLink)
    }
}

struct RecoveryPanel: View {
    @EnvironmentObject var store: LibraryStore
    @EnvironmentObject var sync: JoplinSync
    @EnvironmentObject private var privacy: MobilePrivacy
    @State private var errorText = ""
    @State private var saved = ""
    @State private var retrying = false
    @EnvironmentObject private var routes: MobileRouteInbox
    @State private var recoveryRequest: RecoveryRequest?
    private struct RecoveryRequest {
        let change: LibrarySyncChange
        let syncCopy: Bool
    }
    @State private var mergeRequest: ConflictMergeRequest?
    private struct ConflictMergeRequest {
        let draft: LibraryNote
        let current: LibraryNote
    }

    private var conflicts: [LibraryNote] { store.visibleNotes.filter { $0.isConflict && $0.deletedAt == 0 } }

    var body: some View {
        let pending = Set(store.data.pending.values.map(\.item.id))
        let attention = Set(sync.pausedItems.keys).union(store.data.pending.values.compactMap {
            $0.retriesPaused == true && store.isCurrent($0) ? $0.item.id : nil
        })
        List {
            Section("Synchronization") {
                Label(sync.recoverySummary, systemImage: sync.isSyncing ? "arrow.triangle.2.circlepath" :
                      (sync.lastError == nil ? "icloud" : "exclamationmark.icloud")).font(.headline)
                if let reason = sync.lastError, !sync.isSyncing && reason != sync.recoverySummary {
                    Text(reason).font(.callout).textSelection(.enabled)
                }
                Text("\(store.waitingCount) waiting · \(store.syncIssues) local " +
                     (store.syncIssues == 1 ? "conflict" : "conflicts")).font(.subheadline)
                if let date = sync.lastSuccessfulSync {
                    Text("Last complete sync " + date.formatted()).font(.caption).foregroundStyle(.secondary)
                } else if sync.isConnected {
                    Text("No complete sync recorded this session.").font(.caption).foregroundStyle(.secondary)
                }
                if let notice = sync.compatibilityNotice { Text(notice).font(.footnote).foregroundStyle(.secondary) }
                if sync.needsSignIn {
                    NavigationLink("Sign in again") { ServerSettingsView() }
                } else if !sync.isConnected || sync.requiresEncryptionPassword {
                    NavigationLink(sync.isConnected ? "Unlock encrypted sync" : "Connect to Joplin Server") { ServerSettingsView() }
                } else {
                    Button(sync.lastError == nil ? "Sync now" : "Retry sync") {
                        errorText = ""; saved = ""
                        retrying = true
                        Task {
                            defer { retrying = false }
                            do { try await sync.sync() } catch {
                                errorText = error.localizedDescription
                            }
                        }
                    }.disabled(retrying || sync.isSyncing)
                }
            }
            SyncHealthSection()
            if !attention.isEmpty {
                Section("Needs attention") {
                    ForEach(attention.sorted(),id:\.self) { id in
                        attentionRow(id)
                    }
                }
            }
            if !conflicts.isEmpty || store.syncIssues > 0 {
                Section("Conflicts and failed edits") {
                    if store.syncIssues > conflicts.count {
                        Text("Some drafts are protected or unavailable. Unlock them to compare versions.")
                        if store.hasProtectedItems && !store.isUnlocked {
                            Button("Unlock protected items") { Task { _ = await privacy.unlock() } }
                        }
                    }
                    Text("Changes show how each draft differs from the current version. Reviewing leaves both unchanged.")
                        .font(.footnote).foregroundStyle(.secondary)
                    ForEach(conflicts) { note in
                        DisclosureGroup(note.title.isEmpty ? "Untitled draft" : note.title) {
                            ConflictReview(note:note)
                            resolutionActions(note)
                        }
                    }
                }
            }
            let queued = store.visibleNotes.filter { pending.contains($0.id) && !attention.contains($0.id) }
            if !queued.isEmpty {
                Section("Waiting to upload") {
                    ForEach(queued) { note in
                        VStack(alignment:.leading,spacing:8) {
                            Button { open(note.id) } label: {
                                Label(note.title.isEmpty ? "Untitled" : note.title,systemImage:"doc.text")
                            }.buttonStyle(.borderless)
                        }
                    }
                }
            }
        }.navigationTitle("Sync and recovery").navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge:.bottom) {
            if !errorText.isEmpty || !saved.isEmpty {
                HStack {
                    Text(errorText.isEmpty ? saved : errorText)
                        .foregroundStyle(errorText.isEmpty ? Color.primary : Color.red)
                    Spacer()
                    Button("Dismiss") { errorText = ""; saved = "" }
                }.padding().background(.regularMaterial)
            }
        }
        .onChange(of:errorText.isEmpty ? saved : errorText) { _, result in
            if !result.isEmpty { AccessibilityNotification.Announcement(result).post() }
        }
        .alert(recoveryRequest?.syncCopy == true ? "Sync edits as a new note?" : "Keep edits as a local draft?",
               isPresented:Binding(get:{ recoveryRequest != nil },set:{ if !$0 { recoveryRequest = nil } }),
               presenting:recoveryRequest) { request in
            Button(request.syncCopy ? "Sync new note" : "Keep draft and restore") {
                retrying = true
                saved = ""
                errorText = ""
                Task {
                    defer { retrying = false }
                    do {
                        if let id = try await sync.recoverRejectedEdit(request.change,syncCopy:request.syncCopy) {
                            showUploadResult(id)
                        } else {
                            saved = "The server version is restored. Review your edits in Conflicts and failed edits."
                        }
                    } catch LibraryError.stale {
                        errorText = "The server copy or local edit no longer matches. Retry sync before restoring. Your edits are still saved."
                    } catch { errorText = error.localizedDescription }
                }
            }
            Button("Cancel",role:.cancel) {}
        } message: { request in
            if request.syncCopy {
                Text("The original will show the last synced version. Your edits will sync as a separate note marked (recovered) in the same notebook, with the same sharing access. Existing links will still open the original.")
            } else {
                Text("Your edits will stay on this device under Conflicts and failed edits. The original note will show the last synced version. This will stop if either version has changed. Nothing will be written to the server.")
            }
        }
        .alert("Merge into a new note?",
               isPresented:Binding(get:{ mergeRequest != nil },set:{ if !$0 { mergeRequest = nil } }),
               presenting:mergeRequest) { request in
            Button("Create merged note") {
                do {
                    let merged = try store.mergeConflict(request.draft,current:request.current)
                    errorText = ""
                    saved = "The merged copy is saved on this device."
                    open(merged.id)
                } catch { errorText = error.localizedDescription }
            }
            Button("Cancel",role:.cancel) {}
        } message: { _ in
            Text("The new note will include both versions and their attachments. The current version stays unchanged. The local draft moves to Trash only after the server confirms the merged copy and files.")
        }
    }

    private func showUploadResult(_ id: String, previousConflicts: Set<String> = []) {
        if !store.conflictIDs(for:id).isSubset(of:previousConflicts) {
            saved = "Review Conflicts and failed edits for any changes saved separately."
        } else if store.data.baseline[id] != nil && !store.data.pending.values.contains(where:{ $0.item.id == id }) {
            saved = "Note synced."
        } else {
            saved = "The note is still waiting to sync."
        }
    }

    private func resetButton(_ change: LibrarySyncChange) -> some View {
        Button("Rebuild rejected upload and retry") {
            retrying = true
            saved = ""
            errorText = ""
            Task {
                defer { retrying = false }
                do {
                    let previous = store.conflictIDs(for:change.item.id)
                    try await sync.resetUpload(change)
                    showUploadResult(change.item.id, previousConflicts:previous)
                } catch LibraryError.stale {
                    errorText = "This edit changed. Reopen the note and check your latest changes."
                } catch {
                    errorText = error.localizedDescription
                }
            }
        }.buttonStyle(.borderedProminent).disabled(retrying || sync.isSyncing || !sync.isConnected)
    }

    private func attentionRow(_ id: String) -> some View {
        let note = store.note(id:id)
        let title = note?.title ?? store.visibleNotebooks.first(where:{ $0.id == id })?.title
        let change = store.currentUpload(id)
        let held = change?.retriesPaused == true
        return VStack(alignment:.leading,spacing:8) {
            Text(title.map { $0.isEmpty ? "Untitled" : $0 } ?? "Item " + id.prefix(8)).font(.headline)
            if let note, let book = store.visibleNotebooks.first(where:{ $0.id == note.notebookID }) {
                Label(book.title,systemImage:"book.closed").font(.caption).foregroundStyle(.secondary)
            }
            Text(held ? "Retries paused. Editing this note will queue a new upload." :
                 sync.pausedItems[id] ?? "Retry sync").font(.callout).foregroundStyle(.secondary)
                .fixedSize(horizontal:false, vertical:true).textSelection(.enabled)
            if let note, note.deletedAt == 0 {
                if let change, !held, sync.rejectedTokens[id] == change.token {
                    Text("Rebuild this rejected upload with a fresh timestamp and retry. Your note text stays unchanged.").font(.footnote)
                    resetButton(change)
                }
                Button("Open note") { open(id) }.buttonStyle(.bordered)
            }
            if let change, held || sync.rejectedTokens[id] == change.token {
                Button(held ? "Resume and sync" : "Pause retries for this edit") {
                    do {
                        try sync.setUploadPaused(!held,change:change)
                        errorText = ""
                        saved = held ? "" : "Edit kept on this device. Other items can still sync."
                        if held {
                            retrying = true
                            Task {
                                defer { retrying = false }
                                do { try await sync.sync() } catch { errorText = error.localizedDescription }
                            }
                        }
                    } catch { errorText = error.localizedDescription }
                }.buttonStyle(.bordered).disabled(retrying || sync.isSyncing)
                if !held && change.baseUpdatedAt > 0 && change.baseDigest != nil {
                    Button("Sync edits as a new note…") {
                        recoveryRequest = RecoveryRequest(change:change,syncCopy:true)
                    }.buttonStyle(.bordered).disabled(retrying || sync.isSyncing)
                    Button("Keep local draft and restore server version…") {
                        recoveryRequest = RecoveryRequest(change:change,syncCopy:false)
                    }
                        .buttonStyle(.bordered).disabled(retrying || sync.isSyncing)
                }
            }
        }.padding(.vertical,4)
    }

    private func open(_ id: String) {
        guard let link = LibraryAppLink(.note,id:id),link.destination(in:store) != nil else {
            errorText = "This note is no longer available."
            return
        }
        routes.receive(link.url)
    }

    @ViewBuilder private func resolutionActions(_ note:LibraryNote) -> some View {
        if let mergedID = store.mergedConflictCopyID(note.id) {
            Text("Waiting for the server to confirm the merged copy and files. Both versions are still available.").font(.footnote).foregroundStyle(.secondary)
            Button { open(mergedID) } label: { Label("Open merged note",systemImage:"doc.text") }.buttonStyle(.bordered)
        } else {
            Text("Keep both saves the draft as a separate note. The current note stays unchanged.")
                .font(.footnote).foregroundStyle(.secondary)
            Button {
                do {
                    guard store.note(id:note.id) == note else { throw LibraryError.stale }
                    try store.moveNote(id:note.id,to:note.notebookID)
                    errorText = ""
                    saved = "The recovered copy is saved locally and queued for sync."
                } catch { errorText = error.localizedDescription }
            } label: { Label("Keep both as separate notes",systemImage:"doc.on.doc") }
                .buttonStyle(.borderedProminent)
            if let currentID = store.data.items[note.id]?.fields["conflict_original_id"],
               let current = store.note(id:currentID),
               store.canMergeConflict(note,current:current) {
                Button {
                    mergeRequest = ConflictMergeRequest(draft:note,current:current)
                } label: { Label("Merge into a new note…",systemImage:"doc.badge.plus") }
                    .buttonStyle(.bordered)
            }
        }
    }

}

private struct ConflictReview: View {
    let note: LibraryNote
    @EnvironmentObject private var store: LibraryStore
    @Environment(\.horizontalSizeClass) private var width
    @Environment(\.dynamicTypeSize) private var size
    @State private var selection = 0
    private var current: LibraryNote? {
        guard let id = store.data.items[note.id]?.fields["conflict_original_id"],
              let row = store.note(id:id), row.deletedAt == 0, store.canRead(noteID:id) else { return nil }
        return row
    }

    var body: some View {
        let current = self.current
        let before = current.map(paragraphs) ?? []
        let local = paragraphs(note)
        let diff = ConflictComparison(current:current == nil ? local : before,local:local)
        let sideBySide = width == .regular && !size.isAccessibilitySize
        let layout = sideBySide ? AnyLayout(HStackLayout(alignment:.top,spacing:12)) : AnyLayout(VStackLayout(alignment:.leading,spacing:12))
        let index = min(selection,max(diff.changes.count - 1,0))
        let active = diff.changes.isEmpty ? nil : diff.changes[index]
        VStack(alignment:.leading,spacing:12) {
            if let current {
                if note.title != current.title { Label("Title changed", systemImage:"textformat") }
                if let active {
                    VStack(alignment:.leading,spacing:4) {
                        Text("Text change \(index + 1) of \(diff.changes.count)").font(.caption.weight(.medium))
                        Text(active.location).font(.subheadline.bold())
                        Text(active.local.map { local[$0] } ?? active.current.map { before[$0] } ?? "")
                            .textSelection(.enabled)
                    }.accessibilityElement(children:.combine)
                    if diff.changes.count > 1 {
                        Button("Next change", systemImage:"arrow.forward") {
                            selection = (index + 1) % diff.changes.count
                        }.buttonStyle(.bordered)
                    }
                } else { Text("No paragraph changes").font(.footnote).foregroundStyle(.secondary) }
            } else {
                Text("The current version is unavailable, locked or in Trash.").font(.footnote).foregroundStyle(.secondary)
            }
            layout {
                if let current { version(current, caption:"Current version", text:before, edits:diff.current, active:active) }
                version(note, caption:"Local draft", text:local, edits:diff.local, active:active)
            }
            attachmentList(current)
        }.padding(.vertical,6)
    }

    private func paragraphs(_ note:LibraryNote) -> [String] {
        let source = note.body.replacingOccurrences(of:#"(?i)</(?:p|div|li|h[1-6]|tr)>|<br\s*/?>"#,with:"\n",options:.regularExpression)
        // Strip markup before splitting to avoid showing attributes from wrapped tags.
        let delimiter = "\u{2028}"
        let marked = source.replacingOccurrences(of:"\n",with:"\u{e000}")
        return MobileNoteText.plain(marked,markup:note.markupLanguage)
            .replacingOccurrences(of:"\u{e000}",with:delimiter)
            .components(separatedBy:delimiter)
            .map { $0.trimmingCharacters(in:.whitespacesAndNewlines) }.filter { !$0.isEmpty }
    }

    @ViewBuilder private func attachmentList(_ other: LibraryNote?) -> some View {
        let local = store.data.items[note.id].map { store.resourceIDs(in:$0) } ?? []
        let before = other.flatMap { store.data.items[$0.id] }.map { store.resourceIDs(in:$0) } ?? []
        let ids = local.union(before).filter { store.data.items[$0]?.type != 1 }
        if !ids.isEmpty {
            Text("Attachments").font(.subheadline.bold())
            ForEach(ids.sorted(),id:\.self) { id in
                let noteID = local.contains(id) ? note.id : (other?.id ?? note.id)
                let item = store.resource(id:id,noteID:noteID)
                let state = other == nil ? "Local draft" : !before.contains(id) ? "Added" : !local.contains(id) ? "Removed" : "Both"
                Label(state + " · " + (item?.title ?? "Attachment unavailable"), systemImage:"paperclip")
                    .font(.footnote)
            }
        }
    }

    private func version(_ note: LibraryNote, caption: String, text: [String],
                         edits: [Int:ConflictComparison.Change], active: ConflictComparison.Change?) -> some View {
        VStack(alignment:.leading,spacing:6) {
            Text(caption).font(.headline)
            Text(note.title.isEmpty ? "Untitled" : note.title).font(.subheadline.weight(.semibold))
            Text(Date(timeIntervalSince1970:Double(note.updatedAt)/1000).formatted(date:.abbreviated,time:.shortened)).font(.caption).foregroundStyle(.secondary)
            if text.isEmpty { Text("No text").foregroundStyle(.secondary) }
            ForEach(text.indices,id:\.self) { i in
                if let edit = edits[i] {
                    Text(edit.location).font(.caption.bold()).foregroundStyle(.tint)
                }
                Text(text[i]).textSelection(.enabled)
                    .padding(.leading,edits[i] != nil ? 7 : 0)
                    .overlay(alignment:.leading) { if edits[i] != nil { Rectangle().fill(.tint).frame(width:2) } }
                    .background(active != nil && active == edits[i] ? Color.accentColor.opacity(0.14) : Color.clear)
            }
        }.padding(12).frame(maxWidth:.infinity,alignment:.leading)
            .background(Color.secondary.opacity(0.08),in:RoundedRectangle(cornerRadius:12))
    }
}

// Workspace themes never alter stored notes or the user's brightness choice.
enum WorkspaceTheme: String, CaseIterable {
    case classic, journal, studio, terminal, editorial, blueprint

    var design: Font.Design? {
        switch self {
        case .classic: nil
        case .journal, .editorial: .serif
        case .studio: .rounded
        case .terminal: .monospaced
        case .blueprint: .default
        }
    }

    var symbol: String {
        switch self {
        case .classic: "doc.text"
        case .journal: "book.closed"
        case .studio: "rectangle.stack"
        case .terminal: "terminal"
        case .editorial: "newspaper"
        case .blueprint: "square.grid.3x3"
        }
    }

    var radius: CGFloat {
        switch self {
        case .classic: 8
        case .studio: 18
        case .blueprint: 4
        default: 0
        }
    }

    private var palette: (day:Int, night:Int, paper:Int, darkPaper:Int, mark:Int, darkMark:Int) {
        switch self {
        case .journal: (0xf3e9d3,0x201c18,0xfffaf0,0x29231d,0xaa4937,0xffa398)
        case .studio: (0xeeebf8,0x181623,0xfffdff,0x292537,0x7147ac,0xd4b1ff)
        case .terminal: (0xe2efe9,0x081210,0xf4fbf7,0x0d1917,0x116850,0x73edbe)
        case .editorial: (0xf5f4f0,0x171619,0xfffefa,0x201f20,0xad2631,0xff9698)
        case .blueprint: (0xe1effb,0x091a30,0xf5fbff,0x102640,0x005d98,0x85dcff)
        case .classic: (0xffffff,0,0xffffff,0,0x1462ae,0x8fc5ff)
        }
    }

    private func dynamic(_ day:Int, _ night:Int) -> Color {
        Color(uiColor: UIColor { traits in
            let rgb = traits.userInterfaceStyle == .dark ? night : day
            return UIColor(red:CGFloat(rgb >> 16)/255, green:CGFloat((rgb >> 8) & 255)/255,
                           blue:CGFloat(rgb & 255)/255, alpha:1)
        })
    }
    var desk: Color { self == .classic ? .clear : dynamic(palette.day,palette.night) }
    var paper: Color { self == .classic ? .clear : dynamic(palette.paper,palette.darkPaper) }
    var mark: Color { dynamic(palette.mark,palette.darkMark) }

    @ViewBuilder var backdrop: some View {
        desk.overlay {
            if self == .blueprint || self == .journal {
                Canvas { context, size in
                    var grid = Path()
                    let pitch: CGFloat = self == .journal ? 32 : 22
                    for y in stride(from: CGFloat.zero, to: size.height, by: pitch) {
                        grid.move(to: CGPoint(x:0,y:y))
                        grid.addLine(to: CGPoint(x:size.width,y:y))
                    }
                    if self == .blueprint {
                        for x in stride(from: CGFloat.zero, to: size.width, by: pitch) {
                            grid.move(to: CGPoint(x:x,y:0))
                            grid.addLine(to: CGPoint(x:x,y:size.height))
                        }
                    }
                    context.stroke(grid,with:.color(mark.opacity(0.11)),lineWidth:1)
                }
            }
        }.allowsHitTesting(false)
    }
}

extension View {
    func workspaceSurface(_ theme: WorkspaceTheme) -> some View {
        scrollContentBackground(theme == .classic ? .automatic : .hidden)
            .background(theme.backdrop)
            .toolbarBackground(theme.desk, for: .navigationBar)
            .toolbarBackground(theme == .classic ? .automatic : .visible, for: .navigationBar)
    }
}


private struct SyncHealthSection: View {
    @EnvironmentObject private var store: LibraryStore
    @EnvironmentObject private var sync: JoplinSync
    @EnvironmentObject private var privacy: MobilePrivacy
    @State private var selected: JoplinSync.DeletionReview?
    @State private var operation: Task<Void,Never>?
    @State private var result = ""

    var body: some View {
        if let review = sync.deletionReview {
            Section("Removal paused") {
                Text(review.possibleReset
                     ? "The server appears to have lost your library. Check the account and server before continuing."
                     : "The server reports a large removal. Check for an accidental deletion on another device.")
                Text("\(review.count) items could disappear from this device. Leaving this screen keeps the removal paused.")
                Button("Review removal",role:.destructive) { selected = review }
                    .disabled(sync.isSyncing || operation != nil || privacy.appLocked)
                    .confirmationDialog("Apply these server changes?", isPresented: Binding(
                        get: { selected != nil }, set: { if !$0 { selected = nil } }), presenting:selected) { decision in
                            Button("Apply removal of \(decision.count) items",role:.destructive) {
                                perform { try await sync.approveDeletions(decision); return sync.recoverySummary }
                            }
                            Button("Keep paused",role:.cancel) {}
                        } message: { _ in
                            Text("A local database snapshot will be taken. It isn’t a complete backup of attachments or deleted notes.")
                        }
            }
        }
        Section("Sync health") {
            if !sync.progress.isEmpty {
                ProgressView().accessibilityHidden(true)
                Text(sync.progress)
                Button("Stop this sync") { sync.cancelPass() }
            }
            if let retry = sync.retryAt {
                HStack { Text("Retrying in"); Text(retry,style:.timer).monospacedDigit() }
            }
            if let pending = store.data.settings.rescanRemaining {
                Text("\(pending.count) local records still need comparison with the server. The scan will resume automatically.")
                    .font(.footnote)
            }
            if let date = store.recoveryDate {
                Text("Local database snapshot " + date.formatted()).font(.footnote)
            }
            if operation != nil {
                ProgressView("Checking…")
                Button("Cancel") { operation?.cancel(); sync.cancelPass() }
            } else {
                actions.disabled(sync.isSyncing || privacy.appLocked)
            }
            if !result.isEmpty { Text(result).font(.callout) }
            if let events = store.data.settings.healthLog, !events.isEmpty {
                DisclosureGroup("Recent sync attempts") {
                    ForEach(Array(events.enumerated()),id:\.offset) { pair in
                        VStack(alignment:.leading) {
                            Text(pair.element.action)
                            Text(Date(timeIntervalSince1970:Double(pair.element.time)/1000).formatted())
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    Text("Stored only on this device. No note text, addresses or credentials.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
        }
        .onDisappear { operation?.cancel() }
    }

    @ViewBuilder private var actions: some View {
        Button("Check local database") {
            perform {
                try store.verifyDatabase()
                return "Database and upload queue passed the integrity check."
            }
        }
        if sync.isConnected {
            Button("Compare entire library with server") {
                perform {
                    try await sync.checkEntireLibrary()
                    return sync.recoverySummary
                }
            }
        }
        Button("Check and repair cached attachments") {
            perform {
                let audit = try await sync.checkCachedAttachments()
                return "\(audit.checked) checked · \(audit.repaired) repaired · \(audit.failed) unavailable"
            }
        }
        if store.recoveryDate != nil {
            Button("Add snapshot versions to note history") {
                perform {
                    let count = try store.recoverPrivateHistory()
                    return "\(count) older versions added for existing unlocked private notes. Current notes are unchanged."
                }
            }
        }
    }
    private func perform(_ action:@escaping @MainActor () async throws -> String) {
        guard !privacy.appLocked, operation == nil, !sync.isSyncing else { return }
        result = ""
        operation = Task { @MainActor in
            defer { operation = nil }
            do {
                try Task.checkCancellation()
                result = try await action()
            } catch is CancellationError { result = "Stopped. Changes remain queued." }
            catch { result = error.localizedDescription }
        }
    }
}
