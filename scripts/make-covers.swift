// Run from the project root with swift scripts/make-covers.swift.
// Both clients package the same sRGB artwork at 3× the largest preview size.
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let directory = URL(fileURLWithPath: "app/covers", isDirectory: true)
try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
let space = CGColorSpace(name: CGColorSpace.sRGB)!
let white = 0xFFFFFF, black = 0x111725
typealias Point = CGPoint

func ink(_ rgb: Int, _ a: CGFloat = 1) -> CGColor {
    CGColor(colorSpace: space, components: [
        CGFloat(rgb >> 16 & 255)/255, CGFloat(rgb >> 8 & 255)/255, CGFloat(rgb & 255)/255, a
    ])!
}

func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat = 0) -> CGPath {
    CGPath(roundedRect: CGRect(x:x,y:y,width:w,height:h),cornerWidth:r,cornerHeight:r,transform:nil)
}

func disk(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> CGPath {
    CGPath(ellipseIn: CGRect(x:x-r,y:y-r,width:2*r,height:2*r), transform:nil)
}

func shape(_ points: [(CGFloat, CGFloat)]) -> CGPath {
    let path = CGMutablePath()
    path.addLines(between: points.map { Point(x:$0.0, y:$0.1) })
    path.closeSubpath()
    return path
}

struct Drawing {
    let c: CGContext
    init(_ name: String, _ w: Int, _ h: Int, _ paint: (Drawing) -> Void) {
        c = CGContext(data:nil, width:w*3, height:h*3, bitsPerComponent:8, bytesPerRow:0,
                      space:space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        c.translateBy(x:0, y:CGFloat(h*3))
        c.scaleBy(x:3, y:-3)
        c.setLineCap(.round)
        c.setLineJoin(.round)
        paint(self)
        let url = directory.appendingPathComponent(name + ".png")
        let out = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
        CGImageDestinationAddImage(out, c.makeImage()!, nil)
        precondition(CGImageDestinationFinalize(out))
    }

    func fill(_ path: CGPath, _ color: Int, _ opacity: CGFloat = 1) {
        c.addPath(path); c.setFillColor(ink(color,opacity)); c.fillPath()
    }
    func stroke(_ path: CGPath, _ color: Int, _ width: CGFloat, _ opacity: CGFloat = 1) {
        c.addPath(path); c.setStrokeColor(ink(color,opacity)); c.setLineWidth(width); c.strokePath()
    }
    func gradient(_ path: CGPath, _ colors: [Int], _ start: Point, _ end: Point) {
        c.saveGState(); c.addPath(path); c.clip()
        let gradient = CGGradient(colorsSpace:space, colors:colors.map { ink($0) } as CFArray, locations:nil)!
        c.drawLinearGradient(gradient, start:start, end:end, options:[.drawsBeforeStartLocation,.drawsAfterEndLocation])
        c.restoreGState()
    }
    func label(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ color: Int = 0xFFFAE9) {
        fill(box(x,y+1.3,w,h,2), black, 0.16)
        fill(box(x,y,w,h,2), color)
        stroke(box(x+2,y+2,w-4,h-4,1), 0x696150, 0.65, 0.6)
        for i in [0.44,0.67] { fill(box(x+7,y+h*i,w-14,0.8),0x766451,0.48) }
    }
    func button(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) {
        fill(disk(x,y+0.8,r+0.6),0x391B11,0.48)
        gradient(disk(x,y,r),[0xFDE1A3,0xBC7939,0xFFDF93],Point(x:x-r,y:y-r),Point(x:x+r,y:y+r))
        stroke(disk(x,y,r-1.1),0x86571F,0.7,0.76)
    }
    func band(_ color: Int, _ edge: Int) {
        fill(box(80,2,7,121,2),black,0.25)
        gradient(box(79,0.5,6.5,121,1.5),[edge,color,color,edge],Point(x:79,y:0),Point(x:85.5,y:0))
        fill(box(80,1,0.7,119),white,0.24)
    }

    // Front board, visible page block, bound spine and recessed hinge.
    func book(_ name: String, _ light: Int, _ dark: Int, _ binding: Int, _ ribbon: Int?) {
        fill(box(3,5,91,120,7),binding)
        gradient(box(4,6,89,117,6),[0xD2BEA5,0xFFF9E8,0xECDBC0],Point(x:48,y:116),Point(x:48,y:123))
        fill(box(10,121.7,78,0.55),0xB9A485,0.6)
        if let ribbon { fill(shape([(65,116),(73,116),(73,129),(69,126),(65,129)]),ribbon) }
        let front = box(2,1,91,118,6)
        gradient(front,[light,dark],Point(x:15,y:0),Point(x:66,y:115))
        c.saveGState(); c.addPath(front); c.clip()
        switch name {
        case "Marble":
            var seed: UInt64 = 5
            func random() -> CGFloat {
                seed = seed &* 6364136223846793005 &+ 1
                return CGFloat(seed >> 40)/16777216
            }
            for _ in 0..<1080 {
                let x = random()*82+12, y = random()*120, size = 0.7+random()*1.8
                let speck = shape([(x-size,y),(x,y-size*0.7),(x+size,y+size*0.6),(x+0.2,y+size)])
                fill(speck,0xF5F4E8,0.44+random()*0.52)
            }
            label(23,24,57,33,0xFFFFF5)
        case "Navy":
            stroke(box(17,7,70,106,3),0xEFCE86,1.15)
            stroke(box(19.5,9.5,65,101,2),0xE9C989,0.55,0.8)
            label(27,27,50,26,0xF3DDA9)
        case "Linen", "Cherry":
            for i in stride(from: 1, to: 122, by: 1.6) {
                fill(box(0,i,95,0.42),black,0.085)
                fill(box(i,0,0.38,120),white,0.16)
            }
            if name == "Linen" {
                label(24,25,44,26)
            } else {
                for i in 0..<5 {
                    c.saveGState(); c.translateBy(x:45,y:47); c.rotate(by:CGFloat(i)*2*CGFloat.pi/5)
                    fill(CGPath(ellipseIn:CGRect(x:-5.4,y:-16,width:10.8,height:15),transform:nil),0xFFDFC5)
                    c.restoreGState()
                }
                fill(disk(45,47,3.6),0xE3A641)
            }
        case "Leather":
            c.setLineDash(phase:0, lengths:[2.1,2.3])
            stroke(box(6,5,83,110,4),0xFFE0AB,0.9,0.83)
            c.setLineDash(phase:0, lengths:[])
            fill(box(55,52,57,23,11),black,0.25)
            gradient(box(55,50,57,22,11),[0xCF915C,0x854426],Point(x:63,y:50),Point(x:65,y:74))
            stroke(box(55,50,57,22,11),0x683518,0.8)
            button(67,61,6.5)
        case "Grid":
            for i in stride(from: CGFloat(4), to: 120, by: 8) {
                fill(box(0, i, 95, 0.7),white,0.58)
                fill(box(i,0,0.7,121),white,0.58)
            }
            label(29,21,47,27,0xFFFAFE)
        case "Field":
            let gold = 0xF3D59C
            stroke(box(18,9,67,100,3),gold,1.1,0.78)
            stroke(shape([(51,78),(51,39)]),gold,1.45)
            for i in 0..<3 {
                let y = CGFloat(46+i*11)
                for side: CGFloat in [-1,1] {
                    let leaf = CGMutablePath()
                    leaf.move(to:Point(x:51,y:y+6))
                    leaf.addQuadCurve(to:Point(x:51+side*15,y:y-5),control:Point(x:51+side*3,y:y-5))
                    leaf.addQuadCurve(to:Point(x:51,y:y+6),control:Point(x:51+side*12,y:y+5))
                    fill(leaf,gold)
                }
            }
            fill(shape([(51,45),(47,38),(51,29),(55,38)]),gold)
            fill(box(39,87,24,1.3),gold)
        default: break
        }
        gradient(box(1,0,10,121),[binding,light,binding],Point(x:0,y:0),Point(x:12,y:0))
        if name == "Marble" || name == "Grid" { fill(box(1,0,13,120),binding) }
        if name == "Navy" { for y: CGFloat in [13,19,101,107] { fill(box(1,y,10,1.6),0xE0BA75) } }
        fill(box(11,0,1.5,120),black,0.24)
        fill(box(12.5,0,1.15,120),white,0.23)
        c.restoreGState()
        stroke(front,black,0.95,0.3)
        if name == "Linen" { band(0xC85438,0x8C3729) }
        if name == "Cherry" { band(0x6A233A,0x42142A) }
        if name == "Classic" { band(dark,binding) }
    }
    func spiral() {
        fill(box(7,5,88,120,5),0x1D5275)
        fill(box(7,3,87,120,5),0xF7EBD8)
        let front = box(7,1,86,119,5)
        gradient(front,[0x65B5DF,0x286792],Point(x:2,y:2),Point(x:86,y:118))
        stroke(front,black,0.95,0.34)
        label(27,19,50,29)
        fill(box(32,101,41,1.2),white,0.73)
        fill(box(39,105,27,1.2),white,0.73)
        for y in stride(from: 10, through: 110, by: 10) {
            let p = CGFloat(y)
            fill(disk(14,p,3.2),black,0.75)
            fill(box(0,p-1,16,4.5,2),black,0.55)
            gradient(box(0,p-2.5,15.5,4.6,2.3),[0x627682,0xF4F9FC,0x8193A0,0x394454],
                     Point(x:0,y:p-2.5),Point(x:0,y:p+2.1))
        }
    }

    func folder(_ name: String, _ light: Int, _ dark: Int, _ back: Int) {
        let flap = CGMutablePath()
        flap.move(to:Point(x:3,y:88))
        flap.addLine(to:Point(x:3,y:10))
        flap.addQuadCurve(to:Point(x:12,y:1),control:Point(x:3,y:1))
        flap.addLine(to:Point(x:43,y:1))
        flap.addCurve(to:Point(x:63,y:13),control1:Point(x:52,y:1),control2:Point(x:53,y:13))
        flap.addLine(to:Point(x:110,y:13))
        flap.addQuadCurve(to:Point(x:117,y:20),control:Point(x:117,y:13))
        flap.addLine(to:Point(x:117,y:88))
        flap.closeSubpath()
        if ["Sage","Plum"].contains(name) { c.saveGState(); c.translateBy(x:120,y:0);c.scaleBy(x:-1,y:1) }
        gradient(flap,[dark,back],Point(x:4,y:0),Point(x:16,y:62))
        stroke(flap,black,0.9,0.19)
        if ["Sage","Plum"].contains(name) { c.restoreGState() }
        fill(box(10,18,100,64,3),black,0.24)
        fill(box(10,17,100,64,3),0xF1EAD6)
        if name == "Projects" {
            for (i,color) in [0xF9BA6C,0xE97860,0x90D6CA].enumerated() {
                fill(box(CGFloat(17+i*30),12,25,22,3),color)
            }
        }
        fill(box(8,23,104,62,3.5),0xB5BDC1)
        fill(box(8,22,104,62,3.5),0xFFFEF8)
        let face = CGMutablePath()
        face.move(to:Point(x:1,y:38))
        face.addQuadCurve(to:Point(x:9,y:30),control:Point(x:0,y:30))
        face.addLine(to:Point(x:111,y:30))
        face.addQuadCurve(to:Point(x:119,y:38),control:Point(x:120,y:30))
        face.addLine(to:Point(x:116,y:89))
        face.addQuadCurve(to:Point(x:108,y:96),control:Point(x:116,y:96))
        face.addLine(to:Point(x:12,y:96))
        face.addQuadCurve(to:Point(x:4,y:89),control:Point(x:4,y:96))
        face.closeSubpath()
        gradient(face,[light,dark],Point(x:54,y:30),Point(x:62,y:96))
        stroke(face,back,1,0.52)
        fill(box(7,30.6,106,1.3,0.65),white,0.53)
        fill(box(10,93.7,100,1.1,0.5),black,0.1)
        switch name {
        case "Manila", "Sage":
            label(12,41,42,20)
        case "Archive":
            fill(box(29,48,62,27,3),black,0.35)
            gradient(box(29,47,62,26,3),[0xF6D49B,0xA77943,0xF1C88D],Point(x:31,y:48),Point(x:78,y:73))
            fill(box(36,51,48,18,1),0xFFFAE5)
            fill(box(42,60,36,1),0x99917B)
            for x: CGFloat in [32.5,87.5] {fill(disk(x,60,1.25),0x654A2F)}
        case "Plum":
            fill(shape([(86,30),(102,30),(102,61),(94,55),(86,61)]),0xFFCA80)
        case "Coral":
            let path = CGMutablePath()
            path.move(to:Point(x:60,y:76))
            path.addCurve(to:Point(x:60,y:51),control1:Point(x:28,y:55),control2:Point(x:51,y:40))
            path.addCurve(to:Point(x:60,y:76),control1:Point(x:69,y:40),control2:Point(x:92,y:55))
            fill(path,0xFFF3EC,0.9)
        case "Canvas":
            c.setLineDash(phase:0, lengths:[2,2.5])
            stroke(box(9,35,102,56,5),0xFFE8BF,1.1,0.9)
            c.setLineDash(phase:0,lengths:[])
            for y: CGFloat in [47,75] {button(60,y,7.5)}
            stroke(shape([(54,51),(66,71),(54,71),(66,51)]),0xEFE1C3,1.5)
        default: break
        }
    }
}

for (name,light,dark,back) in [
    ("Sky",0x82D9FF,0x389DE8,0x227BBD),("Manila",0xFFE49B,0xEDB353,0xBE8033),
    ("Sage",0xA1DBB6,0x50A58A,0x377765),("Coral",0xFFAB9D,0xE66963,0xAD464C),
    ("Plum",0xC4A6E9,0x8969B1,0x604586),("Projects",0x85A2CB,0x416599,0x253D64),
    ("Archive",0x62BABC,0x2A858A,0x1A5157),("Canvas",0xD6AB7F,0xA86B45,0x714328)
] {
    _ = Drawing("folder-" + name.lowercased(),120,98) { $0.folder(name,light,dark,back) }
}
let books: [(String, Int, Int, Int, Int?)] = [
    ("Navy",0x365078,0x142644,0x0F203B,0xB74134),
    ("Leather",0xC4814B,0x773820,0x542716,0xD69648),
    ("Linen",0xF2E5C3,0xCABA93,0x9D8A63,0xBB4735),
    ("Marble",0x323336,0x1D1D21,0x191B21,nil),
    ("Field",0x417E68,0x194C45,0x143730,0xDA9834),
    ("Cherry",0xDD6B77,0xA12F50,0x762341,0x7E2646),
    ("Grid",0xB3A8DF,0x7C72B1,0x403A6F,nil)
]
for (name,light,dark,binding,ribbon) in books {
    _ = Drawing("book-" + name.lowercased(),96,130) { $0.book(name,light,dark,binding,ribbon) }
}
_ = Drawing("book-spiral",96,130) { $0.spiral() }

// Two rows of matching solid covers. Each pastel sits below its deeper shade.
// Use the same front gradient for both shapes, with a tonal elastic on the book.
let solidCovers = [
    ("ruby",     0xFF6A70,0xC82344,0x861A39),
    ("orange",   0xFFA453,0xEC5816,0xAC3915),
    ("gold",     0xFFE065,0xF3AD04,0xBA7400),
    ("emerald",  0x59D79C,0x0B9860,0x096647),
    ("lagoon",   0x42D6D5,0x018A9D,0x075B74),
    ("cobalt",   0x628FFF,0x234BD1,0x183192),
    ("iris",     0xAA83FA,0x6935C6,0x46228F),
    ("graphite", 0x606876,0x262C36,0x121721),
    ("blush",    0xFFC2DC,0xEC82B0,0xB4477B),
    ("peach",    0xFFDBB8,0xFFA477,0xC56544),
    ("butter",   0xFFF9BC,0xF3DA70,0xC59C30),
    ("mint",     0xC4F7BC,0x87D58A,0x429858),
    ("seafoam",  0xA9F6E0,0x55D2B9,0x25907C),
    ("ice",      0xD1EAFF,0x8BBDF0,0x497DB9),
    ("lilac",    0xE9D8FF,0xC2A4F7,0x8D69C6),
    ("silver",   0xE7ECF2,0xACB6C5,0x748197)
]
for (name,light,dark,edge) in solidCovers {
    _ = Drawing("folder-" + name,120,98) { $0.folder("Classic",light,dark,edge) }
    _ = Drawing("book-" + name,96,130) { $0.book("Classic",light,dark,edge,edge) }
}
