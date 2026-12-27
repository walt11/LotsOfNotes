import SwiftUI

@MainActor
struct CollectionExportView: View {
  let notes: [LibraryNote]
  let title: String
  let collectionNotebookID: String?
  @EnvironmentObject private var sync: JoplinSync
  @AppStorage("backup.lastRestoreCheck") private var lastRestoreCheck = 0.0
  @State private var encrypted = false
  @State private var password = ""
  @State private var repeatPassword = ""
  @State private var portable: Bool
  @State private var combined = false
  @State private var includeNested = true
  @State private var pending: Delivery?
  @State private var externalCount = 0

  init(
    notes: [LibraryNote], title: String = "Notes", collectionNotebookID: String? = nil,
    portable: Bool = false
  ) {
    self.notes = notes
    self.title = title
    self.collectionNotebookID = collectionNotebookID
    _portable = State(initialValue: portable)
  }
  private var tree: Set<String> {
    guard portable, let id = collectionNotebookID else { return [] }
    var ids: Set<String> = [id]
    if includeNested {
      let descendants = Dictionary(
        grouping: store.notebooks.filter { $0.deletedAt == 0 }, by: { $0.parentID ?? "" })
      var stack = [id]
      while let key = stack.popLast() {
        for book in descendants[key] ?? [] where ids.insert(book.id).inserted {
          stack.append(book.id)
        }
      }
    }
    return ids
  }
  private var chosenNotes: [LibraryNote] {
    let ids = tree
    guard !ids.isEmpty, includeNested else { return notes }
    return store.notes.filter { n in
      n.deletedAt == 0 && (ids.contains(n.notebookID) || !ids.isDisjoint(with: n.notebookIDs))
    }
  }
  @EnvironmentObject private var store: LibraryStore
  @EnvironmentObject private var privacy: MobilePrivacy
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @State private var format: NoteExportFormat = .html
  @State private var progress = 0
  @State private var job: Task<Void, Never>?
  @State private var error: String?
  @State private var delivery: Delivery?
  @State private var archiveDirectory: URL?
  @State private var selection: [LibraryNote] = []

  private struct Delivery: Identifiable {
    let url: URL
    var id: URL { url }
  }

  var body: some View {
    let count = chosenNotes.count
    NavigationStack {
      Form {
        Section {
          LabeledContent("Notes", value: String(count))
          Toggle("Markdown with files and folders", isOn: $portable).disabled(job != nil)
          if portable {
            Toggle("Encrypt backup",isOn:$encrypted).disabled(job != nil)
            if encrypted {
              SecureField("Password (12+ characters)", text:$password).disabled(job != nil)
              SecureField("Repeat password", text:$repeatPassword).disabled(job != nil)
              Text("Filenames and folders remain visible. Lost passwords cannot be recovered. Limit 64 MiB per file.").font(.footnote)
            }
            if collectionNotebookID != nil {
              Toggle("Include nested notebooks", isOn: $includeNested).disabled(job != nil)
            }
          } else {
            Toggle("One Markdown document",isOn:$combined).disabled(job != nil)
            Picker("File format", selection: $format) {
              Text("Markdown only").tag(NoteExportFormat.markdown)
              Text("HTML").tag(NoteExportFormat.html)
              Text("PDF").tag(NoteExportFormat.pdf)
              Text("Plain text").tag(NoteExportFormat.text)
            }.disabled(job != nil || combined)
          }
        } footer: {
          if portable {
            Text(
              "Creates an unencrypted ZIP with private notes, notebook paths, tags and original attachments. Missing files will be downloaded. Exclude locked or shared notes and conflicts. Extract the ZIP to restore it."
            )
          } else {
            Text(
              combined ? "One document in list order. Attachment links require the original library." : format == .markdown
                ? "The ZIP contains one .md file per note. Attachments remain linked to your Joplin library."
                : "The ZIP contains one file per note. HTML includes downloaded attachments. Files stored only on the server appear by name."
            )
          }
        }
        Section {
          if job != nil {
            ProgressView(value: Double(progress), total: Double(max(selection.count, 1))) {
              Text(
                progress == selection.count
                  ? "Compressing notes…" : "Exporting \(progress) of \(selection.count)…")
            }
          } else {
            Button("Export \(count) \(count == 1 ? "note" : "notes")") { begin() }
              .disabled(count == 0 || privacy.appLocked)
              .accessibilityIdentifier("collection.export")
          }
          if let error { Text(error).foregroundStyle(.secondary) }
        }
      }
      .navigationTitle("Export notes")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Close") {
            stop()
            dismiss()
          }
        }
      }
    }
    .alert(
      "Links outside this export", isPresented: Binding(get: { pending != nil }, set: { _ in })
    ) {
      Button("Share ZIP") {
        delivery = pending
        pending = nil
      }
      Button("Cancel", role: .cancel) { stop() }
    } message: {
      Text(
        "\(externalCount) link destinations are outside this collection. Their IDs are listed in LotsOfNotes.json."
      )
    }
    .sheet(item: $delivery, onDismiss: clearArchive) { item in
      if !privacy.appLocked { IntegrationShareSheet(items: [item.url]) }
    }
    .onChange(of: store.changeSequence) { _, _ in checkAccess() }
    .onChange(of: notes.map(\.id)) { _, _ in checkAccess() }
    .onChange(of: privacy.appLocked) { _, locked in if locked { stop() } }
    .onChange(of: scenePhase) { _, phase in if phase == .background { stop() } }
    .onDisappear { stop() }
  }

  private func verify(_ note: LibraryNote) throws {
    guard !portable || !store.isProtected(noteID: note.id),
      privacy.allows(noteID: note.id, notebookID: note.notebookID),
      store.note(id: note.id) == note
    else {
      throw CaptureProblem.unsupported(
        "The selection changed or a note became unavailable. Start the export again.")
    }
  }

  private func checkAccess() {
    guard !selection.isEmpty else { return }
    let included = Set(chosenNotes.map(\.id))
    do {
      guard !portable || included == Set(selection.map(\.id)) else { throw LibraryError.stale }
      for note in selection {
        guard included.contains(note.id) else { throw LibraryError.unavailable }
        try verify(note)
      }
    } catch {
      stop()
      self.error = error.localizedDescription
    }
  }

  private func clearArchive() {
    if let archiveDirectory { try? FileManager.default.removeItem(at: archiveDirectory) }
    archiveDirectory = nil
    selection = []
  }

  private func stop() {
    password = ""
    repeatPassword = ""
    job?.cancel()
    // Keep the job until its own cleanup finishes, including when cancelling a ZIP in progress.
    pending = nil
    delivery = nil
    clearArchive()
  }

  private func begin() {
    let snapshot = chosenNotes
    let extra = tree
    let isPortable = portable
    guard job == nil, !privacy.appLocked, !snapshot.isEmpty else { return }
    let pass = isPortable && encrypted ? password : ""
    if isPortable && encrypted && (pass.count < 12 || !pass.utf8.elementsEqual(repeatPassword.utf8)) {
      error = "Enter matching passwords of at least 12 characters."
      return
    }
    let combine = combined && !isPortable
    let chosen: NoteExportFormat = combine ? .markdown : format
    let archiveName = CollectionArchive.safeStem(title)
    selection = snapshot
    progress = 0
    error = nil
    job = Task {
      let manager = FileManager.default
      let root = manager.temporaryDirectory.appendingPathComponent(
        "LotsCollection-" + UUID().uuidString, isDirectory: true)
      let files = root.appendingPathComponent("Files", isDirectory: true)
      var delivered = false
      defer {
        if !delivered {
          try? manager.removeItem(at: root)
          selection = []
        }
        job = nil
      }
      do {
        try LibraryStore.requireSpace(at:store.directory,bytes:snapshot.reduce(Int64(0)) { $0 + Int64($1.body.utf8.count) * 3 })
        try manager.createDirectory(
          at: files, withIntermediateDirectories: true,
          attributes: [.protectionKey: FileProtectionType.complete, .posixPermissions: 0o700])
        try manager.setAttributes(
          [.protectionKey: FileProtectionType.complete, .posixPermissions: 0o700],
          ofItemAtPath: root.path)
        var package: PortableNotes?
        if isPortable {
          package = try await PortableNotes.export(
            snapshot, extraBooks: extra, to: files, store: store, verify: verify,
            markdown: { n in
              if n.markupLanguage == 1 { return n.body }
              let url = try await NoteFileExporter.export(
                title: n.title, html: n.body, format: .markdown,
                markupLanguage: n.markupLanguage, resourceURL: { _ in nil })
              defer { NoteFileExporter.discard(url) }
              return try String(contentsOf: url, encoding: .utf8)
            }, fetch: { id in _ = try await sync.fetchAttachment(id: id) },
            progress: { progress = $0 })
        } else {
          let ext = chosen.rawValue
          let filenames = CollectionArchive.fileNames(
            snapshot.map { ($0.id, $0.title) }, extension: ext)
          for (index, note) in snapshot.enumerated() {
            try Task.checkCancellation()
            try verify(note)
            guard let name = filenames[note.id] else { throw LibraryError.unavailable }
            let export = try await NoteFileExporter.export(
              title: note.title, html: note.body, format: chosen,
              markupLanguage: note.markupLanguage, noteLinks: filenames,
              offlineLabel: { id in
                guard privacy.allows(noteID: note.id, notebookID: note.notebookID) else {
                  return nil
                }
                return store.resource(id: id, noteID: note.id)?.title
              }
            ) { id in
              guard privacy.allows(noteID: note.id, notebookID: note.notebookID) else { return nil }
              return store.localResourceURL(id: id, noteID: note.id)
            }
            defer { NoteFileExporter.discard(export) }
            try Task.checkCancellation()
            try verify(note)
            if combine {
              let url = root.appendingPathComponent(archiveName+".md")
              if index == 0 { try Data().write(to:url,options:[.withoutOverwriting,.completeFileProtection]) }
              let handle = try FileHandle(forWritingTo:url)
              defer { try? handle.close() }
              try handle.seekToEnd()
              let heading = note.title.replacingOccurrences(of:"\n",with:" ")
              try handle.write(contentsOf:Data(("# "+heading+"\n\n").utf8))
              try handle.write(contentsOf:Data(contentsOf:export))
              try handle.write(contentsOf:Data("\n\n".utf8))
            } else {
              try manager.moveItem(at: export, to: files.appendingPathComponent(name))
            }
            progress = index + 1
          }
        }
        if combine {
          try Task.checkCancellation()
          for note in snapshot { try verify(note) }
          archiveDirectory = root
          delivery = Delivery(url:root.appendingPathComponent(archiveName+".md"))
          delivered = true
          return
        }
        let zip = root.appendingPathComponent(archiveName + ".zip")
        let backup = package
        let now = Date().timeIntervalSince1970
        let restoreDue = now < lastRestoreCheck || now - lastRestoreCheck > 7 * 86400
        let compression = Task.detached(priority: .userInitiated) {
          if let backup {
            if !pass.isEmpty { try backup.encrypt(in:files,password:pass) }
            let (checked,cipher) = try PortableNotes.readPackage(at:files,password:pass)
            guard checked == backup else { throw PortableNotes.changed }
            let test = try checked.prepare(from:files, verifyOnly:!restoreDue, cipher:cipher)
            defer { test.remove() }
            try Task.checkCancellation()
            if restoreDue { try await PortableNotes.testRestore(test) }
          }
          try CollectionArchive.compress(files, to: zip)
        }
        try await withTaskCancellationHandler(
          operation: { try await compression.value }, onCancel: { compression.cancel() })
        if backup != nil && restoreDue { lastRestoreCheck = now }
        try manager.setAttributes(
          [.protectionKey: FileProtectionType.complete], ofItemAtPath: zip.path)
        try manager.removeItem(at: files)
        try Task.checkCancellation()
        for note in snapshot { try verify(note) }
        archiveDirectory = root
        externalCount = package?.external.count ?? 0
        if externalCount > 0 { pending = Delivery(url: zip) } else { delivery = Delivery(url: zip) }
        delivered = true
      } catch is CancellationError {
        return
      } catch { self.error = error.localizedDescription }
    }
  }
}
