// Verifies who is on the other end of the agent socket, using the kernel's audit token
// (not a PID, so it can't be raced). A request is answered only if:
//   1. the peer is exactly our bundled keyhitch-code-host binary (same code-signing hash), and
//   2. that process's parent is a browser signed by one of the allowed developer teams.
// Chrome only launches the host for the extension ID in the host manifest, so together this
// means: only Keyhitch, running in your real browser, can receive a code.

import Darwin
import Foundation
import Security

private let kSolLocal: Int32 = 0          // SOL_LOCAL
private let kLocalPeerPID: Int32 = 0x002  // LOCAL_PEERPID
private let kLocalPeerToken: Int32 = 0x006 // LOCAL_PEERTOKEN

// Verify with: codesign -dv --verbose=4 "/Applications/Google Chrome.app" 2>&1 | grep TeamIdentifier
let allowedBrowserTeams = [
  "EQHXZ8M8AV", // Google (Chrome, Chrome Beta/Canary)
  "UBF8T346G9", // Microsoft (Edge)
  "KL8N8XSYF4", // Brave
  "S6N382Y83G", // The Browser Company (Arc, Dia)
  "4XF3XNRN6Y", // Vivaldi
]

enum PeerError: Error, CustomStringConvertible {
  case noToken, notOurHost, parentNotBrowser, setup(String)
  var description: String {
    switch self {
    case .noToken: return "no audit token"
    case .notOurHost: return "peer is not keyhitch-code-host"
    case .parentNotBrowser: return "host was not launched by an allowed browser"
    case .setup(let s): return s
    }
  }
}

struct PeerCheck {
  let expectedCDHash: Data
  let browserRequirement: SecRequirement

  init(hostURL: URL) throws {
    var staticCode: SecStaticCode?
    guard SecStaticCodeCreateWithPath(hostURL as CFURL, [], &staticCode) == errSecSuccess, let sc = staticCode,
          SecStaticCodeCheckValidity(sc, [], nil) == errSecSuccess,
          let hash = PeerCheck.cdhash(sc) else {
      throw PeerError.setup("bundled host missing or not signed: \(hostURL.path)")
    }
    expectedCDHash = hash

    let teams = allowedBrowserTeams.map { "certificate leaf[subject.OU] = \"\($0)\"" }.joined(separator: " or ")
    var req: SecRequirement?
    guard SecRequirementCreateWithString("anchor apple generic and (\(teams))" as CFString, [], &req) == errSecSuccess,
          let r = req else { throw PeerError.setup("bad requirement") }
    browserRequirement = r
  }

  static func cdhash(_ code: SecStaticCode) -> Data? {
    var info: CFDictionary?
    guard SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
          let dict = info as? [String: Any] else { return nil }
    return dict[kSecCodeInfoUnique as String] as? Data
  }

  func verify(socket fd: Int32) throws {
    var token = audit_token_t()
    var len = socklen_t(MemoryLayout<audit_token_t>.size)
    guard getsockopt(fd, kSolLocal, kLocalPeerToken, &token, &len) == 0 else { throw PeerError.noToken }
    var pid: pid_t = 0
    var pidLen = socklen_t(MemoryLayout<pid_t>.size)
    guard getsockopt(fd, kSolLocal, kLocalPeerPID, &pid, &pidLen) == 0 else { throw PeerError.noToken }

    // 1. Exactly our host binary.
    let tokenData = withUnsafeBytes(of: &token) { Data($0) }
    var code: SecCode?
    guard SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributeAudit as String: tokenData] as CFDictionary, [], &code) == errSecSuccess,
          let peer = code, SecCodeCheckValidity(peer, [], nil) == errSecSuccess else { throw PeerError.notOurHost }
    var peerStatic: SecStaticCode?
    guard SecCodeCopyStaticCode(peer, [], &peerStatic) == errSecSuccess, let ps = peerStatic,
          PeerCheck.cdhash(ps) == expectedCDHash else { throw PeerError.notOurHost }

    // 2. Launched by a signed browser.
    var bsd = proc_bsdinfo()
    let size = Int32(MemoryLayout<proc_bsdinfo>.size)
    guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &bsd, size) == size else { throw PeerError.parentNotBrowser }
    var parent: SecCode?
    guard SecCodeCopyGuestWithAttributes(nil, [kSecGuestAttributePid as String: NSNumber(value: bsd.pbi_ppid)] as CFDictionary, [], &parent) == errSecSuccess,
          let pc = parent, SecCodeCheckValidity(pc, [], browserRequirement) == errSecSuccess else { throw PeerError.parentNotBrowser }
  }
}
