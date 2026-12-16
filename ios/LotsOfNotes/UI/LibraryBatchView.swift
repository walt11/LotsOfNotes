import SwiftUI

struct LibraryBatchView: View {
  enum Mode: Hashable {
    case arrange(String)
    case merge
  }
  let mode: Mode
  let noteIDs: [String]
  let spaceID: String
  let onMerged: (LibraryNote) -> Void
  @EnvironmentObject private var store: LibraryStore
  @EnvironmentObject private var privacy: MobilePrivacy
  @Environment(\.dismiss) private var dismiss
  @State private var ordered: [String] = []
  @State private var versions: [String: Int64] = [:]
  @State private var previousOrder: [String]?
  @State private var title = ""
  @State private var problem: String?
  @State private var ready = false

  private var selected: [LibraryNote] { ordered.compactMap { store.note(id: $0) } }
  private var candidates: [LibraryNote] {
    noteIDs.compactMap { store.note(id: $0) }.filter { store.canMerge($0, in: spaceID) }
  }
  var body: some View {
    NavigationStack {
      Group {
        if privacy.appLocked || store.applicationLocked {
          ContentUnavailableView("Library locked", systemImage: "lock")
        } else {
          switch mode {
          case .arrange:
            List {
              let pinned = selected.filter(\.pinned)
              if !pinned.isEmpty { Section("Pinned") { arrangeRows(pinned) } }
              Section(pinned.isEmpty ? "" : "Notes") { arrangeRows(selected.filter { !$0.pinned }) }
            }
          case .merge:
            List {
              if selected.count != ordered.count {
                Section {
                  Text("Some notes are no longer available. Refresh to keep the remaining selection.")
                  Button("Refresh changed notes") { refreshSelection() }
                }
              }
              Section("New note") {
                TextField("Merged note", text: $title).accessibilityLabel("Merged note title")
                if let first = selected.first,
                  let book = store.visibleNotebooks.first(where: { $0.id == first.notebookID })
                {
                  LabeledContent("Notebook", value: book.title)
                }
              }
              if !ordered.isEmpty {
                Section("Combined text preview") {
                  DisclosureGroup("Preview before merging") {
                    ForEach(selected) { row in
                      Text(name(row)).bold()
                      Text(MobileNoteText.plain(row.body,markup:row.markupLanguage))
                    }
                  }
                }
                Section("Merge order") {
                  ForEach(selected) { note in
                    HStack {
                      Button {
                        deselect(note.id)
                      } label: {
                        Image(systemName: "minus.circle.fill").foregroundStyle(.red)
                      }.buttonStyle(.borderless).accessibilityLabel("Remove " + name(note))
                      Text(name(note))
                    }
                  }.onMove { from, to in
                    var values = selected.map(\.id)
                    values.move(fromOffsets: from, toOffset: to)
                    ordered = values
                  }
                }
              }
              Section {
                ForEach(candidates.filter { !ordered.contains($0.id) }) { note in
                  let eligible = selected.first.map { $0.shareID == note.shareID } ?? true
                  Button {
                    ordered.append(note.id)
                    versions[note.id] = note.updatedAt
                  } label: {
                    HStack {
                      Image(systemName: "plus.circle").foregroundStyle(
                        eligible ? Color.accentColor : .secondary)
                      Text(name(note)).foregroundStyle(eligible ? Color.primary : .secondary)
                      if !eligible {
                        Spacer()
                        Image(systemName: "person.2.slash").foregroundStyle(.secondary)
                      }
                    }
                  }.disabled(!eligible)
                }
              } header: {
                Text("Choose notes")
              } footer: {
                Text(
                  "The new note keeps the selected sections in this order. Your original notes stay in place."
                )
              }
            }
          }
        }
      }
      .environment(\.editMode, .constant(.active))
      .navigationTitle(mode == .merge ? "Merge notes" : "Arrange notes")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button(mode == .merge ? "Merge" : "Done") { commit() }
            .disabled(
              !ready || privacy.appLocked
                || (mode == .merge ? selected.count < 2 || selected.count != ordered.count : false)
            )
            .accessibilityIdentifier("library.batchCommit")
        }
      }
    }
    .onAppear {
      guard !ready else { return }
      if case .arrange(let id) = mode {
        ordered = noteIDs
        previousOrder = store.manualOrders[id]
      }
      ready = true
    }
    .onChange(of: privacy.appLocked) { _, locked in if locked { dismiss() } }
    .onChange(of: store.isUnlocked) { old, new in if old && !new { dismiss() } }
    .alert(
      "Couldn’t finish",
      isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })
    ) {
      Button("Keep editing",role:.cancel) { problem = nil }
      Button("Refresh changed notes") { refreshSelection() }
    } message: {
      Text(problem ?? "")
    }
  }

  private func name(_ note: LibraryNote) -> String { note.title.isEmpty ? "Untitled" : note.title }
  private func deselect(_ id: String) {
    ordered.removeAll { $0 == id }
    versions[id] = nil
  }

  @ViewBuilder private func arrangeRows(_ group: [LibraryNote]) -> some View {
    ForEach(group) { note in Text(name(note)).accessibilityIdentifier("library.arrange." + note.id)
    }
    .onMove { from, to in
      var moved = group.map(\.id)
      moved.move(fromOffsets: from, toOffset: to)
      let affected = Set(moved)
      var iterator = moved.makeIterator()
      ordered = ordered.map { id in affected.contains(id) ? (iterator.next() ?? id) : id }
    }
  }
  private func refreshSelection() {
    switch mode {
    case .merge:
      let eligible = Set(candidates.map(\.id))
      ordered = ordered.filter { eligible.contains($0) }
      versions = Dictionary(uniqueKeysWithValues:selected.map { ($0.id,$0.updatedAt) })
    case .arrange(let id):
      let current = store.visibleNotes.filter {
        $0.deletedAt == 0 && ($0.notebookID == id || $0.notebookIDs.contains(id))
      }.map(\.id)
      let existing = Set(ordered), live = Set(current)
      ordered = ordered.filter { live.contains($0) } + current.filter { !existing.contains($0) }
      previousOrder = store.manualOrders[id]
    }
    problem = nil
  }

  private func commit() {
    do {
      guard !privacy.appLocked else { throw LibraryError.unavailable }
      switch mode {
      case .arrange(let id):
        try store.arrangeNotes(notebookID: id, orderedIDs: ordered, previousOrder: previousOrder)
        dismiss()
      case .merge:
        let merged = try store.mergeNotes(
          ordered, versions: versions, title: title, spaceID: spaceID)
        dismiss()
        onMerged(merged)
      }
    } catch {
      let changed = selected.filter { versions[$0.id] != nil && versions[$0.id] != $0.updatedAt }.map(name)
      let missing = ordered.count - selected.count
      problem = ([error.localizedDescription] +
        (changed.isEmpty ? [] : ["Changed notes — " + changed.joined(separator:", ")]) +
        (missing > 0 ? ["Unavailable notes — \(missing)"] : []) +
        ["Refresh keeps your order, removes unavailable notes and loads current versions. Review before saving again."])
        .joined(separator:"\n")
    }
  }
}
