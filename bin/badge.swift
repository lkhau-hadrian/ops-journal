// badge — draw a ticket's background for WezTerm: its number, large and faint in the
// project colour, with the project and title under it. Usage: badge <out.png> <id> <project> <#hex> <title>
import AppKit
let a = CommandLine.arguments
let (out, id, proj, hex, title) = (a[1], a[2], a[3], a[4], a[5])
func color(_ h: String, _ alpha: CGFloat) -> NSColor {
  var v: UInt64 = 0; Scanner(string: String(h.dropFirst())).scanHexInt64(&v)
  return NSColor(srgbRed: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: alpha)
}
let W = 2400, H = 1400
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: W, pixelsHigh: H, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
func draw(_ s: String, size: CGFloat, weight: NSFont.Weight, alpha: CGFloat, y: CGFloat) {
  let attrs: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: size, weight: weight), .foregroundColor: color(hex, alpha), .kern: size * -0.02]
  let str = NSAttributedString(string: s, attributes: attrs)
  str.draw(at: NSPoint(x: CGFloat(W) - str.size().width - 90, y: y))
}
draw(id, size: 520, weight: .heavy, alpha: 0.20, y: 820)
draw(proj.uppercased(), size: 64, weight: .semibold, alpha: 0.55, y: 720)
var t = ""; for w in title.split(separator: " ") { if (t + " " + w).count > 46 { t += " …"; break }; t += (t.isEmpty ? "" : " ") + w }
draw(t, size: 52, weight: .regular, alpha: 0.42, y: 640)
NSGraphicsContext.current = nil
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
