// Compare decoded icon pixels with the original artwork. A valid code
// signature and a valid ICNS header alone do not catch garbled small icons.
import AppKit
import ImageIO

func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data((message + "\n").utf8))
    exit(1)
}

func pixels(_ image: CGImage, size: Int) -> [UInt8] {
    var data = [UInt8](repeating: 0, count: size * size * 4)
    data.withUnsafeMutableBytes { bytes in
        let context = CGContext(data: bytes.baseAddress, width: size, height: size,
                                bitsPerComponent: 8, bytesPerRow: size * 4,
                                space: CGColorSpace(name: CGColorSpace.sRGB)!,
                                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.interpolationQuality = .high
        context.draw(image, in: CGRect(x: 0, y: 0, width: size, height: size))
    }
    return data
}

let args = CommandLine.arguments
guard args.count == 4,
      let logo = CGImageSourceCreateWithURL(URL(fileURLWithPath: args[1]) as CFURL, nil),
      let original = CGImageSourceCreateImageAtIndex(logo, 0, nil),
      let icon = NSImage(contentsOfFile: args[2]) else { fail("Could not open Mac icon or logo") }

func verify(_ image: CGImage, size: Int) {
    let side = min(64, size)
    let expected = pixels(original, size: side)
    let actual = pixels(image, size: side)
    var difference = 0
    for i in expected.indices { difference += abs(Int(expected[i]) - Int(actual[i])) }
    if difference > 12 * expected.count { fail("Mac icon differs from logo at \(size) pixels") }
}

// Icon Services and AppKit can decode the same small representation differently.
let directory = URL(fileURLWithPath: args[3])
for points in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let suffix = scale == 2 ? "@2x" : ""
        let name = "icon_\(points)x\(points)\(suffix).png"
        let url = directory.appendingPathComponent(name)
        let size = points * scale
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil),
              image.width == size, image.height == size else { fail("Missing or invalid \(name)") }
        verify(image, size: size)
    }
}
for size in [16, 24, 32, 48, 64] {
    var rect = CGRect(x: 0, y: 0, width: size, height: size)
    guard let image = icon.cgImage(forProposedRect: &rect, context: nil, hints: nil)
    else { fail("Could not render Mac icon at \(size) pixels") }
    verify(image, size: size)
}
print("Verified all ten Mac icon representations and small badge sizes.")
