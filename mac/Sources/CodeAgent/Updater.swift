// Updates Keyhitch Helper in place from the newest GitHub release.
//
// Only runs when asked: the Update button in Keyhitch's Settings (the "update" op over the
// agent socket) or Check for updates in this app's window. Steps:
//   1. Ask api.github.com for the latest release of AustinDHarrison/keyhitch.
//   2. Download Keyhitch-Helper.zip and its .sha256 from that release (github.com only, HTTPS).
//   3. Check the SHA-256, unzip, check the bundle ID, the version (must be newer) and the code
//      signature, then swap it into the installed copy (/Applications or ~/Applications). A copy
//      signed with a certificate only accepts updates from the same signer (Signature.swift).
//   4. Refresh the native host files. The caller restarts the agent.
// Between two builds from the same signer, Accessibility stays on. Coming from an ad-hoc build,
// macOS treats the update as a new app: Accessibility has to be switched on again (the stale
// entry is reset so the switch shows the truth).

import CryptoKit
import Foundation

enum Updater {
  static let repo = "AustinDHarrison/keyhitch"
  static let asset = "Keyhitch-Helper.zip"
  static let bundleID = "dev.keyhitch.codehelper"

  struct Release: Sendable {
    let version: String
    let zip: URL
    let sha: URL
    let page: URL?
  }

  enum UpdateError: LocalizedError {
    case network(String), noRelease, notReady, untrustedURL, badChecksum, badBundle(String), notNewer(String)
    var errorDescription: String? {
      switch self {
      case .network(let m): return "Couldn't reach GitHub (\(m))."
      case .noRelease: return "No release was found on GitHub."
      case .notReady: return "The newest release doesn't have the Mac app yet. Try again in a few minutes."
      case .untrustedURL: return "The download wasn't on Keyhitch's GitHub page, so it was skipped."
      case .badChecksum: return "The download didn't match its fingerprint, so it wasn't installed."
      case .badBundle(let m): return "The download isn't a valid Keyhitch Helper (\(m))."
      case .notNewer(let v): return "Version \(v) is already installed."
      }
    }
  }

  static var currentVersion: String {
    Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0"
  }

  /// True when a is a newer dotted version than b ("1.2.0" > "1.1.9").
  static func isNewer(_ a: String, than b: String) -> Bool {
    let parse = { (v: String) in v.trimmingCharacters(in: CharacterSet(charactersIn: "v")).split(separator: ".").map { Int($0) ?? 0 } }
    let x = parse(a), y = parse(b)
    for i in 0..<max(x.count, y.count) {
      let p = i < x.count ? x[i] : 0, q = i < y.count ? y[i] : 0
      if p != q { return p > q }
    }
    return false
  }

  private static let session: URLSession = {
    let c = URLSessionConfiguration.ephemeral // no cookies, no cache on disk
    c.timeoutIntervalForRequest = 30
    c.timeoutIntervalForResource = 300
    c.httpAdditionalHeaders = ["User-Agent": "Keyhitch-Helper/\(currentVersion)"]
    return URLSession(configuration: c)
  }()

  /// Plain blocking fetch, so the agent's per-connection thread can wait on it.
  private static func get(_ url: URL, accept: String? = nil) throws -> Data {
    var req = URLRequest(url: url)
    if let accept { req.setValue(accept, forHTTPHeaderField: "Accept") }
    let done = DispatchSemaphore(value: 0)
    var result: Result<Data, Error> = .failure(UpdateError.network("no reply"))
    session.dataTask(with: req) { data, response, error in
      defer { done.signal() }
      if let error { result = .failure(UpdateError.network(error.localizedDescription)); return }
      let code = (response as? HTTPURLResponse)?.statusCode ?? 0
      // Every hop, redirects included, has to stay on GitHub over HTTPS.
      guard let final = response?.url, final.scheme == "https", trustedHost(final.host) else { result = .failure(UpdateError.untrustedURL); return }
      if code == 404 { result = .failure(UpdateError.noRelease); return }
      guard code == 200, let data else { result = .failure(UpdateError.network("HTTP \(code)")); return }
      result = .success(data)
    }.resume()
    done.wait()
    return try result.get()
  }

  private static func trustedHost(_ host: String?) -> Bool {
    guard let host else { return false }
    return ["api.github.com", "github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"].contains(host)
  }

  /// The newest release, or nil if it isn't newer than what's running.
  static func latest() throws -> Release? {
    let data = try get(URL(string: "https://api.github.com/repos/\(repo)/releases/latest")!, accept: "application/vnd.github+json")
    guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
          let tag = obj["tag_name"] as? String else { throw UpdateError.noRelease }
    let version = tag.hasPrefix("v") ? String(tag.dropFirst()) : tag
    guard isNewer(version, than: currentVersion) else { return nil }
    let assets = (obj["assets"] as? [[String: Any]]) ?? []
    func url(_ name: String) -> URL? {
      guard let s = assets.first(where: { $0["name"] as? String == name })?["browser_download_url"] as? String else { return nil }
      return URL(string: s)
    }
    guard let zip = url(asset), let sha = url(asset + ".sha256") else { throw UpdateError.notReady }
    let prefix = "https://github.com/\(repo)/releases/download/"
    guard zip.absoluteString.hasPrefix(prefix), sha.absoluteString.hasPrefix(prefix) else { throw UpdateError.untrustedURL }
    return Release(version: version, zip: zip, sha: sha, page: (obj["html_url"] as? String).flatMap(URL.init(string:)))
  }

  /// True when the installed copy is signed with a certificate: its updates have to come from the
  /// same signer, so they keep the Accessibility grant.
  static var keepsAccess: Bool { Signature.hasCertificate(Setup.installedApp) }

  struct Installed: Sendable {
    let version: String
    /// False when macOS sees the update as a new app, so Accessibility has to be turned on again.
    let accessKept: Bool
  }

  /// Downloads, checks and installs `release`. Doesn't restart anything.
  @discardableResult
  static func install(_ release: Release) throws -> Installed {
    let fm = FileManager.default
    let work = fm.temporaryDirectory.appendingPathComponent("keyhitch-update-\(UUID().uuidString)", isDirectory: true)
    try fm.createDirectory(at: work, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    defer { try? fm.removeItem(at: work) }

    let zip = try get(release.zip)
    let shaText = String(decoding: try get(release.sha), as: UTF8.self)
    let expected = shaText.split(whereSeparator: { $0 == " " || $0 == "\n" }).first.map { $0.lowercased() } ?? ""
    let actual = SHA256.hash(data: zip).map { String(format: "%02x", $0) }.joined()
    guard expected.count == 64, expected == actual else { throw UpdateError.badChecksum }

    let zipURL = work.appendingPathComponent(asset)
    try zip.write(to: zipURL)
    let unzipped = work.appendingPathComponent("app", isDirectory: true)
    guard Setup.run("/usr/bin/ditto", ["-x", "-k", zipURL.path, unzipped.path]) == 0 else { throw UpdateError.badBundle("couldn't unzip") }
    let app = unzipped.appendingPathComponent("Keyhitch Helper.app", isDirectory: true)
    guard let info = NSDictionary(contentsOf: app.appendingPathComponent("Contents/Info.plist")) else { throw UpdateError.badBundle("no Info.plist") }
    guard info["CFBundleIdentifier"] as? String == bundleID else { throw UpdateError.badBundle("wrong bundle ID") }
    let version = info["CFBundleShortVersionString"] as? String ?? ""
    guard version == release.version else { throw UpdateError.badBundle("version \(version), expected \(release.version)") }
    guard isNewer(version, than: currentVersion) else { throw UpdateError.notNewer(version) }
    guard Setup.run("/usr/bin/codesign", ["--verify", "--deep", "--strict", app.path]) == 0 else { throw UpdateError.badBundle("signature check failed") }
    for exe in ["KeyhitchCodeHelper", "keyhitch-code-host"] {
      guard fm.isExecutableFile(atPath: app.appendingPathComponent("Contents/MacOS/\(exe)").path) else { throw UpdateError.badBundle("missing \(exe)") }
    }

    let dest = Setup.installedApp
    let sameApp = Signature.sameApp(dest, app)
    guard sameApp || !keepsAccess else { throw UpdateError.badBundle("it isn't signed by the same developer") }

    // Swap it in. The running agent keeps its old binary mapped until it restarts.
    try fm.createDirectory(at: dest.deletingLastPathComponent(), withIntermediateDirectories: true)
    Setup.run("/usr/bin/xattr", ["-dr", "com.apple.quarantine", app.path])
    if fm.fileExists(atPath: dest.path) {
      _ = try fm.replaceItemAt(dest, withItemAt: app, backupItemName: nil, options: [])
    } else {
      try fm.moveItem(at: app, to: dest)
    }
    try? fm.removeItem(at: Setup.legacyApp)
    if !sameApp { Setup.run("/usr/bin/tccutil", ["reset", "Accessibility", bundleID]) }
    try Setup.registerHosts()
    return Installed(version: version, accessKept: sameApp)
  }

  /// Restarts the background agent so the new build takes over (launchd's KeepAlive starts it).
  static func restartAgent() {
    Setup.run("/bin/launchctl", ["kickstart", "-k", "gui/\(getuid())/\(Setup.label)"])
  }
}
