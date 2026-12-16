// Reads the 6-digit pairing code from Apple's "Enable Password AutoFill" dialog (or a
// notification) using the Accessibility API.
//
// It only looks while a verified request is waiting (at most 60 s), only accepts a code that
// wasn't already on screen when the request started, and only from a window whose text
// mentions a verification code / Password AutoFill. It never logs or stores codes.

import AppKit
import ApplicationServices

struct CodeWindow {
  let owner: String
  let text: String
  let element: AXUIElement
}

enum CodeReader {
  // "Enter this verification code into the browser extension to enable Password AutoFill."
  static let windowHint = try! NSRegularExpression(
    pattern: "verification code|password autofill|passwords? .*code", options: [.caseInsensitive])
  // The dialog shows "391 406"; notifications may show "391406".
  static let code = try! NSRegularExpression(pattern: "(?<!\\d)(?<!\\d[ \\u00a0\\u2009])(\\d{3})[ \\u00a0\\u2009]?(\\d{3})(?![ \\u00a0\\u2009]?\\d)")

  static var trusted: Bool { AXIsProcessTrusted() }

  static func promptForAccess() {
    let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
    _ = AXIsProcessTrustedWithOptions([key: true] as CFDictionary)
  }

  /// The dialog is drawn by a background system process (Chrome launches Apple's helper
  /// directly, so it may not show up as a normal running app). Find every process that owns
  /// an on-screen window, then skip regular apps such as your browser, mail or chat, so a code
  /// in a web page or message can't be picked up. Window owner and PID don't need Screen
  /// Recording permission; the text is read through Accessibility.
  static func windows() -> [CodeWindow] {
    let me = ProcessInfo.processInfo.processIdentifier
    var pids = Set<pid_t>()
    let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    for w in info {
      if let pid = (w[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value { pids.insert(pid) }
    }
    if let nc = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.notificationcenterui").first {
      pids.insert(nc.processIdentifier)
    }
    pids.remove(me)

    var out: [CodeWindow] = []
    for pid in pids {
      let app = NSRunningApplication(processIdentifier: pid)
      if let app, app.activationPolicy == .regular, app.bundleIdentifier != "com.apple.notificationcenterui" { continue }
      let owner = app?.bundleIdentifier ?? app?.localizedName ?? processName(pid)
      let ax = AXUIElementCreateApplication(pid)
      AXUIElementSetMessagingTimeout(ax, 0.2)
      for window in children(ax, kAXWindowsAttribute) {
        var texts: [String] = []
        var budget = 400
        collect(window, depth: 0, budget: &budget, into: &texts)
        if !texts.isEmpty { out.append(CodeWindow(owner: owner, text: texts.joined(separator: " "), element: window)) }
      }
    }
    return out
  }

  private static func processName(_ pid: pid_t) -> String {
    var buf = [CChar](repeating: 0, count: 1024)
    return proc_pidpath(pid, &buf, UInt32(buf.count)) > 0 ? (String(cString: buf) as NSString).lastPathComponent : "pid \(pid)"
  }

  static func codes(in text: String) -> [String] {
    let range = NSRange(text.startIndex..., in: text)
    guard windowHint.firstMatch(in: text, range: range) != nil else { return [] }
    return code.matches(in: text, range: range).compactMap { m in
      guard let a = Range(m.range(at: 1), in: text), let b = Range(m.range(at: 2), in: text) else { return nil }
      return String(text[a]) + String(text[b])
    }
  }

  static func candidates() -> [(code: String, window: CodeWindow)] {
    windows().flatMap { w in codes(in: w.text).map { (code: $0, window: w) } }
  }

  /// Blocks until a new code appears or the timeout passes. On success, presses the dialog's
  /// "Done" button so it doesn't linger.
  static func waitForCode(timeout: TimeInterval) -> String? {
    let baseline = Set(candidates().map(\.code))
    let deadline = Date().addingTimeInterval(min(max(timeout, 1), 60))
    while Date() < deadline {
      let fresh = candidates().filter { !baseline.contains($0.code) }
      let unique = Set(fresh.map(\.code))
      if unique.count == 1, let hit = fresh.first {   // 2+ different new codes: ambiguous, keep waiting
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.5) { pressDone(in: hit.window.element) }
        return hit.code
      }
      Thread.sleep(forTimeInterval: 0.3)
    }
    return nil
  }

  static func pressDone(in window: AXUIElement) {
    var stack = [window], seen = 0
    while let el = stack.popLast(), seen < 400 {
      seen += 1
      if string(el, kAXRoleAttribute) == (kAXButtonRole as String),
         ["Done", "OK"].contains(string(el, kAXTitleAttribute) ?? "") {
        AXUIElementPerformAction(el, kAXPressAction as CFString)
        return
      }
      stack.append(contentsOf: children(el, kAXChildrenAttribute))
    }
  }

  // MARK: AX helpers

  private static func string(_ el: AXUIElement, _ attr: String) -> String? {
    var v: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, attr as CFString, &v) == .success else { return nil }
    return v as? String
  }

  private static func children(_ el: AXUIElement, _ attr: String) -> [AXUIElement] {
    var v: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, attr as CFString, &v) == .success else { return [] }
    return (v as? [AXUIElement]) ?? []
  }

  private static func collect(_ el: AXUIElement, depth: Int, budget: inout Int, into out: inout [String]) {
    guard depth < 16, budget > 0 else { return }
    budget -= 1
    for attr in [kAXValueAttribute, kAXTitleAttribute, kAXDescriptionAttribute] {
      if let s = string(el, attr), !s.isEmpty { out.append(s) }
    }
    for child in children(el, kAXChildrenAttribute) { collect(child, depth: depth + 1, budget: &budget, into: &out) }
  }
}
