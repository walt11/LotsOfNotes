import Foundation

/// Ordered, duplicate-aware comparison of a current server note and a local draft.
/// Mirrors app/conflict-compare.js. The result contains only zero-based indexes.
struct ConflictComparison {
  struct Change: Equatable {
    let current: Int?
    let local: Int?
    var label: String {
      if current == nil { return "Added" }
      if local == nil { return "Removed" }
      return "Moved"
    }
    var location: String {
      if let current, let local { return "Moved from paragraph \(current + 1) to \(local + 1)" }
      if let local { return "Added at paragraph \(local + 1)" }
      if let current { return "Removed at paragraph \(current + 1)" }
      return ""
    }
  }
  private struct Pair {
    let current: Int
    let local: Int
    let previous: Int?
  }

  private(set) var current = [Int:Change]()
  private(set) var local = [Int:Change]()
  private(set) var changes = [Change]()

  init(current before: [String], local after: [String]) {
    let positions = Dictionary(grouping: before.indices, by: { before[$0] })
    let sparse = after.reduce(0, { $0 + (positions[$1]?.count ?? 0) }) <= 160_000
    var anchors = [Int](), pairs = [Pair](), occurrence = [String:Int]()
    for (i, line) in after.enumerated() {
      guard let matches = positions[line] else { continue }
      // Longest increasing sequence of matches. Bound work on extremely
      // repetitive notes by matching the first occurrence to the first, etc.
      let start = sparse ? 0 : occurrence[line, default: 0]
      let end = sparse ? matches.count : min(start + 1, matches.count)
      if !sparse { occurrence[line] = end }
      for n in (start..<end).reversed() {
        let index = matches[n]
        var lo = 0, hi = anchors.count
        while lo < hi {
          let mid = (lo + hi) / 2
          if pairs[anchors[mid]].current < index { lo = mid + 1 } else { hi = mid }
        }
        if lo < anchors.count && pairs[anchors[lo]].current == index { continue }
        pairs.append(Pair(current: index, local: i, previous: lo > 0 ? anchors[lo - 1] : nil))
        if lo == anchors.count { anchors.append(pairs.count - 1) }
        else { anchors[lo] = pairs.count - 1 }
      }
    }
    var aligned = Set<Int>(), retained = Set<Int>()
    var cursor = anchors.last
    while let index = cursor {
      let pair = pairs[index]
      aligned.insert(pair.current)
      retained.insert(pair.local)
      cursor = pair.previous
    }
    var next = [String:Int]()
    for (i, line) in after.enumerated() where !retained.contains(i) {
      let matches = positions[line] ?? []
      var n = next[line, default: 0]
      while n < matches.count && aligned.contains(matches[n]) { n += 1 }
      next[line] = n + 1
      let edit = Change(current: n < matches.count ? matches[n] : nil, local: i)
      changes.append(edit)
      if let index = edit.current { current[index] = edit }
      local[i] = edit
    }
    for i in before.indices where !aligned.contains(i) && current[i] == nil {
      let edit = Change(current: i, local: nil)
      current[i] = edit
      changes.append(edit)
    }
  }
}
