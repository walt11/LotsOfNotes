import AppKit
import Foundation

// Render system symbols at 3x so toolbar controls remain crisp at Retina sizes.
let symbols = [
    "link": "link", "export": "square.and.arrow.up", "window": "macwindow",
    "globe": "globe", "print": "printer",
    "notes": "note.text", "star": "star", "starred": "star.fill",
    "book": "book.closed", "books": "books.vertical", "tags": "number",
    "trash": "trash", "search": "magnifyingglass", "new-note": "square.and.pencil",
    "new-book": "plus", "tasks": "checklist", "shared": "person.2", "pin": "pin",
    "pinned": "pin.fill", "sync": "arrow.triangle.2.circlepath", "settings": "gearshape",
    "focus": "arrow.up.left.and.arrow.down.right", "unfocus": "arrow.down.right.and.arrow.up.left",
    "more": "ellipsis.circle", "sort": "arrow.up.arrow.down", "info": "info.circle",
    "chevron": "chevron.right", "down": "chevron.down", "sidebar": "sidebar.left",
    "close": "xmark", "check": "checkmark", "back": "chevron.backward",
    "attach": "paperclip", "envelope": "envelope", "move": "folder", "copy": "doc.on.doc",
    "restore": "arrow.uturn.backward", "cloud": "cloud", "warning": "exclamationmark.circle",
    "people": "person.2.fill", "lock": "lock", "text": "textformat", "leaf": "leaf",
    "clock": "clock", "list": "list.bullet", "compose": "pencil.and.outline"
]
let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
for (key, symbol) in symbols {
    guard let image = NSImage(systemSymbolName: symbol, accessibilityDescription: nil)?
        .withSymbolConfiguration(.init(pointSize: 22, weight: .regular)) else {
        fatalError("Unknown symbol: \(symbol)")
    }
    let side = 72
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side,
                               bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                               colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let factor = 66 / max(image.size.width, image.size.height)
    let size = CGSize(width: image.size.width * factor, height: image.size.height * factor)
    image.draw(in: CGRect(x: (72-size.width)/2, y: (72-size.height)/2, width: size.width, height: size.height))
    NSGraphicsContext.restoreGraphicsState()
    try rep.representation(using: .png, properties: [:])!.write(to: directory.appendingPathComponent(key + ".png"))
}
