import Foundation
import ImageIO
import PDFKit
import UIKit

enum AttachmentThumbnail {
    static func kind(_ mime: String, title: String = "") -> String {
        let type = mime.lowercased().components(separatedBy: ";")[0].trimmingCharacters(in: .whitespacesAndNewlines)
        if ["application/vnd.ms-xpsdocument", "application/oxps", "application/xps", "application/vnd.openxps"].contains(type)
            || ["xps", "oxps"].contains((title as NSString).pathExtension.lowercased()) { return "xps" }
        if type == "application/pdf" { return "pdf" }
        if type.hasPrefix("image/") && type != "image/svg+xml" { return "image" }
        if type.hasPrefix("text/") || type == "application/json" { return "text" }
        return "file"
    }

    static func limit(_ kind: String) -> Int64 {
        switch kind {
        case "xps": return 64 * 1024 * 1024
        case "pdf": return 24 * 1024 * 1024
        case "image": return 16 * 1024 * 1024
        case "text": return 256 * 1024
        default: return 0
        }
    }

    // Only a bounded range crosses the WebKit bridge, even on the largest page.
    static func xpsRange(url: URL, offset: Int, length: Int, expectedSize: Int, maximum: Int64 = limit("xps")) throws -> Data {
        guard expectedSize > 0, expectedSize <= maximum, (1...262144).contains(length),
              offset >= 0, offset <= expectedSize - length else { throw CocoaError(.fileReadCorruptFile) }
        let file = try FileHandle(forReadingFrom: url)
        defer { try? file.close() }
        guard try file.seekToEnd() == UInt64(expectedSize) else { throw CocoaError(.fileReadCorruptFile) }
        try file.seek(toOffset: UInt64(offset))
        guard let data = try file.read(upToCount: length), data.count == length else {
            throw CocoaError(.fileReadCorruptFile)
        }
        return data
    }

    struct Result: Sendable {
        var text: String?
        var png: Data?
        var xpsSize: Int?
        var pageCount = 1
    }

    static func render(url: URL, kind: String, page: Int, side: Int) -> Result? {
        guard (128...1600).contains(side), (1...100_000).contains(page) else { return nil }
        if kind == "xps" {
            // The URL's cached size may predate completion of the download.
            guard let file = try? FileHandle(forReadingFrom:url) else { return nil }
            defer { try? file.close() }
            guard let header = try? file.read(upToCount:4), header == Data([0x50,0x4b,3,4]),
                  let size = try? file.seekToEnd(), size <= UInt64(limit(kind)) else { return nil }
            return Result(xpsSize: Int(size))
        }
        guard let bytes = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
              bytes > 0, bytes <= limit(kind) else { return nil }
        switch kind {
        case "text":
            guard page == 1, let text = try? String(contentsOf: url, encoding: .utf8),
                  !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  !text.unicodeScalars.contains(where: { $0.value < 32 && ![9, 10, 13].contains($0.value) }) else { return nil }
            return Result(text: text)
        case "image":
            let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: side,
                kCGImageSourceShouldCacheImmediately: true]
            guard page == 1, let input = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let type = CGImageSourceGetType(input) as String?,
                  ["public.png", "public.jpeg", "com.compuserve.gif", "org.webmproject.webp",
                   "com.microsoft.bmp", "public.bmp", "public.tiff", "public.avif", "public.heic", "public.heif"].contains(type),
                  let info = CGImageSourceCopyPropertiesAtIndex(input, 0, nil) as? [CFString:Any],
                  let width = info[kCGImagePropertyPixelWidth] as? NSNumber,
                  let height = info[kCGImagePropertyPixelHeight] as? NSNumber,
                  width.doubleValue > 0, height.doubleValue > 0, width.doubleValue * height.doubleValue <= 64_000_000,
                  let bitmap = CGImageSourceCreateThumbnailAtIndex(input, 0, options as CFDictionary),
                  let png = UIImage(cgImage: bitmap).pngData() else { return nil }
            return Result(png: png)
        case "pdf":
            guard let pdf = CGPDFDocument(url as CFURL), !pdf.isEncrypted || pdf.isUnlocked,
                  (1...100_000).contains(pdf.numberOfPages), page <= pdf.numberOfPages,
                  let sheet = pdf.page(at: page) else { return nil }
            let box = sheet.getBoxRect(.cropBox).standardized.intersection(sheet.getBoxRect(.mediaBox).standardized)
            guard box.origin.x.isFinite, box.origin.y.isFinite, box.width.isFinite, box.height.isFinite,
                  box.width > 0, box.height > 0 else { return nil }
            let rotated = abs(Int(sheet.rotationAngle) % 180) == 90
            let width = rotated ? box.height : box.width, height = rotated ? box.width : box.height
            let longest = max(width, height)
            let bounds = CGRect(x:0, y:0, width:max(1, round(width / longest * CGFloat(side))),
                                height:max(1, round(height / longest * CGFloat(side))))
            let scaleX = bounds.width / width, scaleY = bounds.height / height
            guard scaleX.isFinite, scaleY.isFinite else { return nil }
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            format.opaque = true
            let png = UIGraphicsImageRenderer(bounds: bounds, format: format).pngData { context in
                let cg = context.cgContext
                cg.setFillColor(UIColor.white.cgColor); cg.fill(bounds)
                cg.translateBy(x: 0, y: bounds.height); cg.scaleBy(x: 1, y: -1)
                // Match the desktop renderer. Apply the point-to-pixel scale
                // explicitly so small pages fill their preview at high zoom.
                cg.scaleBy(x:scaleX, y:scaleY)
                let naturalSize = CGRect(x:0, y:0, width:width, height:height)
                cg.concatenate(sheet.getDrawingTransform(.cropBox, rect:naturalSize, rotate:0, preserveAspectRatio:true))
                cg.drawPDFPage(sheet)
            }
            return Result(png: png, pageCount: pdf.numberOfPages)
        default: return nil
        }
    }
}
