// Opens Apple's Passwords app so a login can be edited there, and types the site into its
// search field.
//
// Passwords.app (macOS 15 and later) has no documented URL scheme for opening an entry, so the
// agent opens the app and then, if it has Accessibility, waits for the search field to appear
// (the app may still be locked behind Touch ID) and types the site name. On macOS 14 it opens
// System Settings > Passwords instead and leaves the search to you.

import AppKit
import ApplicationServices

enum PasswordsOpener {
  static let bundleID = "com.apple.Passwords"
  static let settingsURL = URL(string: "x-apple.systempreferences:com.apple.Passwords-Settings.extension")!

  /// Only a site name is ever typed: letters, digits, dots and hyphens, at most 253 characters.
  static func clean(_ query: String?) -> String? {
    guard let q = query?.lowercased(), !q.isEmpty, q.count <= 253,
          q.unicodeScalars.allSatisfy({ CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789.-").contains($0) })
    else { return nil }
    return q
  }

  /// Returns "app", "settings" or nil if nothing could be opened.
  static func open(query: String?) -> String? {
    let query = clean(query)
    if let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundleID) {
      let done = DispatchSemaphore(value: 0)
      let config = NSWorkspace.OpenConfiguration()
      config.activates = true
      var opened = false
      NSWorkspace.shared.openApplication(at: app, configuration: config) { running, _ in
        opened = running != nil
        done.signal()
      }
      _ = done.wait(timeout: .now() + 5)
      guard opened else { return nil }
      if let query, CodeReader.trusted {
        DispatchQueue.global().async { typeSearch(query) }
      }
      return "app"
    }
    return NSWorkspace.shared.open(settingsURL) ? "settings" : nil
  }

  /// Waits up to 30 s for the Passwords window's search field (you may need to unlock the app
  /// first), focuses it and types the query.
  static func typeSearch(_ query: String) {
    let deadline = Date().addingTimeInterval(30)
    while Date() < deadline {
      if let app = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID).first {
        let ax = AXUIElementCreateApplication(app.processIdentifier)
        AXUIElementSetMessagingTimeout(ax, 0.3)
        if let field = searchField(in: ax) {
          AXUIElementSetAttributeValue(field, kAXFocusedAttribute as CFString, kCFBooleanTrue)
          // Setting the value directly doesn't always run the app's filter, so type it.
          AXUIElementSetAttributeValue(field, kAXValueAttribute as CFString, "" as CFString)
          Thread.sleep(forTimeInterval: 0.15)
          guard app.isActive else { return }
          type(query)
          return
        }
      }
      Thread.sleep(forTimeInterval: 0.4)
    }
  }

  private static func searchField(in app: AXUIElement) -> AXUIElement? {
    var stack: [AXUIElement] = []
    var v: CFTypeRef?
    if AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &v) == .success, let ws = v as? [AXUIElement] {
      stack = ws
    }
    var seen = 0
    while let el = stack.popLast(), seen < 800 {
      seen += 1
      if attr(el, kAXSubroleAttribute) == (kAXSearchFieldSubrole as String) { return el }
      var c: CFTypeRef?
      if AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &c) == .success, let kids = c as? [AXUIElement] {
        stack.append(contentsOf: kids)
      }
    }
    return nil
  }

  private static func attr(_ el: AXUIElement, _ name: String) -> String? {
    var v: CFTypeRef?
    guard AXUIElementCopyAttributeValue(el, name as CFString, &v) == .success else { return nil }
    return v as? String
  }

  private static func type(_ text: String) {
    let src = CGEventSource(stateID: .hidSystemState)
    for ch in text.utf16 {
      var c = ch
      for down in [true, false] {
        guard let e = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: down) else { continue }
        e.keyboardSetUnicodeString(stringLength: 1, unicodeString: &c)
        e.post(tap: .cghidEventTap)
      }
      Thread.sleep(forTimeInterval: 0.01)
    }
  }
}
