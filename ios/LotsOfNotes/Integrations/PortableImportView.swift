import SwiftUI
import UniformTypeIdentifiers

@MainActor
struct PortableImportView: View {
  @EnvironmentObject private var store: LibraryStore
  @EnvironmentObject private var privacy: MobilePrivacy
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var scenePhase
  @State private var selection = ""
  @State private var picker = false
  @State private var chosen: URL?
  @State private var password = ""
  @State private var package: PortableNotes?
  @State private var message: String?
  @State private var completed = false
  @State private var job: Task<Void, Never>?

  var body: some View {
    NavigationStack {
      Form {
        Section {
          if !completed {
            SecureField("Password if encrypted",text:$password).disabled(job != nil)
            Button("Choose extracted folder") { picker = true }
              .disabled(job != nil || privacy.appLocked)
          }
          if let package {
            LabeledContent("Notebooks", value: String(package.books.count))
            LabeledContent("Notes", value: String(package.notes.count))
            LabeledContent("Attachments", value: String(package.files.count))
            if let missing = package.missingFiles, missing > 0 {
              Text("Incomplete backup · \(missing) unavailable files or link targets.")
            }
            if package.attachmentsIncluded == false { Text("Attachments were excluded from this backup.") }
            if !package.external.isEmpty {
              Text(
                "\(package.external.count) link destinations outside this package will be disconnected."
              )
            }
          }
        } footer: {
          if !completed {
            Text(
              "Extract the ZIP in Files. Select the folder containing LotsOfNotes.json. Import checks the original text and file hashes. Edited Markdown can be imported separately."
            )
          }
        }
        if job != nil {
          ProgressView("Verifying files…")
        } else if let chosen, package != nil, !completed {
          Section {
            Button("Verify backup") { read(chosen, restore: false, verifyOnly: true) }
              .disabled(privacy.appLocked)
            if let package {
              Picker("Restore", selection:$selection) {
                Text("Entire backup").tag("")
                ForEach(package.books,id:\.id) { row in Text("Notebook · \(row.title) · \(row.id.prefix(6))").tag(row.id) }
                ForEach(package.notes,id:\.id) { row in Text("Note · \(row.title) · \(row.id.prefix(6))").tag(row.id) }
                ForEach(package.files,id:\.id) { row in Text("File · \(row.title) · \(row.id.prefix(6))").tag(row.id) }
              }.pickerStyle(.menu)
            }
            Text("Notebooks include nested notes. Files open in a new note. Links outside your selection are disconnected.").font(.caption)
            Button("Import into a new notebook") { read(chosen, restore: true) }
              .disabled(privacy.appLocked)
          } footer: {
            Text(
              "Original notes stay in place. New private copies will sync with your account. Import packages only from sources you trust."
            )
          }
        }
        if let message { Text(message) }
      }
      .navigationTitle("Import portable notes")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(completed ? "Done" : "Close") {
            stop()
            dismiss()
          }
        }
      }
    }
    .fileImporter(isPresented: $picker, allowedContentTypes: [.folder]) { result in
      do { read(try result.get(), restore: false) } catch { message = error.localizedDescription }
    }
    .onChange(of: privacy.appLocked) { _, locked in
      if locked {
        stop()
        dismiss()
      }
    }
    .onChange(of: scenePhase) { _, phase in if phase == .background { stop() } }
    .onDisappear { stop() }
  }
  private func stop() {
    password = ""
    job?.cancel()
    chosen = nil
    package = nil
  }
  private func read(_ folder: URL, restore: Bool, verifyOnly: Bool = false) {
    guard !privacy.appLocked, job == nil else { return }
    let pass = password
    let expected = package
    let key = selection
    if !restore && !verifyOnly {
      chosen = nil
      package = nil
      selection = ""
    }
    message = nil
    job = Task {
      let scoped = folder.startAccessingSecurityScopedResource()
      defer {
        if scoped { folder.stopAccessingSecurityScopedResource() }
        job = nil
      }
      do {
        let work = Task.detached(priority: .userInitiated) {
          () throws -> (PortableNotes, PortableNotes.Prepared?) in
          try Task.checkCancellation()
          let (details,cipher) = try PortableNotes.readPackage(at: folder, password:pass)
          if restore || verifyOnly {
            guard let expected, details == expected else { throw PortableNotes.changed }
            return (details, try details.prepare(from: folder, selection: verifyOnly ? "" : key, cipher:cipher))
          }
          return (details, nil)
        }
        let (details, batch) = try await withTaskCancellationHandler(
          operation: { try await work.value }, onCancel: { work.cancel() })
        defer { batch?.remove() }
        try Task.checkCancellation()
        guard !privacy.appLocked else { return }
        if verifyOnly {
          guard let batch else { throw PortableNotes.bad }
          try PortableNotes.testRestore(batch)
          message = "Verified by restoring all included notes and files into a temporary library. Your library was unchanged."
        } else if let batch {
          let title = try store.importPortable(batch)
          message = "Imported \(batch.manifest.notes.count) notes into \(title)."
          completed = true
        } else {
          chosen = folder
          package = details
        }
      } catch is CancellationError { return } catch { message = error.localizedDescription }
    }
  }
}
