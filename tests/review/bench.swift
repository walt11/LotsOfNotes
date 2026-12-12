import Foundation

@main struct Measurement {
  @MainActor static func main() throws {
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let f = String(repeating: "f", count: 32)
    let contents = String(repeating: "w", count: 1024)
    for count in [100, 1000, 5000] {
      let st = try LibraryStore(directory: root.appendingPathComponent(String(count)))
      var updates = [
        JoplinDeltaMutation.upsert(
          JoplinSyncItem(id: f, type: 2, title: "Test", body: "", fields: ["updated_time": "10"]))
      ]
      for i in 1...count {
        let note = JoplinSyncItem(
          id: String(format: "%032x", i), type: 1, title: "note \(i)", body: contents,
          fields: ["parent_id": f, "markup_language": "2", "updated_time": "\(i+1000)"])
        updates.append(.upsert(note))
      }
      try st.applySyncPage(updates, cursor: "1", account: "test")
      var times = [Double]()
      var acks = [Double]()
      for i in 0..<24 {
        let note = st.notes.first!
        let start = Date()
        try st.saveNote(
          id: note.id, title: note.title, body: contents + String(i),
          expectedUpdatedAt: note.updatedAt)
        times.append(-start.timeIntervalSinceNow * 1000)
        let token = st.pendingSyncItems().first!.token
        let next = Date()
        try st.acknowledgeSync(token: token)
        acks.append(-next.timeIntervalSinceNow * 1000)
      }
      print(
        count, "notes", st.notes.count, "median save ms", times.sorted()[12], "median ack ms",
        acks.sorted()[12])
    }
  }
}
