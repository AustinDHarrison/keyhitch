// First-run setup when someone opens the downloaded app (rather than launchd starting the agent).
// It does what scripts/install-macos.sh and mac/install.sh do, with no Terminal:
//   1. keeps the app where it is if it was dragged into /Applications (from the .dmg); otherwise
//      copies it to ~/Applications/Keyhitch Helper.app (out of Downloads, the disk image or translocation)
//   2. registers Apple's password helper for Keyhitch (dev.keyhitch.helper)
//   3. registers the Code Helper host (dev.keyhitch.code) and starts the agent at login
// The agent then asks macOS for Accessibility access itself.

import Foundation

enum Setup {
  static let label = "dev.keyhitch.codehelper"
  // Developer build (pinned key) and Chrome Web Store build. Keep in sync with scripts/extension-ids.txt.
  static let extensionIDs = ["nafclhgdbmcmhnmhkdmmcilioojcbpjm", "cpadhoekiamjneflelmcdoieicpdelcf"]
  static let browsers: [(folder: String, name: String)] = [
    ("Google/Chrome", "Chrome"), ("Google/Chrome Beta", "Chrome Beta"), ("Google/Chrome Canary", "Chrome Canary"),
    ("Chromium", "Chromium"), ("BraveSoftware/Brave-Browser", "Brave"), ("Microsoft Edge", "Edge"),
    ("Arc/User Data", "Arc"), ("Dia/User Data", "Dia"), ("Vivaldi", "Vivaldi"),
  ]

  static var home: URL { FileManager.default.homeDirectoryForCurrentUser }
  /// Where the .dmg's Applications link puts it.
  static let systemApp = URL(fileURLWithPath: "/Applications/Keyhitch Helper.app")
  /// Where setup copies it when it is opened from anywhere else.
  static var userApp: URL { home.appendingPathComponent("Applications/Keyhitch Helper.app") }
  /// The copy the login item and the browsers' host files point at: /Applications when the app runs
  /// from there, or when only that copy exists; otherwise the one in the home folder.
  static var installedApp: URL {
    let running = Bundle.main.bundleURL.resolvingSymlinksInPath().standardizedFileURL
    if running == systemApp.standardizedFileURL { return systemApp }
    let fm = FileManager.default
    if fm.fileExists(atPath: systemApp.path) && !fm.fileExists(atPath: userApp.path) { return systemApp }
    return userApp
  }
  /// Where versions before 0.8.1 installed it. Removed on install and uninstall.
  static var legacyApp: URL { home.appendingPathComponent("Applications/PassbridgeCodeHelper.app") }
  static var plistURL: URL { home.appendingPathComponent("Library/LaunchAgents/\(label).plist") }

  /// True when launchd started us as the background agent (old installs pass no flag, but
  /// launchd always sets XPC_SERVICE_NAME to the job label).
  static var launchedAsAgent: Bool {
    CommandLine.arguments.contains("--agent") || ProcessInfo.processInfo.environment["XPC_SERVICE_NAME"] == label
  }

  struct Outcome {
    var browsers: [String] = []
    var appleHelper: String?
    var reinstalled = false
  }

  enum SetupError: LocalizedError {
    case noBrowser
    var errorDescription: String? {
      switch self {
      case .noBrowser: return "No Chrome, Brave, Edge, Arc or Vivaldi profile was found. Open your browser once, then try again."
      }
    }
  }

  static func findAppleHelper() -> String? {
    let dirs = ["/Library/Google/Chrome/NativeMessagingHosts",
                home.path + "/Library/Application Support/Google/Chrome/NativeMessagingHosts",
                "/Library/Application Support/Chromium/NativeMessagingHosts",
                "/Library/Microsoft/Edge/NativeMessagingHosts"]
    var candidates: [String] = []
    for dir in dirs {
      let m = dir + "/com.apple.passwordmanager.json"
      guard let data = FileManager.default.contents(atPath: m),
            let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
            var p = obj["path"] as? String else { continue }
      if !p.hasPrefix("/") { p = dir + "/" + p }
      candidates.append(p)
    }
    let app = "/System/Library/CoreServices/PasswordManagerBrowserExtensionHelper.app/Contents/MacOS/PasswordManagerBrowserExtensionHelper"
    candidates += ["/System/Cryptexes/App" + app, app]
    return candidates.first { FileManager.default.isExecutableFile(atPath: $0) }
  }

  static func writeHost(name: String, description: String, path: String, into dir: URL) throws {
    let obj: [String: Any] = [
      "name": name, "description": description, "path": path, "type": "stdio",
      "allowed_origins": extensionIDs.map { "chrome-extension://\($0)/" },
    ]
    let data = try JSONSerialization.data(withJSONObject: obj, options: [.prettyPrinted, .withoutEscapingSlashes])
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    try data.write(to: dir.appendingPathComponent("\(name).json"), options: .atomic)
  }

  @discardableResult
  static func run(_ tool: String, _ args: [String]) -> Int32 {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: tool)
    p.arguments = args
    p.standardOutput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    do { try p.run(); p.waitUntilExit(); return p.terminationStatus } catch { return -1 }
  }

  static func install() throws -> Outcome {
    let fm = FileManager.default
    var out = Outcome()

    // 1. Put the app somewhere stable. Keep an identical installed copy as it is. A different build
    //    from the same signer keeps the Accessibility grant; any other build gets a fresh one.
    let source = Bundle.main.bundleURL.resolvingSymlinksInPath().standardizedFileURL
    let dest = installedApp.standardizedFileURL
    let exe = "Contents/MacOS/KeyhitchCodeHelper"
    let same = source == dest || fm.contentsEqual(atPath: source.appendingPathComponent(exe).path,
                                                  andPath: dest.appendingPathComponent(exe).path)
    run("/bin/launchctl", ["bootout", "gui/\(getuid())/\(label)"])
    if source != legacyApp.standardizedFileURL { try? fm.removeItem(at: legacyApp) }
    // Running from /Applications: an older copy in the home folder would only confuse things.
    // If macOS sees it as a different app, its Accessibility grant no longer fits this one.
    if dest == systemApp.standardizedFileURL, fm.fileExists(atPath: userApp.path) {
      if !fm.contentsEqual(atPath: userApp.appendingPathComponent(exe).path, andPath: source.appendingPathComponent(exe).path),
         !Signature.sameApp(userApp, source) {
        run("/usr/bin/tccutil", ["reset", "Accessibility", label])
        out.reinstalled = true
      }
      try? fm.removeItem(at: userApp)
    }
    removePassbridge()
    if !same {
      try fm.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
      let sameApp = Signature.sameApp(dest, source)
      if fm.fileExists(atPath: dest.path) { try fm.removeItem(at: dest) }
      try fm.copyItem(at: source, to: dest)
      run("/usr/bin/xattr", ["-dr", "com.apple.quarantine", dest.path])
      if !sameApp { run("/usr/bin/tccutil", ["reset", "Accessibility", label]) }
      out.reinstalled = true
    }

    // 2 + 3. Register both native hosts in every browser profile folder that exists.
    (out.appleHelper, out.browsers) = try registerHosts()
    if out.browsers.isEmpty { throw SetupError.noBrowser }

    // Start the agent now and at every login.
    let plist: [String: Any] = [
      "Label": label,
      "ProgramArguments": [dest.appendingPathComponent(exe).path, "--agent"],
      "RunAtLoad": true, "KeepAlive": true, "ProcessType": "Background",
      "StandardErrorPath": "/tmp/keyhitch-codehelper.log",
    ]
    try fm.createDirectory(at: plistURL.deletingLastPathComponent(), withIntermediateDirectories: true)
    try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0).write(to: plistURL, options: .atomic)
    run("/bin/launchctl", ["bootstrap", "gui/\(getuid())", plistURL.path])
    return out
  }

  /// Writes both native host manifests (pointing at the installed app) into every browser
  /// profile folder that exists. Returns Apple's helper path and the browsers it found.
  @discardableResult
  static func registerHosts() throws -> (String?, [String]) {
    let fm = FileManager.default
    let apple = findAppleHelper()
    let hostBinary = installedApp.appendingPathComponent("Contents/MacOS/keyhitch-code-host").path
    var found: [String] = []
    for b in browsers {
      let dir = home.appendingPathComponent("Library/Application Support/\(b.folder)", isDirectory: true)
      var isDir: ObjCBool = false
      guard fm.fileExists(atPath: dir.path, isDirectory: &isDir), isDir.boolValue else { continue }
      let hosts = dir.appendingPathComponent("NativeMessagingHosts", isDirectory: true)
      if let apple {
        try writeHost(name: "dev.keyhitch.helper", description: "Apple password helper, registered for Keyhitch", path: apple, into: hosts)
      }
      try writeHost(name: "dev.keyhitch.code", description: "Keyhitch Code Helper", path: hostBinary, into: hosts)
      found.append(b.name)
    }
    return (apple, found)
  }

  static var isInstalled: Bool { FileManager.default.fileExists(atPath: installedApp.path) }

  /// True when this exact build is already installed, its login item exists and the agent answers:
  /// opening the app again then shows its status instead of running setup a second time.
  static var isCurrentInstall: Bool {
    let fm = FileManager.default
    let exe = "Contents/MacOS/KeyhitchCodeHelper"
    let source = Bundle.main.bundleURL.resolvingSymlinksInPath().standardizedFileURL
    let dest = installedApp.standardizedFileURL
    let sameBuild = source == dest || fm.contentsEqual(atPath: source.appendingPathComponent(exe).path,
                                                       andPath: dest.appendingPathComponent(exe).path)
    return isInstalled && sameBuild && fm.fileExists(atPath: plistURL.path) && agentRunning()
  }

  /// Removes everything install() (or mac/install.sh / scripts/install-macos.sh) added: both native
  /// host registrations in every browser, the login item, the socket folder, the Accessibility
  /// entry and the installed app. Stops the agent last (which ends this process if it is the agent).
  static func uninstall() {
    let fm = FileManager.default
    for b in browsers {
      let hosts = home.appendingPathComponent("Library/Application Support/\(b.folder)/NativeMessagingHosts", isDirectory: true)
      for name in ["dev.keyhitch.helper", "dev.keyhitch.code"] {
        try? fm.removeItem(at: hosts.appendingPathComponent("\(name).json"))
      }
    }
    try? fm.removeItem(at: plistURL)
    try? fm.removeItem(at: home.appendingPathComponent("Library/Application Support/Keyhitch", isDirectory: true))
    run("/usr/bin/tccutil", ["reset", "Accessibility", label])
    try? fm.removeItem(at: userApp)
    try? fm.removeItem(at: systemApp)
    try? fm.removeItem(at: legacyApp)
    removePassbridge()
    run("/bin/launchctl", ["bootout", "gui/\(getuid())/\(label)"])
  }

  /// Removes a helper installed before the rename to Keyhitch (Dec 2026): its login item, app,
  /// socket folder, Accessibility entry and both native host registrations.
  static func removePassbridge() {
    let fm = FileManager.default
    let oldLabel = "dev.passbridge.codehelper"
    run("/bin/launchctl", ["bootout", "gui/\(getuid())/\(oldLabel)"])
    try? fm.removeItem(at: home.appendingPathComponent("Library/LaunchAgents/\(oldLabel).plist"))
    try? fm.removeItem(at: home.appendingPathComponent("Applications/Passbridge Helper.app"))
    try? fm.removeItem(at: home.appendingPathComponent("Library/Application Support/Passbridge", isDirectory: true))
    for b in browsers {
      let hosts = home.appendingPathComponent("Library/Application Support/\(b.folder)/NativeMessagingHosts", isDirectory: true)
      for name in ["dev.passbridge.helper", "dev.passbridge.code"] {
        try? fm.removeItem(at: hosts.appendingPathComponent("\(name).json"))
      }
    }
    run("/usr/bin/tccutil", ["reset", "Accessibility", oldLabel])
  }

  /// Asks the running agent whether it has Accessibility access (same socket the host uses;
  /// it rejects us as a peer, but "unauthorized" still proves it's running).
  static func agentRunning() -> Bool {
    let path = home.appendingPathComponent("Library/Application Support/Keyhitch/agent.sock").path
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { return false }
    defer { close(fd) }
    var addr = sockaddr_un()
    addr.sun_family = sa_family_t(AF_UNIX)
    withUnsafeMutablePointer(to: &addr.sun_path) { ptr in
      ptr.withMemoryRebound(to: CChar.self, capacity: path.utf8.count + 1) { strcpy($0, path) }
    }
    return withUnsafePointer(to: &addr) {
      $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
    } == 0
  }
}
