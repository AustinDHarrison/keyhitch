// Who signed a copy of the app, and whether another copy counts as the same app to macOS.
//
// macOS ties the Accessibility grant to an app's designated requirement. For a build signed with
// a Developer ID certificate that is "this bundle ID, from this Apple team", so it holds across
// updates. For an ad-hoc build it is the hash of that one build, so every other build is a new app.

import Foundation
import Security

enum Signature {
  /// True when the app at `new` is validly signed and meets the designated requirement of the app
  /// at `old`: macOS then sees them as the same app, and an Accessibility grant carries over.
  static func sameApp(_ old: URL, _ new: URL) -> Bool {
    guard let oldCode = staticCode(old), let newCode = staticCode(new) else { return false }
    var requirement: SecRequirement?
    guard SecCodeCopyDesignatedRequirement(oldCode, [], &requirement) == errSecSuccess, let requirement else { return false }
    let flags = SecCSFlags(rawValue: kSecCSCheckAllArchitectures | kSecCSCheckNestedCode | kSecCSStrictValidate)
    return SecStaticCodeCheckValidity(newCode, flags, requirement) == errSecSuccess
  }

  /// True when the app is signed with a certificate, false when it is ad-hoc signed or unsigned.
  static func hasCertificate(_ app: URL) -> Bool {
    guard let code = staticCode(app) else { return false }
    var info: CFDictionary?
    guard SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess,
          let certificates = (info as? [String: Any])?[kSecCodeInfoCertificates as String] as? [Any] else { return false }
    return !certificates.isEmpty
  }

  private static func staticCode(_ url: URL) -> SecStaticCode? {
    var code: SecStaticCode?
    return SecStaticCodeCreateWithPath(url as CFURL, [], &code) == errSecSuccess ? code : nil
  }
}
