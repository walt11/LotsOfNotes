import Combine
import SwiftUI
import PhotosUI
import ImageIO
import UniformTypeIdentifiers

// Only inspect the downsampled image. A white area must touch the perimeter to
// be removed, so lettering and highlights enclosed by the artwork stay white.
private enum CoverThumbnail {
    static func hasAlpha(_ image: CGImage) -> Bool {
        switch image.alphaInfo {
        case .none, .noneSkipFirst, .noneSkipLast: return false
        default: return true
        }
    }

    private static func clearPaper(_ pixels: UnsafeMutablePointer<UInt8>, width w: Int, height h: Int) -> Bool {
        guard w > 2, h > 2 else { return false }
        let count = w * h
        func darkest(_ i: Int) -> Int { Int(min(pixels[4*i], pixels[4*i+1], pixels[4*i+2])) }
        func white(_ i: Int) -> Bool {
            let low = darkest(i)
            return low >= 235 && Int(max(pixels[4*i], pixels[4*i+1], pixels[4*i+2])) - low <= 12
        }
        func neighbors(_ i: Int, _ visit: (Int) -> Void) {
            if i % w > 0 { visit(i - 1) }
            if i % w < w - 1 { visit(i + 1) }
            if i >= w { visit(i - w) }
            if i < count - w { visit(i + w) }
        }

        // Require both a predominantly white perimeter and a contrasting subject.
        var edges = [Int]()
        for x in 0..<w { edges.append(x); edges.append(count - w + x) }
        for y in 1..<(h-1) { edges.append(y*w); edges.append(y*w + w-1) }
        var stack = edges.filter(white)
        guard stack.count * 10 >= edges.count * 7 else { return false }
        var contrasted = 0
        for i in 0..<count {
            let alpha = Int(pixels[4*i+3])
            if alpha >= 128 && darkest(i) * 255 <= 200 * alpha {
                contrasted += 1
                if contrasted * 200 >= count { break }
            }
        }
        guard contrasted * 200 >= count else { return false }

        // Mark the fringe separately so it cannot bleed into the flood fill
        // or be used as the reference color for another edge pixel.
        var fringe = [Int]()
        var marked = [Bool](repeating: false, count: count)
        for i in stack { marked[i] = true }
        while let i = stack.popLast() {
            for channel in 0...3 { pixels[4*i+channel] = 0 }
            neighbors(i) { next in
                guard !marked[next] else { return }
                marked[next] = true
                if white(next) { stack.append(next) }
                else { fringe.append(next) }
            }
        }
        // Undo the white matte on antialiased edges. Subtract the estimated
        // white contribution from each channel of a premultiplied RGBA pixel.
        for i in fringe where pixels[4*i+3] == 255 {
            let shade = darkest(i)
            guard shade > 48 else { continue }
            var ink = shade
            neighbors(i) { j in
                if !marked[j] && pixels[4*j+3] == 255 { ink = min(ink, darkest(j)) }
            }
            guard ink < shade else { continue }
            let matte = UInt8(255 * (shade - ink) / (255 - ink))
            for channel in 0...3 { pixels[4*i+channel] -= matte }
        }
        return true
    }

    static func prepare(_ data: Data, removeWhite: Bool) throws -> CGImage {
        try process(data, removeWhite: removeWhite).image
    }

    static func process(_ data: Data, removeWhite: Bool) throws -> (image: CGImage, cleaned: Bool) {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 560
              ] as CFDictionary) else { throw CocoaError(.fileReadCorruptFile) }
        let w = thumb.width, h = thumb.height, count = w * h
        let bounds = CGRect(x: 0, y: 0, width: w, height: h)
        let format = CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8,
                                      bytesPerRow: w * 4, space: colorSpace, bitmapInfo: format),
              let pixels = context.data?.assumingMemoryBound(to: UInt8.self) else { throw CocoaError(.fileReadUnknown) }
        context.draw(thumb, in: bounds)
        defer { withExtendedLifetime(context) {} }
        let cleaned = removeWhite && clearPaper(pixels, width: w, height: h)

        // A PNG may have an alpha channel without any transparency. Keep those
        // images full-bleed, just like JPEG photos, both in preview and on disk.
        var clear = false
        var minX = w, minY = h, maxX = -1, maxY = -1
        for i in 0..<count {
            let alpha = pixels[4*i+3]
            if alpha < 255 { clear = true }
            guard alpha > 0 else { continue }
            minX = min(minX, i % w); maxX = max(maxX, i % w)
            minY = min(minY, i / w); maxY = max(maxY, i / w)
        }
        guard maxX >= minX else { throw CocoaError(.fileReadCorruptFile) }
        if !clear {
            if !hasAlpha(thumb) { return (thumb, false) }
            guard let opaque = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8,
                                         bytesPerRow: 0, space: colorSpace, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
            else { throw CocoaError(.fileReadUnknown) }
            opaque.draw(thumb, in: bounds)
            guard let image = opaque.makeImage() else { throw CocoaError(.fileReadUnknown) }
            return (image, false)
        }
        let crop = CGRect(x: minX - 1, y: minY - 1, width: maxX - minX + 3, height: maxY - minY + 3)
        guard let artwork = context.makeImage()?.cropping(to: crop.intersection(bounds)) else { throw CocoaError(.fileReadUnknown) }
        return (artwork, cleaned)
    }
}

@MainActor
final class MobileBookCovers: ObservableObject {
    @Published private(set) var choices = UserDefaults.standard.dictionary(forKey: "mobile.bookCovers") as? [String: String] ?? [:]
    @Published private var synced: [String:String] = [:]
    private static let landscapes = ["blue","teal","amber","violet","green","coral","slate","rose"]
    private let images = NSCache<NSString, UIImage>()
    private static let erased = Notification.Name("MobileBookCovers.erased")
    private var observer: AnyCancellable?
    init() {
        observer = NotificationCenter.default.publisher(for: Self.erased).sink { [weak self] _ in
            self?.choices = [:]
            self?.synced = [:]
            self?.images.removeAllObjects()
        }
    }
    static func eraseAll() {
        UserDefaults.standard.removeObject(forKey: "mobile.bookCovers")
        if let base = try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: false) {
            try? FileManager.default.removeItem(at: base.appendingPathComponent("NotebookCovers", isDirectory: true))
        }
        NotificationCenter.default.post(name: erased, object: nil)
    }
    static let colors = ["Coast", "Meadow", "Dusk", "Desert", "Orchard", "Glacier", "Rose", "Midnight"]
    private func url(_ id: String) throws -> URL {
        guard id.utf8.count == 32, id.utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { throw LibraryError.invalidID }
        let dir = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("NotebookCovers", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        // The new file holds the chosen PNG or JPEG verbatim. Only legacy .jpg
        // covers need background detection on load, never an opted-out photo.
        return dir.appendingPathComponent(id + ".cover")
    }
    private func legacy(_ file: URL) -> URL { file.deletingPathExtension().appendingPathExtension("jpg") }
    func style(_ id: String) -> String {
        if let value = synced[id] {
            if value.hasPrefix("data:image/") { return "Photo" }
            if let index = Self.landscapes.firstIndex(of:value) { return Self.colors[index] }
            if Self.styles.contains(value) { return value }
        }
        return choices[id] ?? Self.colors[(Int(id.prefix(3), radix: 16) ?? 0) % Self.colors.count]
    }
    func image(_ id: String) -> UIImage? {
        guard style(id) == "Photo" else { return nil }
        if let value = synced[id], value.hasPrefix("data:image/") {
            if let image = images.object(forKey:id as NSString) { return image }
            guard value.hasPrefix("data:image/png;base64,") || value.hasPrefix("data:image/jpeg;base64,"),
                  let tail = value.split(separator:",",maxSplits:1).last,
                  let bytes = Data(base64Encoded:String(tail)),
                  let image = try? Self.preparePhoto(bytes,removeWhite:false) else { return nil }
            images.setObject(image,forKey:id as NSString)
            return image
        }
        if let img = images.object(forKey: id as NSString) { return img }
        guard let file = try? url(id) else { return nil }
        let image: UIImage?
        if let data = try? Data(contentsOf: file) {
            image = UIImage(data: data)
        } else if let data = try? Data(contentsOf: legacy(file)) {
            image = (try? Self.preparePhoto(data)) ?? UIImage(data: data)
        } else { return nil }
        if let image { images.setObject(image, forKey: id as NSString) }
        return image
    }
    private func wireStyle(_ style: String) -> String {
        Self.colors.firstIndex(of:style).map { Self.landscapes[$0] } ?? style
    }
    private func wirePhoto(_ image: UIImage) throws -> String {
        let art = Self.isArtwork(image)
        guard let bytes = art ? image.pngData() : image.jpegData(compressionQuality:0.84)
        else { throw CocoaError(.fileWriteUnknown) }
        return (art ? "data:image/png;base64," : "data:image/jpeg;base64,") + bytes.base64EncodedString()
    }
    func update(_ values: [String:String]) {
        if synced != values {
            images.removeAllObjects()
            synced = values
        }
    }
    func migrate(_ store: LibraryStore) throws {
        guard !store.applicationLocked else { return }
        update(store.coverValues)
        var seeds = [String:String]()
        for (id, choice) in choices where synced[id] == nil && store.canRead(notebookID:id) {
            if choice == "Photo", let thumbnail = image(id) {
                seeds[id] = try wirePhoto(thumbnail)
            } else if Self.styles.contains(choice) { seeds[id] = wireStyle(choice) }
        }
        try store.migrateAppearance(covers:seeds)
        update(store.coverValues)
    }
    func set(_ style: String, for id: String, store: LibraryStore) throws {
        guard Self.styles.contains(style) else { throw LibraryError.invalidID }
        try store.setNotebookCover(wireStyle(style),id:id)
        update(store.coverValues)
    }
    nonisolated static func preparePhoto(_ data: Data, removeWhite: Bool = true) throws -> UIImage {
        UIImage(cgImage: try CoverThumbnail.prepare(data, removeWhite: removeWhite))
    }
    nonisolated static func photoPreview(_ data: Data) throws -> (clean: UIImage, original: UIImage?) {
        let result = try CoverThumbnail.process(data, removeWhite: true)
        let original = result.cleaned ? try preparePhoto(data, removeWhite: false) : nil
        return (UIImage(cgImage: result.image), original)
    }
    nonisolated static func isArtwork(_ image: UIImage) -> Bool {
        image.cgImage.map(CoverThumbnail.hasAlpha) ?? false
    }
    func setPhoto(_ image: UIImage, for id: String, store: LibraryStore) throws {
        try store.setNotebookCover(wirePhoto(image),id:id)
        update(store.coverValues)
    }

}

extension MobileBookCovers {
    // Keep the original landscape names and index order stable for existing libraries.
    private static let solidColors = [
        "ruby", "orange", "gold", "emerald", "lagoon", "cobalt", "iris", "graphite",
        "blush", "peach", "butter", "mint", "seafoam", "ice", "lilac", "silver"
    ]
    static let folders = ["folder-sky", "folder-manila", "folder-sage", "folder-coral",
                          "folder-plum", "folder-projects", "folder-archive", "folder-canvas"]
        + solidColors.map { "folder-" + $0 }
    static let notebooks = ["book-spiral", "book-leather", "book-navy", "book-linen",
                            "book-marble", "book-field", "book-cherry", "book-grid"]
        + solidColors.map { "book-" + $0 }
    static let styles = folders + notebooks + colors

    static func title(_ style: String) -> String {
        switch style {
        case "book-marble": return "Composition"
        case "book-field": return "Field notes"
        default: return String(style.split(separator: "-").last ?? "").capitalized
        }
    }
}

struct MobileBookCover: View {
    let style: String
    var photo: UIImage?
    var width: CGFloat
    private let palettes = [
        [0x90BDD0,0xA9D1C5,0x527F90,0x294F68], [0xA0C3AE,0xDDE7BB,0x719D74,0x426B68],
        [0x9794BB,0xEDC5BA,0x917D9F,0x575A81], [0xE2B48A,0xF6D399,0xC98468,0x975C46],
        [0xB9C998,0xE3D89F,0x89A569,0x5A7760], [0xA8CCD8,0xCFDEDD,0x81A8B2,0x5C798C],
        [0xD6A8B1,0xF2CBC2,0xB68198,0x875F82], [0x717C9B,0xA0AFC0,0x667A90,0x38495F],
    ]
    var body: some View {
        Group {
            if let photo, MobileBookCovers.isArtwork(photo) {
                // A transparent image is itself the icon. Do not draw a page or spine behind it.
                Image(uiImage: photo).renderingMode(.original).resizable().scaledToFit()
                    .frame(width: width * 1.22, height: width * 1.22)
            } else if photo == nil, (MobileBookCovers.folders.contains(style) || MobileBookCovers.notebooks.contains(style)),
                      let design = UIImage(named: "covers/" + style + ".webp") {
                Image(uiImage: design).renderingMode(.original).resizable().scaledToFit()
                    .frame(width: width * 1.25, height: width * 1.29)
                    .shadow(color: .black.opacity(0.14), radius: width > 45 ? 1.65 : 0.4, y: width > 45 ? 1.5 : 0.5)
            } else {
                boundCover
            }
        }
        .frame(width: width * 1.25, height: width * 1.29)
        .accessibilityHidden(true)
    }

    private var boundCover: some View {
        let palette = palettes[MobileBookCovers.colors.firstIndex(of: style) ?? 0].map { rgb in
            Color(red: Double((rgb >> 16) & 255)/255, green: Double((rgb >> 8) & 255)/255, blue: Double(rgb & 255)/255)
        }
        return ZStack {
            if let photo {
                Image(uiImage: photo).renderingMode(.original).resizable().scaledToFill()
            } else {
                Canvas { context, size in
                    let w = size.width, h = size.height
                    context.fill(Path(CGRect(origin: .zero, size: size)), with: .linearGradient(
                        Gradient(colors: [palette[0], palette[1]]), startPoint: .zero, endPoint: CGPoint(x: 0, y: h)))
                    context.fill(Path(ellipseIn: CGRect(x: w*0.59, y: h*0.18, width: w*0.23, height: w*0.23)), with: .color(.white.opacity(0.7)))
                    for i in 0..<2 {
                        var ridge = Path()
                        ridge.move(to: CGPoint(x: 0, y: h))
                        ridge.addLine(to: CGPoint(x: 0, y: h * (i == 0 ? 0.69 : 0.83)))
                        ridge.addQuadCurve(to: CGPoint(x: w, y: h * (i == 0 ? 0.58 : 0.76)),
                                           control: CGPoint(x: w * (i == 0 ? 0.6 : 0.3), y: h * (i == 0 ? 0.34 : 1.04)))
                        ridge.addLine(to: CGPoint(x: w, y: h)); ridge.closeSubpath()
                        context.fill(ridge, with: .color(palette[i+2]))
                    }
                }
            }
        }
        .frame(width: width, height: width*1.29).clipped()
        .overlay(alignment: .leading) { Rectangle().fill(.black.opacity(0.16)).frame(width: max(1,width*0.085)) }
        .overlay(alignment: .bottom) { Rectangle().fill(.white.opacity(0.55)).frame(height: max(1,width*0.023)) }
        .clipShape(RoundedRectangle(cornerRadius: max(1,width*0.065)))
        .overlay { RoundedRectangle(cornerRadius: max(1,width*0.065)).strokeBorder(.black.opacity(0.11), lineWidth: 0.5) }
        .shadow(color: .black.opacity(0.11), radius: width>50 ? 3 : 0.6, y: 1)
    }
}
