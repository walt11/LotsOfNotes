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
                        let choice = Binding(get:{ candidates.contains { $0.id == selected } ? selected : "" },
                                             set:{ selected = $0 })
                        Picker("Single note", selection: choice) {
                            Text("Choose a note").tag("")
                            ForEach(candidates) { note in
                                Text(note.title.isEmpty ? "Untitled" : note.title).tag(note.id)
                            }
                        }.pickerStyle(.navigationLink)
                    }
                }
            } footer: {
                Text(privacy.appLockEnabled ? "App lock hides note content from widgets." :
                     "Recent notes shows four personal note titles. Single note shows a short preview of the note you choose. Locked and shared notes stay private.")
            }
        }.navigationTitle("Widgets")
    }
}
