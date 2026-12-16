import SwiftUI

extension LibraryStore {
    func eligibleWidgetNotes() -> [LibraryNote] {
        let templateIDs = Set(templates.map(\.id))
        return visibleNotes.filter {
            $0.deletedAt == 0 && !$0.isConflict && $0.shareID.isEmpty && !templateIDs.contains($0.id) && !isProtected(noteID: $0.id)
        }.sorted { $0.updatedAt == $1.updatedAt ? $0.id < $1.id : $0.updatedAt > $1.updatedAt }
    }
}

struct WidgetPrivacySettings: View {
    @EnvironmentObject private var store: LibraryStore
    @EnvironmentObject private var privacy: MobilePrivacy
    @AppStorage("widgets.showTitles") private var allowed = false
    @AppStorage("widgets.scope") private var scope = "all"
    @AppStorage("widgets.selectedNote") private var selected = ""

    var body: some View {
        Form {
            Section {
                Toggle("Show notes on Home Screen", isOn: $allowed).disabled(privacy.appLockEnabled)
                if allowed && !privacy.appLockEnabled {
                    let candidates = store.eligibleWidgetNotes()
                    if candidates.isEmpty {
                        Label("Create a private note to show it here.", systemImage:"doc.text")
                            .font(.subheadline).foregroundStyle(.secondary)
                    } else {
                        let books = Set(candidates.flatMap { Array($0.notebookIDs)+[$0.notebookID] })
                        let tags = Set(candidates.flatMap { $0.tagIDs })
                        Picker("Recent notes list",selection:$scope) {
                            Text("All eligible notes").tag("all")
                            Text("Pinned").tag("pinned")
                            Text("Quick Access").tag("starred")
                            ForEach(store.visibleNotebooks.filter { books.contains($0.id) && !$0.locked && $0.shareID.isEmpty }) { book in
                                Text(book.title).tag("book."+book.id)
                            }
                            ForEach(store.tags.filter { tags.contains($0.id) }) { tag in
                                Text("#"+tag.title).tag("tag."+tag.id)
                            }
                        }.pickerStyle(.navigationLink)
                        NavigationLink {
                            WidgetNoteChoices(choosingDefault:true)
                        } label: {
                            let current = candidates.first { $0.id == selected }
                            LabeledContent("Default note",value:current.map { $0.title.isEmpty ? "Untitled" : $0.title } ?? "Choose a note")
                        }
                        NavigationLink("Notes available to widgets") {
                            WidgetNoteChoices()
                        }
                    }
                }
            } footer: {
                Text(privacy.appLockEnabled ? "App lock hides note content from widgets." :
                     "Recent notes shows titles only. Single Note can display up to 720 characters from each allowed note. Touch and hold a widget, then choose Edit Widget to pick its note.")
            }
        }.navigationTitle("Widgets")
    }
}

private struct WidgetNoteChoices: View {
    var choosingDefault = false
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var store: LibraryStore
    @EnvironmentObject private var privacy: MobilePrivacy
    @AppStorage("widgets.showTitles") private var allowed = false
    @AppStorage("widgets.selectedNote") private var selected = ""
    @AppStorage("widgets.additionalNotes") private var additional = ""
    @State private var search = ""
    @State private var allowedOnly = false

    var body: some View {
        List {
            if allowed && !privacy.appLockEnabled {
                let ids = Set(additional.split(separator: ",").map(String.init))
                let notebooks = Dictionary(uniqueKeysWithValues: store.visibleNotebooks.map { ($0.id, $0.title) })
                let candidates = store.eligibleWidgetNotes().filter { note in
                    let included = note.id == selected || ids.contains(note.id)
                    let name = note.title.isEmpty ? "Untitled" : note.title
                    return (!allowedOnly || included) && (search.isEmpty || name.localizedStandardContains(search)
                        || notebooks[note.notebookID]?.localizedStandardContains(search) == true)
                }
                if choosingDefault {
                    Button("No default note") { selected = ""; dismiss() }
                }
                Picker("Show", selection: $allowedOnly) {
                    Text("All notes").tag(false)
                    Text("Allowed").tag(true)
                }.pickerStyle(.segmented)
                if candidates.isEmpty {
                    Text(search.isEmpty ? "Choose notes under All notes to make them available." : "No matching notes.")
                        .foregroundStyle(.secondary)
                }
                Section {
                    ForEach(candidates) { note in
                        let isDefault = note.id == selected
                        Button {
                            if choosingDefault { selected = note.id; dismiss(); return }
                            var updated = ids
                            if !updated.insert(note.id).inserted { updated.remove(note.id) }
                            additional = updated.sorted().joined(separator: ",")
                        } label: {
                            HStack {
                                Image(systemName: isDefault || (!choosingDefault && ids.contains(note.id)) ? "checkmark.circle.fill" : "circle")
                                    .accessibilityHidden(true)
                                VStack(alignment: .leading, spacing: 3) {
                                    Text(note.title.isEmpty ? "Untitled" : note.title).foregroundStyle(.primary)
                                    let edited = Date(timeIntervalSince1970: Double(note.updatedAt) / 1000)
                                    Text([notebooks[note.notebookID], edited.formatted(date: .abbreviated, time: .shortened)]
                                        .compactMap { $0 }.joined(separator: " · "))
                                        .font(.caption).foregroundStyle(.secondary)
                                }
                                .multilineTextAlignment(.leading)
                                Spacer()
                                if isDefault { Text("Default").foregroundStyle(.secondary) }
                            }
                        }
                        .disabled(isDefault)
                        .accessibilityValue(isDefault || (!choosingDefault && ids.contains(note.id)) ? "Allowed" : "Off")
                    }
                } header: {
                    Text(choosingDefault ? "Choose the default widget note" : "Choose notes for Single Note widgets")
                } footer: {
                    Text(choosingDefault ? "Widgets set to use the default will show this note. Locked and shared notes stay private." : "The default note is always available. To remove it, change Default note first. Locked and shared notes stay private.")
                }
            }
        }
        .navigationTitle(choosingDefault ? "Default note" : "Widget notes")
        .searchable(text: $search, prompt: "Find a note or notebook")
    }
}
