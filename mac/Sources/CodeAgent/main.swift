// Keyhitch Code Helper agent. Runs as a LaunchAgent inside KeyhitchCodeHelper.app so the
// Accessibility permission belongs to this app, not to your browser.
//
//   KeyhitchCodeHelper --agent    serve requests on the socket (how launchd starts it)
//   KeyhitchCodeHelper --dump     print notification text for 30 s (for tuning; shows codes!)
//   KeyhitchCodeHelper --setup    setup window, even while the agent runs
//   KeyhitchCodeHelper --update   download and install the newest release, then restart the agent
//   KeyhitchCodeHelper            (opened by a person) first-run setup window, see Setup.swift

import AppKit
import Foundation

let supportDir = FileManager.default.homeDirectoryForCurrentUser
  .appendingPathComponent("Library/Application Support/Keyhitch", isDirectory: true)
let socketPath = supportDir.appendingPathComponent("agent.sock").path
let hostURL = Bundle.main.bundleURL.appendingPathComponent("Contents/MacOS/keyhitch-code-host")

func logLine(_ s: String) { FileHandle.standardError.write(("[keyhitch-agent] " + s + "\n").data(using: .utf8)!) }

if CommandLine.arguments.contains("--setup") || (!Setup.launchedAsAgent && !CommandLine.arguments.contains("--dump") && !CommandLine.arguments.contains("--update")) {
  MainActor.assumeIsolated { SetupWindow.run() }
}

if CommandLine.arguments.contains("--update") {
  do {
    guard let release = try Updater.latest() else { print("Already up to date (\(Updater.currentVersion))."); exit(0) }
    print("Updated to \(try Updater.install(release).version).")
    Updater.restartAgent()
    exit(0)
  } catch { logLine(error.localizedDescription); exit(1) }
}

if CommandLine.arguments.contains("--dump") {
  CodeReader.promptForAccess()
  guard CodeReader.trusted else { logLine("Grant Accessibility access first."); exit(1) }
  for _ in 0..<30 {
    print("---- \(Date())")
    for w in CodeReader.windows() {
      let found = CodeReader.codes(in: w.text).isEmpty ? "" : "  <-- code found"
      print("— [\(w.owner)] \(w.text)\(found)")
    }
    Thread.sleep(forTimeInterval: 1)
  }
  exit(0)
}

// Chrome can quit while a request is waiting (up to 30 s for a code). Writing the reply to the
// closed socket would otherwise end the agent.
signal(SIGPIPE, SIG_IGN)

CodeReader.promptForAccess()

let peerCheck: PeerCheck
do { peerCheck = try PeerCheck(hostURL: hostURL) } catch { logLine("\(error)"); exit(1) }

// Socket lives in a 0700 directory and is itself 0600. Peer verification is the real gate.
try? FileManager.default.createDirectory(at: supportDir, withIntermediateDirectories: true,
                                         attributes: [.posixPermissions: 0o700])
chmod(supportDir.path, 0o700)
unlink(socketPath)

let server = socket(AF_UNIX, SOCK_STREAM, 0)
var addr = sockaddr_un()
addr.sun_family = sa_family_t(AF_UNIX)
withUnsafeMutablePointer(to: &addr.sun_path) { ptr in
  ptr.withMemoryRebound(to: CChar.self, capacity: socketPath.utf8.count + 1) { strcpy($0, socketPath) }
}
let bound = withUnsafePointer(to: &addr) {
  $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(server, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) }
}
guard server >= 0, bound == 0, listen(server, 4) == 0 else { logLine("can't listen on \(socketPath)"); exit(1) }
chmod(socketPath, 0o600)
logLine("listening")

let updateLock = NSLock() // one update at a time

func reply(_ fd: Int32, _ obj: [String: Any]) {
  guard var data = try? JSONSerialization.data(withJSONObject: obj) else { return }
  data.append(0x0A)
  _ = data.withUnsafeBytes { write(fd, $0.baseAddress, $0.count) }
}

func readRequest(_ fd: Int32) -> [String: Any]? {
  var data = Data()
  var byte: UInt8 = 0
  while data.count < 4096, read(fd, &byte, 1) == 1 {
    if byte == 0x0A { break }
    data.append(byte)
  }
  return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
}

func handle(_ fd: Int32) {
  defer { close(fd) }
  do { try peerCheck.verify(socket: fd) } catch {
    logLine("rejected connection: \(error)")
    return reply(fd, ["error": "unauthorized"])
  }
  guard let req = readRequest(fd), let op = req["op"] as? String else { return reply(fd, ["error": "bad request"]) }
  switch op {
  case "ping":
    reply(fd, ["ok": true, "accessibility": CodeReader.trusted, "version": Updater.currentVersion, "canUpdate": true,
               "keepsAccess": Updater.keepsAccess])
  case "waitForCode":
    guard CodeReader.trusted else { return reply(fd, ["error": "accessibility-not-granted"]) }
    let timeout = ((req["timeoutMs"] as? NSNumber)?.doubleValue ?? 30000) / 1000
    if let code = CodeReader.waitForCode(timeout: timeout) { reply(fd, ["code": code]) }
    else { reply(fd, ["error": "timeout"]) }
  case "openPasswords":
    // The popup's "Edit in Passwords" button. Opens Apple's app; types the site name into its
    // search when Accessibility is on.
    if let opened = PasswordsOpener.open(query: req["query"] as? String) {
      reply(fd, ["ok": true, "opened": opened, "search": opened == "app" && CodeReader.trusted])
    } else { reply(fd, ["error": "couldn't open Passwords"]) }
  case "update":
    // The Update button in Keyhitch's settings. Downloads, checks and installs the newest
    // release (Updater.swift), answers, then exits so launchd starts the new build.
    updateLock.lock()
    defer { updateLock.unlock() }
    do {
      guard let release = try Updater.latest() else { return reply(fd, ["error": "Already up to date (\(Updater.currentVersion))."]) }
      let done = try Updater.install(release)
      logLine("updated to \(done.version)")
      reply(fd, ["ok": true, "version": done.version, "accessKept": done.accessKept])
      DispatchQueue.global().asyncAfter(deadline: .now() + 0.5) { exit(0) }
    } catch {
      logLine("update failed: \(error.localizedDescription)")
      reply(fd, ["error": error.localizedDescription])
    }
  case "uninstall":
    // Asked for by the Uninstall button in Keyhitch's settings (only Keyhitch's own host gets here).
    reply(fd, ["ok": true])
    DispatchQueue.global().asyncAfter(deadline: .now() + 0.3) { Setup.uninstall(); exit(0) }
  default:
    reply(fd, ["error": "unknown op"])
  }
}

// Each connection on its own thread, so a status check from Settings isn't stuck behind a
// waitForCode that can take up to 30 s.
Thread.detachNewThread {
  while true {
    let fd = accept(server, nil, nil)
    if fd >= 0 { Thread.detachNewThread { handle(fd) } }
  }
}

// No NSApplication here on purpose: an AppKit app registers with Launch Services, and then
// opening KeyhitchCodeHelper.app (Finder, Spotlight) would just "reopen" this hidden process
// instead of showing the setup window. A plain run loop keeps the agent invisible to that.
dispatchMain()
