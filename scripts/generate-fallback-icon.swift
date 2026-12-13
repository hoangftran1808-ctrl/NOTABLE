import Cocoa
import CoreGraphics

let size = 1024
let width = CGFloat(size)
let height = CGFloat(size)

guard let bitmapRep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: size,
    pixelsHigh: size,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
) else {
    fputs("Failed to create bitmap representation\n", stderr)
    exit(1)
}

NSGraphicsContext.saveGraphicsState()
guard let nsCtx = NSGraphicsContext(bitmapImageRep: bitmapRep) else {
    fputs("Failed to create graphics context\n", stderr)
    exit(1)
}
NSGraphicsContext.current = nsCtx
let cg = nsCtx.cgContext

func rgba(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1.0) -> NSColor {
    return NSColor(deviceRed: r / 255.0, green: g / 255.0, blue: b / 255.0, alpha: a)
}

// Clear transparent canvas
cg.clear(CGRect(x: 0, y: 0, width: width, height: height))

// 1. macOS Squircle Base with Drop Shadow & Indigo-Emerald Night Gradient
let iconRect = NSRect(x: 76, y: 76, width: 872, height: 872)
let squirclePath = NSBezierPath(roundedRect: iconRect, xRadius: 196, yRadius: 196)

cg.saveGState()
let outerShadow = NSShadow()
outerShadow.shadowColor = rgba(15, 23, 42, 0.48)
outerShadow.shadowOffset = NSSize(width: 0, height: -20)
outerShadow.shadowBlurRadius = 38
outerShadow.set()
rgba(22, 24, 62).setFill()
squirclePath.fill()
cg.restoreGState()

cg.saveGState()
squirclePath.addClip()

let bgColors = [
    rgba(17, 94, 89).cgColor,    // Deep Emerald bottom
    rgba(30, 58, 95).cgColor,    // Midnight Teal-Blue middle
    rgba(49, 46, 129).cgColor    // Cozy Indigo Night top
] as CFArray
let colorSpace = CGColorSpaceCreateDeviceRGB()
if let bgGradient = CGGradient(colorsSpace: colorSpace, colors: bgColors, locations: [0.0, 0.52, 1.0]) {
    cg.drawLinearGradient(
        bgGradient,
        start: CGPoint(x: 200, y: 76),
        end: CGPoint(x: 824, y: 948),
        options: []
    )
}

// Warm golden-coral ambient glow behind the notebook
if let glowGrad = CGGradient(
    colorsSpace: colorSpace,
    colors: [rgba(251, 191, 36, 0.34).cgColor, rgba(234, 88, 12, 0.12).cgColor, rgba(0, 0, 0, 0).cgColor] as CFArray,
    locations: [0.0, 0.48, 1.0]
) {
    cg.drawRadialGradient(
        glowGrad,
        startCenter: CGPoint(x: 520, y: 500),
        startRadius: 20,
        endCenter: CGPoint(x: 520, y: 500),
        endRadius: 430,
        options: []
    )
}

// Subtle pixel grid stars & 8-bit sparkles in the night background
func drawPixelSparkle(cx: CGFloat, cy: CGFloat, unit: CGFloat, color: NSColor) {
    color.setFill()
    NSRect(x: cx - unit * 0.5, y: cy - unit * 0.5, width: unit, height: unit).fill()
    NSRect(x: cx - unit * 1.5, y: cy - unit * 0.5, width: unit, height: unit).fill()
    NSRect(x: cx + unit * 0.5, y: cy - unit * 0.5, width: unit, height: unit).fill()
    NSRect(x: cx - unit * 0.5, y: cy - unit * 1.5, width: unit, height: unit).fill()
    NSRect(x: cx - unit * 0.5, y: cy + unit * 0.5, width: unit, height: unit).fill()
}

drawPixelSparkle(cx: 196, cy: 816, unit: 10, color: rgba(254, 240, 138, 0.9))
drawPixelSparkle(cx: 818, cy: 834, unit: 12, color: rgba(167, 243, 208, 0.85))
drawPixelSparkle(cx: 174, cy: 310, unit: 9, color: rgba(253, 186, 116, 0.85))
drawPixelSparkle(cx: 848, cy: 268, unit: 10, color: rgba(196, 181, 253, 0.88))

let tinyStars: [(CGFloat, CGFloat, CGFloat)] = [
    (280, 868, 10), (710, 882, 8), (146, 590, 9), (876, 596, 10),
    (234, 178, 9), (776, 168, 10), (484, 892, 8)
]
rgba(255, 253, 248, 0.55).setFill()
for (sx, sy, sw) in tinyStars {
    NSRect(x: sx, y: sy, width: sw, height: sw).fill()
}

// 2. Tilted Cozy Cream Dot-Grid Spiral Notebook
cg.saveGState()
cg.translateBy(x: 472, y: 486)
cg.rotate(by: -7.5 * .pi / 180.0)

// Hard pixel shadow under notebook
let coverRect = NSRect(x: -245, y: -285, width: 480, height: 566)
let shadowRect = NSRect(x: coverRect.minX + 18, y: coverRect.minY - 20, width: coverRect.width, height: coverRect.height)
rgba(15, 23, 42, 0.52).setFill()
NSBezierPath(roundedRect: shadowRect, xRadius: 36, yRadius: 36).fill()

// Espresso leather back cover
let coverPath = NSBezierPath(roundedRect: coverRect, xRadius: 34, yRadius: 34)
rgba(44, 36, 27).setFill()
coverPath.fill()
rgba(251, 191, 36, 0.85).setStroke()
coverPath.lineWidth = 5
coverPath.stroke()

// Coral bookmark ribbon peeking at bottom right
let ribbon = NSBezierPath()
ribbon.move(to: NSPoint(x: 118, y: -280))
ribbon.line(to: NSPoint(x: 168, y: -280))
ribbon.line(to: NSPoint(x: 168, y: -338))
ribbon.line(to: NSPoint(x: 143, y: -316))
ribbon.line(to: NSPoint(x: 118, y: -338))
ribbon.close()
rgba(234, 88, 12).setFill()
ribbon.fill()
rgba(44, 36, 27).setStroke()
ribbon.lineWidth = 5
ribbon.stroke()

// Paper stack edge (gives thick notebook depth)
let stackRect = NSRect(x: -222, y: -266, width: 444, height: 530)
let stackPath = NSBezierPath(roundedRect: stackRect, xRadius: 24, yRadius: 24)
rgba(229, 216, 195).setFill()
stackPath.fill()

// Main Warm Almond Cream Sheet (#FAF3E0)
let sheetRect = NSRect(x: -222, y: -254, width: 434, height: 522)
let sheetPath = NSBezierPath(roundedRect: sheetRect, xRadius: 22, yRadius: 22)
rgba(250, 243, 224).setFill()
sheetPath.fill()
rgba(44, 36, 27).setStroke()
sheetPath.lineWidth = 6
sheetPath.stroke()

// Clip inside cream sheet to draw Dot-Grid & Slide Card & Handwritten Lines
cg.saveGState()
sheetPath.addClip()

// Authentic Cozy Dot-Grid matrix (#C8BBAE)
rgba(192, 177, 161).setFill()
var gy: CGFloat = sheetRect.minY + 28
while gy < sheetRect.maxY - 20 {
    var gx: CGFloat = sheetRect.minX + 46
    while gx < sheetRect.maxX - 20 {
        let dot = NSBezierPath(ovalIn: NSRect(x: gx - 3.2, y: gy - 3.2, width: 6.4, height: 6.4))
        dot.fill()
        gx += 34
    }
    gy += 34
}

// Mini Slide Snip Card pinned near top of sheet
let miniSlideRect = NSRect(x: -164, y: 94, width: 332, height: 132)
let miniSlidePath = NSBezierPath(roundedRect: miniSlideRect, xRadius: 14, yRadius: 14)
rgba(255, 253, 248).setFill()
miniSlidePath.fill()
rgba(44, 36, 27).setStroke()
miniSlidePath.lineWidth = 4.5
miniSlidePath.stroke()

// Mini slide header bar
let slideHeader = NSRect(x: miniSlideRect.minX, y: miniSlideRect.maxY - 36, width: miniSlideRect.width, height: 36)
rgba(234, 88, 12).setFill()
NSBezierPath(roundedRect: slideHeader, xRadius: 10, yRadius: 10).fill()
NSRect(x: miniSlideRect.minX, y: miniSlideRect.maxY - 36, width: miniSlideRect.width, height: 14).fill()

// Yellow highlighter swipe inside mini slide
rgba(250, 204, 21, 0.55).setFill()
NSBezierPath(roundedRect: NSRect(x: -140, y: 126, width: 215, height: 26), xRadius: 8, yRadius: 8).fill()

// Clean geometric exercise text bars on mini slide
rgba(44, 36, 27, 0.85).setFill()
NSBezierPath(roundedRect: NSRect(x: -134, y: 162, width: 170, height: 11), xRadius: 5, yRadius: 5).fill()
NSBezierPath(roundedRect: NSRect(x: -134, y: 133, width: 245, height: 12), xRadius: 5, yRadius: 5).fill()

// Matcha green LaTeX solution box below mini slide
let solRect = NSRect(x: -164, y: -36, width: 270, height: 96)
rgba(220, 252, 231, 0.85).setFill()
let solPath = NSBezierPath(roundedRect: solRect, xRadius: 12, yRadius: 12)
solPath.fill()
rgba(21, 128, 61).setStroke()
solPath.lineWidth = 4
solPath.stroke()

// Draw crisp "∫ f(x) dx" inside solution box
let eqAttrs: [NSAttributedString.Key: Any] = [
    .font: NSFont(name: "Georgia-BoldItalic", size: 42) ?? NSFont.boldSystemFont(ofSize: 42),
    .foregroundColor: rgba(21, 128, 61)
]
let eqStr = NSAttributedString(string: "∫ f(x) dx", attributes: eqAttrs)
eqStr.draw(at: NSPoint(x: -136, y: -14))

cg.restoreGState() // End sheet clip

// Golden Spiral Binding Rings along left spine
for i in 0..<8 {
    let ry = -205 + CGFloat(i) * 60
    // Punch hole on paper
    rgba(44, 36, 27).setFill()
    NSBezierPath(ovalIn: NSRect(x: -204, y: ry - 9, width: 18, height: 18)).fill()

    // Metallic gold spiral ring
    let ringRect = NSRect(x: -252, y: ry - 8, width: 56, height: 16)
    let ringPath = NSBezierPath(roundedRect: ringRect, xRadius: 8, yRadius: 8)
    rgba(251, 191, 36).setFill()
    ringPath.fill()
    rgba(44, 36, 27).setStroke()
    ringPath.lineWidth = 4
    ringPath.stroke()

    // Specular highlight on ring
    rgba(254, 249, 195).setFill()
    NSBezierPath(roundedRect: NSRect(x: -244, y: ry + 1, width: 32, height: 4), xRadius: 2, yRadius: 2).fill()
}

cg.restoreGState() // End rotated notebook

// 3. Glowing Magic Ink Trail sweeping from bottom-center up-right into Pixel Math Badges!
let inkCurve = NSBezierPath()
inkCurve.move(to: NSPoint(x: 348, y: 294))
inkCurve.curve(
    to: NSPoint(x: 618, y: 392),
    controlPoint1: NSPoint(x: 410, y: 215),
    controlPoint2: NSPoint(x: 525, y: 445)
)
inkCurve.curve(
    to: NSPoint(x: 782, y: 694),
    controlPoint1: NSPoint(x: 710, y: 342),
    controlPoint2: NSPoint(x: 820, y: 540)
)
inkCurve.lineCapStyle = .round

// Outer glow of magic trail
cg.saveGState()
rgba(251, 146, 60, 0.38).setStroke()
inkCurve.lineWidth = 30
inkCurve.stroke()

rgba(234, 88, 12).setStroke()
inkCurve.lineWidth = 15
inkCurve.stroke()

rgba(254, 240, 138).setStroke()
inkCurve.lineWidth = 5
inkCurve.stroke()
cg.restoreGState()

// Pixel Square Steps along the magic trail (Auto-Magic Ink -> Pixel LaTeX transformation!)
let pixelTrailBlocks: [(CGFloat, CGFloat, CGFloat, NSColor)] = [
    (495, 342, 18, rgba(251, 191, 36)),
    (522, 366, 20, rgba(234, 88, 12)),
    (665, 420, 20, rgba(52, 211, 153)),
    (734, 514, 22, rgba(129, 140, 248)),
    (768, 606, 20, rgba(251, 191, 36))
]
for (px, py, pSize, pCol) in pixelTrailBlocks {
    let r = NSRect(x: px, y: py, width: pSize, height: pSize)
    pCol.setFill()
    r.fill()
    rgba(44, 36, 27).setStroke()
    NSBezierPath(rect: r).stroke()
}

// 4. Floating Tactile 3D Pixel Math Symbol Badges (Σ, π, √x)
func drawMathBadge(center: CGPoint, width bw: CGFloat, height bh: CGFloat, bg: NSColor, symbol: String, fontSize: CGFloat, tiltDeg: CGFloat) {
    cg.saveGState()
    cg.translateBy(x: center.x, y: center.y)
    cg.rotate(by: tiltDeg * .pi / 180.0)

    let rect = NSRect(x: -bw / 2, y: -bh / 2, width: bw, height: bh)
    let shadowR = NSRect(x: rect.minX + 7, y: rect.minY - 7, width: bw, height: bh)
    rgba(44, 36, 27).setFill()
    NSBezierPath(roundedRect: shadowR, xRadius: 20, yRadius: 20).fill()

    let badgePath = NSBezierPath(roundedRect: rect, xRadius: 20, yRadius: 20)
    bg.setFill()
    badgePath.fill()
    rgba(44, 36, 27).setStroke()
    badgePath.lineWidth = 6
    badgePath.stroke()

    let pStyle = NSMutableParagraphStyle()
    pStyle.alignment = .center
    let attrs: [NSAttributedString.Key: Any] = [
        .font: NSFont(name: "Menlo-Bold", size: fontSize) ?? NSFont.boldSystemFont(ofSize: fontSize),
        .foregroundColor: rgba(255, 253, 248),
        .paragraphStyle: pStyle
    ]
    let attrStr = NSAttributedString(string: symbol, attributes: attrs)
    let strSize = attrStr.size()
    attrStr.draw(in: NSRect(x: -bw / 2, y: -strSize.height / 2 - 2, width: bw, height: strSize.height + 4))

    cg.restoreGState()
}

drawMathBadge(center: CGPoint(x: 785, y: 745), width: 124, height: 124, bg: rgba(21, 128, 61), symbol: "Σ", fontSize: 70, tiltDeg: 8)
drawMathBadge(center: CGPoint(x: 826, y: 544), width: 112, height: 112, bg: rgba(67, 56, 202), symbol: "π", fontSize: 64, tiltDeg: -10)
drawMathBadge(center: CGPoint(x: 642, y: 816), width: 132, height: 104, bg: rgba(234, 88, 12), symbol: "√x", fontSize: 54, tiltDeg: -5)

// 5. Hero Coral-Gold Fountain Pen poised dynamically writing the magic trail!
cg.saveGState()
// Position nib tip right at (618, 392)
cg.translateBy(x: 618, y: 392)
cg.rotate(by: -42.0 * .pi / 180.0)

// Drop shadow of pen
cg.saveGState()
let penShadow = NSShadow()
penShadow.shadowColor = rgba(15, 23, 42, 0.45)
penShadow.shadowOffset = NSSize(width: 8, height: -12)
penShadow.shadowBlurRadius = 16
penShadow.set()

// 18K Gold Calligraphy Nib (pointing left towards (0,0))
let nibPath = NSBezierPath()
nibPath.move(to: NSPoint(x: 0, y: 0))
nibPath.line(to: NSPoint(x: 78, y: 30))
nibPath.line(to: NSPoint(x: 96, y: 22))
nibPath.line(to: NSPoint(x: 96, y: -22))
nibPath.line(to: NSPoint(x: 78, y: -30))
nibPath.close()
rgba(251, 191, 36).setFill()
nibPath.fill()
cg.restoreGState()

rgba(44, 36, 27).setStroke()
nibPath.lineWidth = 5.5
nibPath.stroke()

// Nib slit & breather hole
let slit = NSBezierPath()
slit.move(to: NSPoint(x: 3, y: 0))
slit.line(to: NSPoint(x: 56, y: 0))
slit.lineWidth = 4
rgba(44, 36, 27).setStroke()
slit.stroke()

rgba(44, 36, 27).setFill()
NSBezierPath(ovalIn: NSRect(x: 50, y: -8, width: 16, height: 16)).fill()

// Dark grip section
let gripRect = NSRect(x: 94, y: -28, width: 52, height: 56)
let gripPath = NSBezierPath(roundedRect: gripRect, xRadius: 8, yRadius: 8)
rgba(30, 41, 59).setFill()
gripPath.fill()
rgba(44, 36, 27).setStroke()
gripPath.lineWidth = 5.5
gripPath.stroke()

// Gold collar ring
let collarRect = NSRect(x: 142, y: -33, width: 20, height: 66)
rgba(251, 191, 36).setFill()
NSBezierPath(roundedRect: collarRect, xRadius: 5, yRadius: 5).fill()
rgba(44, 36, 27).setStroke()
NSBezierPath(roundedRect: collarRect, xRadius: 5, yRadius: 5).stroke()

// Coral-Orange Fountain Pen Barrel
let barrelRect = NSRect(x: 160, y: -37, width: 255, height: 74)
let barrelPath = NSBezierPath(roundedRect: barrelRect, xRadius: 34, yRadius: 34)
rgba(234, 88, 12).setFill()
barrelPath.fill()

// Glossy highlight strip on coral barrel
rgba(254, 215, 170, 0.7).setFill()
NSBezierPath(roundedRect: NSRect(x: 176, y: 12, width: 205, height: 13), xRadius: 6, yRadius: 6).fill()

// Gold end cap & pocket clip
let endBand = NSRect(x: 368, y: -37, width: 18, height: 74)
rgba(251, 191, 36).setFill()
endBand.fill()

rgba(44, 36, 27).setStroke()
barrelPath.lineWidth = 6
barrelPath.stroke()

let clipPath = NSBezierPath(roundedRect: NSRect(x: 245, y: 34, width: 132, height: 14), xRadius: 7, yRadius: 7)
rgba(251, 191, 36).setFill()
clipPath.fill()
rgba(44, 36, 27).setStroke()
clipPath.lineWidth = 4.5
clipPath.stroke()

cg.restoreGState() // End fountain pen

// Inner subtle highlight border on macOS squircle
cg.restoreGState() // End squircle clip
rgba(255, 253, 248, 0.24).setStroke()
squirclePath.lineWidth = 5
squirclePath.stroke()

NSGraphicsContext.restoreGraphicsState()

// Write PNG to assets/icon-source.png
let fm = FileManager.default
let cwd = URL(fileURLWithPath: fm.currentDirectoryPath)
let assetsDir = cwd.appendingPathComponent("assets")
try? fm.createDirectory(at: assetsDir, withIntermediateDirectories: true)
let outURL = assetsDir.appendingPathComponent("icon-source.png")

guard let pngData = bitmapRep.representation(using: .png, properties: [:]) else {
    fputs("Failed to encode PNG\n", stderr)
    exit(1)
}

do {
    try pngData.write(to: outURL, options: .atomic)
    print("Generated artistic fallback icon at \(outURL.path)")
} catch {
    fputs("Failed to write icon: \(error)\n", stderr)
    exit(1)
}
