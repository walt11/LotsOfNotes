// Run from the project root with: swift scripts/make-icon.swift
import AppKit
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

// Pass --ios to build the opaque, edge-to-edge asset. iOS supplies its own mask.
let mobile = CommandLine.arguments.contains("--ios")
let side = 1024
let space = CGColorSpace(name: CGColorSpace.sRGB)!
let canvas = CGContext(data: nil, width: side, height: side, bitsPerComponent: 8,
                       bytesPerRow: side * 4, space: space,
                       bitmapInfo: (mobile ? CGImageAlphaInfo.noneSkipLast : .premultipliedLast).rawValue)!
canvas.translateBy(x: 0, y: CGFloat(side))
canvas.scaleBy(x: 1, y: -1)

func color(_ hex: UInt32, _ opacity: CGFloat = 1) -> CGColor {
    let rgb = [CGFloat((hex >> 16) & 255) / 255, CGFloat((hex >> 8) & 255) / 255,
               CGFloat(hex & 255) / 255, opacity]
    return CGColor(colorSpace: space, components: rgb)!
}
func rect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat) -> CGPath {
    CGPath(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerWidth: r, cornerHeight: r, transform: nil)
}
func fill(_ path: CGPath, _ ink: CGColor) {
    canvas.addPath(path); canvas.setFillColor(ink); canvas.fillPath()
}
func wash(_ clip: CGPath, from a: CGPoint, to b: CGPoint, _ colors: [CGColor]) {
    canvas.saveGState(); canvas.addPath(clip); canvas.clip()
    let gradient = CGGradient(colorsSpace: space, colors: colors as CFArray, locations: nil)!
    canvas.drawLinearGradient(gradient, start: a, end: b,
                              options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]); canvas.restoreGState()
}
func shadowed(_ path: CGPath, ink: CGColor, shade: CGColor, blur: CGFloat, drop: CGFloat) {
    canvas.saveGState(); canvas.setShadow(offset: CGSize(width: 0, height: -drop), blur: blur, color: shade)
    fill(path, ink); canvas.restoreGState()
}
func spun(_ degrees: CGFloat, x: CGFloat = 510, y: CGFloat = 535, draw: () -> Void) {
    canvas.saveGState(); canvas.translateBy(x: x, y: y); canvas.rotate(by: degrees * .pi / 180)
    canvas.translateBy(x: -x, y: -y); draw(); canvas.restoreGState()
}

// A blue glazed tile and two paper notebooks. The warm bookmark is legible at Dock sizes.
if mobile {
    canvas.scaleBy(x: 1024 / 826, y: 1024 / 826)
    canvas.translateBy(x: -99, y: -94)
}
let tile = mobile ? CGPath(rect: CGRect(x: 98, y: 93, width: 828, height: 828), transform: nil)
                  : rect(99, 94, 826, 826, 188)
if !mobile {
    shadowed(tile, ink: color(0x275489), shade: color(0x14283E, 0.28), blur: 22, drop: 10)
}
wash(tile, from: CGPoint(x: 220, y: 110), to: CGPoint(x: 785, y: 901),
     [color(0x5CABE2), color(0x3F80C3), color(0x315792)])
if !mobile {
    canvas.saveGState(); canvas.addPath(tile); canvas.clip(); canvas.addPath(tile)
    canvas.setStrokeColor(color(0xD6EDFF, 0.35)); canvas.setLineWidth(5); canvas.strokePath(); canvas.restoreGState()
}

spun(-12) {
    let back = rect(297, 300, 374, 464, 35)
    shadowed(back, ink: color(0xB9DDE4), shade: color(0x152A53, 0.38), blur: 21, drop: 8)
    wash(back, from: CGPoint(x: 297,y: 300), to: CGPoint(x: 663,y: 760), [color(0xE1EEE8), color(0x9BC6CB)])
    fill(rect(321, 325, 7, 405, 3), color(0xFFF8E3, 0.55))
}
spun(5) {
    let binding = rect(345, 255, 375, 498, 36)
    shadowed(binding, ink: color(0x29466F), shade: color(0x203954, 0.36), blur: 24, drop: 9)
    let paper = rect(348, 245, 369, 498, 32)
    wash(paper, from: CGPoint(x: 345,y: 247), to: CGPoint(x: 715,y: 743), [color(0xFFFEF6), color(0xF3EFE0)])
    // Recessed binding crease, deliberately outside the writing area.
    fill(rect(388, 248, 4, 487, 2), color(0xC7C9C0, 0.67))
    fill(rect(394, 248, 3, 487, 1.5), color(0xFFFFFF, 0.9))
    let ribbon = CGMutablePath(); ribbon.move(to: CGPoint(x: 604,y: 245)); ribbon.addLine(to: CGPoint(x: 658,y: 245))
    ribbon.addLine(to: CGPoint(x: 658,y: 361)); ribbon.addLine(to: CGPoint(x: 631,y: 342))
    ribbon.addLine(to: CGPoint(x: 604,y: 361)); ribbon.closeSubpath()
    wash(ribbon, from: CGPoint(x: 604,y: 245), to: CGPoint(x: 658,y: 361), [color(0xEDD284), color(0xD7A944)])
    fill(rect(439, 440, 189, 20, 10), color(0x4E708C))
    fill(rect(439, 489, 151, 16, 8), color(0x94A9B0))
    fill(rect(439, 532, 174, 16, 8), color(0xA5B7B8))
}

let output = URL(fileURLWithPath: mobile
    ? "ios/LotsOfNotes/Assets.xcassets/AppIcon.appiconset/Icon.png"
    : "assets/Logo.png")
let destination = CGImageDestinationCreateWithURL(output as CFURL, UTType.png.identifier as CFString, 1, nil)!
CGImageDestinationAddImage(destination, canvas.makeImage()!, nil)
precondition(CGImageDestinationFinalize(destination), "Could not write app icon")
