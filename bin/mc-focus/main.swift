// mc-focus — one key, from any app, brings the Mission Control window to the front so the
// keyboard drives its selector again. Nothing else changes: the page keeps its selector
// where it was, because coming to the front only tells it "this window is in use".
//
// It watches key presses (listen-only: it never blocks, changes or records what you type)
// and acts on one key code, read from ~/.ops/mc-focus.json {"key": <code>}. With no key
// set it is in learn mode: the next key you press is saved as the key. Needs Input
// Monitoring permission, asked for on first run.
import AppKit
import CoreGraphics

let ops = (ProcessInfo.processInfo.environment["OPS_HOME"] ?? NSHomeDirectory() + "/.ops")
let conf = URL(fileURLWithPath: ops + "/mc-focus.json")
let log = ops + "/mc-focus.log"
func note(_ s: String) {
  let line = "\(ISO8601DateFormatter().string(from: Date())) \(s)\n"
  if let h = FileHandle(forWritingAtPath: log) { h.seekToEndOfFile(); h.write(line.data(using: .utf8)!); h.closeFile() }
  else { try? line.write(toFile: log, atomically: true, encoding: .utf8) }
}
var key: Int64? = (try? JSONSerialization.jsonObject(with: Data(contentsOf: conf))) .flatMap { ($0 as? [String: Any])?["key"] as? Int }.map { Int64($0) }

// The Mission Control window is Chrome's installed-app window titled "Mission Control".
// Raising it by index keeps its tab and page state; activate crosses Spaces to it.
let raise = NSAppleScript(source: """
tell application "Google Chrome"
  repeat with w in every window
    if title of w is "Mission Control" then
      set index of w to 1
      activate
      return "raised"
    end if
  end repeat
end tell
return "no window"
""")!

if !CGPreflightListenEventAccess() { CGRequestListenEventAccess(); note("asked for Input Monitoring; grant it, then this restarts") }

let mask = CGEventMask(1 << CGEventType.keyDown.rawValue)
let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly, eventsOfInterest: mask, callback: { _, type, ev, _ in
  if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput { return Unmanaged.passUnretained(ev) }
  if ev.getIntegerValueField(.keyboardEventAutorepeat) != 0 { return Unmanaged.passUnretained(ev) }
  let code = ev.getIntegerValueField(.keyboardEventKeycode)
  if key == nil {
    key = code
    try? JSONSerialization.data(withJSONObject: ["key": code]).write(to: conf)
    note("learned key \(code)")
  } else if code == key {
    var err: NSDictionary?
    let r = raise.executeAndReturnError(&err).stringValue ?? "error \(err ?? [:])"
    note("key \(code): \(r)")
  }
  return Unmanaged.passUnretained(ev)
}, userInfo: nil)
guard let tap else { note("no permission yet: grant Input Monitoring to MC Focus"); exit(1) }
CFRunLoopAddSource(CFRunLoopGetCurrent(), CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes)
CGEvent.tapEnable(tap: tap, enable: true)
note(key == nil ? "running, learn mode: press the key you want" : "running, key \(key!)")
CFRunLoopRun()
