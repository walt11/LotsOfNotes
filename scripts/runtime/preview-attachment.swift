// Rasterize one local image or PDF page. Input and output are pipes. The
// renderer cannot supply a filesystem path, and PDF actions are never opened.
import CoreText
import CoreGraphics
import CoreImage
import Foundation
import ImageIO
import Darwin

let arguments = CommandLine.arguments
// List enabled system and user families without reading any attachment.
if arguments.count == 2 && arguments[1] == "--font-families" {
    let families = CTFontManagerCopyAvailableFontFamilyNames() as! [String]
    FileHandle.standardOutput.write(try JSONEncoder().encode(families))
    exit(0)
}
let inputLimit = 24 * 1024 * 1024
func reject() -> Never { exit(1) }
let exporting = arguments.count == 5 && arguments[1] == "image"
guard arguments.count == 4 || exporting, let pageNumber = Int(arguments[2]),
      let maxSide = Int(arguments[3]), (128...1600).contains(maxSide),
      (1...100000).contains(pageNumber) else { reject() }
var data = Data()
while true {
    let part = FileHandle.standardInput.readData(ofLength: 65536)
    if part.isEmpty { break }
    guard part.count <= inputLimit - data.count else { reject() }
    data.append(part)
}
guard !data.isEmpty else { reject() }
var pageCount = 1
let outputImage: CGImage

switch arguments[1] {
case "pdf":
    guard let provider = CGDataProvider(data: data as CFData), let document = CGPDFDocument(provider),
          document.isUnlocked, (1...100000).contains(document.numberOfPages),
          let page = document.page(at: pageNumber) else { reject() }
    pageCount = document.numberOfPages
    let crop = page.getBoxRect(.cropBox).standardized.intersection(page.getBoxRect(.mediaBox).standardized)
    let rotated = abs(Int(page.rotationAngle) % 180) == 90
    let width = rotated ? crop.height : crop.width
    let height = rotated ? crop.width : crop.height
    guard crop.origin.x.isFinite, crop.origin.y.isFinite, width.isFinite, height.isFinite,
          width > 0, height > 0 else { reject() }
    let longest = max(width, height)
    let w = max(1, Int((width / longest * CGFloat(maxSide)).rounded()))
    let h = max(1, Int((height / longest * CGFloat(maxSide)).rounded()))
    let target = CGRect(x: 0, y: 0, width: w, height: h)
    guard let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
                                  space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { reject() }
    context.setFillColor(gray: 1, alpha: 1)
    context.fill(target)
    // getDrawingTransform can center a page without enlarging it. Apply the
    // point-to-pixel scale ourselves; Quartz places and rotates the crop box
    // at its natural size, including a nonzero origin.
    let scaleX = CGFloat(w) / width, scaleY = CGFloat(h) / height
    guard scaleX.isFinite, scaleY.isFinite else { reject() }
    context.scaleBy(x: scaleX, y: scaleY)
    let pointRect = CGRect(x: 0, y: 0, width: width, height: height)
    context.concatenate(page.getDrawingTransform(.cropBox, rect: pointRect, rotate: 0, preserveAspectRatio: true))
    context.drawPDFPage(page)
    guard let image = context.makeImage() else { reject() }
    outputImage = image
case "image":
    let accepted = Set(["public.png", "public.jpeg", "com.compuserve.gif", "org.webmproject.webp",
                        "com.microsoft.bmp", "public.bmp", "public.tiff", "public.avif", "public.heic", "public.heif"])
    guard pageNumber == 1, let source = CGImageSourceCreateWithData(data as CFData, nil),
          let type = CGImageSourceGetType(source) as String?, accepted.contains(type),
          let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString:Any],
          let width = properties[kCGImagePropertyPixelWidth] as? NSNumber,
          let height = properties[kCGImagePropertyPixelHeight] as? NSNumber,
          width.doubleValue > 0, height.doubleValue > 0, width.doubleValue * height.doubleValue <= 64000000 else { reject() }
    if exporting {
        let fields = arguments[4].split(separator:",",omittingEmptySubsequences:false)
        let values = fields.compactMap { Int($0) }
        guard fields.count == 5, values.count == 5, (0...3).contains(values[0]),
              values.dropFirst().allSatisfy({ (0...1000000).contains($0) }),
              values[1] < values[3], values[2] < values[4],
              let original = CIImage(data:data,options:[.applyOrientationProperty:true]) else { reject() }
        let turns: [CGImagePropertyOrientation] = [.up,.right,.down,.left]
        let rotated = original.oriented(turns[values[0]])
        let bounds = rotated.extent
        func edge(_ index: Int) -> CGFloat { CGFloat(values[index])/1000000 }
        let left = (edge(1)*bounds.width).rounded(), top = (edge(2)*bounds.height).rounded()
        let right = (edge(3)*bounds.width).rounded(), bottom = (edge(4)*bounds.height).rounded()
        let crop = CGRect(x:bounds.minX+left,y:bounds.maxY-bottom,width:right-left,height:bottom-top)
        guard !crop.isEmpty, let image = CIContext().createCGImage(rotated,from:crop) else { reject() }
        outputImage = image
        break
    }
    let options: [CFString:Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                                    kCGImageSourceCreateThumbnailWithTransform: true,
                                    kCGImageSourceShouldCacheImmediately: true,
                                    kCGImageSourceThumbnailMaxPixelSize: maxSide]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { reject() }
    outputImage = image
 default: reject()
}
let bytes = NSMutableData()
guard let destination = CGImageDestinationCreateWithData(bytes, "public.png" as CFString, 1, nil) else { reject() }
CGImageDestinationAddImage(destination, outputImage, nil)
guard CGImageDestinationFinalize(destination), bytes.length <= (exporting ? 256 : 11) * 1024 * 1024 else { reject() }
var count = UInt32(pageCount).bigEndian
FileHandle.standardOutput.write(Data(bytes: &count, count: 4))
FileHandle.standardOutput.write(bytes as Data)
