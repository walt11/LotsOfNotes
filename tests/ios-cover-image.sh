#!/bin/sh
# Exercise the iOS CoreGraphics code on a Mac without a simulator or photo access.
set -eu
cd "$(dirname "$0")/.."
work=$(mktemp -d "${TMPDIR:-/tmp}/lots-cover.XXXXXX")
trap 'rm -rf "$work"' EXIT
{
  echo 'import Foundation'
  echo 'import ImageIO'
  sed -n '/^private enum CoverThumbnail {/,/^}/p' ios/LotsOfNotes/UI/MobileBookCover.swift
  cat <<'SWIFT'

func bitmap(_ w: Int, _ h: Int) -> CGContext {
    CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
              space: CGColorSpace(name: CGColorSpace.sRGB)!,
              bitmapInfo: CGBitmapInfo.byteOrder32Big.rawValue | CGImageAlphaInfo.premultipliedLast.rawValue)!
}
func encode(_ image: CGImage, _ format: String = "public.png") -> Data {
    let data = NSMutableData()
    let sink = CGImageDestinationCreateWithData(data, format as CFString, 1, nil)!
    CGImageDestinationAddImage(sink, image, nil)
    precondition(CGImageDestinationFinalize(sink))
    return data as Data
}
func pixel(_ image: CGImage, _ x: Int, _ y: Int) -> [UInt8] {
    let context = bitmap(image.width, image.height)
    context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
    let bytes = context.data!.assumingMemoryBound(to: UInt8.self)
    let offset = 4 * (image.width * y + x)
    return (0..<4).map { bytes[offset + $0] }
}
let image = bitmap(100, 100)
func rect(_ x: Int, _ y: Int, _ w: Int, _ h: Int, _ gray: CGFloat) {
    image.setFillColor(gray: gray, alpha: 1)
    image.fill(CGRect(x: x, y: y, width: w, height: h))
}
rect(0, 0, 100, 100, 1)
for value: CGFloat in [1, 0.94] {
    rect(8, 8, 84, 84, value)
    let pale = try CoverThumbnail.prepare(encode(image.makeImage()!), removeWhite: true)
    precondition(!CoverThumbnail.hasAlpha(pale) && pale.width == 100)
}
rect(0, 0, 100, 100, 0.985)
rect(14, 24, 52, 42, 0.5)
rect(15, 25, 50, 40, 0)
rect(20, 30, 40, 30, 1)
let original = encode(image.makeImage()!)
let keep = try CoverThumbnail.prepare(original, removeWhite: false)
precondition(!CoverThumbnail.hasAlpha(keep) && keep.width == 100)
let art = try CoverThumbnail.prepare(original, removeWhite: true)
precondition(CoverThumbnail.hasAlpha(art) && art.width == 54 && art.height == 44)
precondition(pixel(art, 0, 0)[3] == 0 && pixel(art, 5, 5) == [0,0,0,255])
precondition(pixel(art, 25, 20) == [255,255,255,255])
let fringe = pixel(art, 1, 10)
precondition(fringe[0] < 4 && (90...170).contains(fringe[3]))
let saved = try CoverThumbnail.prepare(encode(art), removeWhite: false)
precondition(CoverThumbnail.hasAlpha(saved) && saved.width == art.width && saved.height == art.height)
precondition(pixel(saved, 0, 0)[3] == 0 && pixel(saved, 25, 20) == [255,255,255,255])
let legacy = try CoverThumbnail.prepare(encode(image.makeImage()!, "public.jpeg"), removeWhite: true)
precondition(CoverThumbnail.hasAlpha(legacy) && pixel(legacy, 0, 0)[3] == 0)
image.clear(CGRect(x: 30, y: 40, width: 10, height: 10))
let mixed = encode(image.makeImage()!)
let cleaned = try CoverThumbnail.process(mixed, removeWhite: true)
let preserved = try CoverThumbnail.process(mixed, removeWhite: false)
precondition(cleaned.cleaned && !preserved.cleaned && CoverThumbnail.hasAlpha(preserved.image))
// The drawing context starts at bottom left, while pixel reads start at the top.
precondition(pixel(preserved.image, 33, 55)[3] == 0 && pixel(preserved.image, 0, 0)[3] == 255)
image.clear(CGRect(x: 0, y: 0, width: 100, height: 100))
rect(12, 8, 70, 30, 1)
let decal = try CoverThumbnail.prepare(encode(image.makeImage()!), removeWhite: true)
precondition(decal.width == 72 && decal.height == 32 && pixel(decal, 1, 1) == [255,255,255,255])
rect(0, 0, 100, 100, 0.35)
rect(0, 0, 100, 20, 1)
let photo = try CoverThumbnail.prepare(encode(image.makeImage()!), removeWhite: true)
precondition(!CoverThumbnail.hasAlpha(photo) && photo.width == 100)
precondition((try? CoverThumbnail.prepare(Data(), removeWhite: true)) == nil)
print("PASS: iOS cover artwork, edge matte, preserved white details, transparent PNG, legacy JPEG, photo and opt-out.")
SWIFT
} > "$work/check.swift"
xcrun swift -module-cache-path "$work/modules" "$work/check.swift"
