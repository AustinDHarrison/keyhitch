#!/bin/bash
# Checks mac/Sources/CodeAgent/Signature.swift against real signed apps: which updates macOS
# sees as the same app, and which copies count as signed with a certificate.
# Runs on GitHub Actions only: it makes the Mac trust two throwaway certificates.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == "true" ]] || { echo "Only for GitHub Actions: it changes which certificates this Mac trusts." >&2; exit 1; }
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
T="$(mktemp -d)"
KEYCHAIN="$T/test.keychain-db"
security create-keychain -p test "$KEYCHAIN"
security unlock-keychain -p test "$KEYCHAIN"

for name in one two; do
  /usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Keyhitch test $name" \
    -keyout "$T/$name.key" -out "$T/$name.crt" -config <(printf '%s\n' '[req]' 'distinguished_name=dn' 'x509_extensions=ext' '[dn]' \
      '[ext]' 'basicConstraints=critical,CA:false' 'keyUsage=critical,digitalSignature' 'extendedKeyUsage=critical,codeSigning') 2>/dev/null
  /usr/bin/openssl pkcs12 -export -inkey "$T/$name.key" -in "$T/$name.crt" -passout pass:test -out "$T/$name.p12"
  security import "$T/$name.p12" -k "$KEYCHAIN" -P test -T /usr/bin/codesign
  sudo security add-trusted-cert -d -r trustRoot -p codeSign -k /Library/Keychains/System.keychain "$T/$name.crt"
done
security set-key-partition-list -S apple-tool:,apple: -s -k test "$KEYCHAIN" >/dev/null
security list-keychains -d user -s "$KEYCHAIN" login.keychain-db

# make_app <folder> <build number> <identity>
make_app() {
  local app="$T/$1.app"
  mkdir -p "$app/Contents/MacOS"
  cp "$ROOT/mac/Resources/Info.plist" "$app/Contents/Info.plist"
  echo "int main(void) { return $2; }" > "$T/main.c"
  clang -arch arm64 -arch x86_64 "$T/main.c" -o "$app/Contents/MacOS/KeyhitchCodeHelper"
  codesign --force --options runtime -s "$3" "$app"
}
make_app adhoc-1 1 -
make_app adhoc-2 2 -
make_app one-1 1 "Keyhitch test one"
make_app one-2 2 "Keyhitch test one"
make_app two-2 2 "Keyhitch test two"
cp -R "$T/one-2.app" "$T/changed.app"
echo changed >> "$T/changed.app/Contents/Info.plist"

cat > "$T/main.swift" <<'SWIFT'
import Foundation
let dir = URL(fileURLWithPath: CommandLine.arguments[1])
func app(_ name: String) -> URL { dir.appendingPathComponent("\(name).app") }
var failures = 0
func check(_ what: String, _ got: Bool, _ want: Bool) {
  print("\(got == want ? "ok  " : "FAIL") \(what): \(got)")
  if got != want { failures += 1 }
}
check("same signer, new build", Signature.sameApp(app("one-1"), app("one-2")), true)
check("same ad-hoc build", Signature.sameApp(app("adhoc-1"), app("adhoc-1")), true)
check("ad-hoc, new build", Signature.sameApp(app("adhoc-1"), app("adhoc-2")), false)
check("ad-hoc to signed", Signature.sameApp(app("adhoc-1"), app("one-2")), false)
check("signed to ad-hoc", Signature.sameApp(app("one-1"), app("adhoc-2")), false)
check("another signer", Signature.sameApp(app("one-1"), app("two-2")), false)
check("changed after signing", Signature.sameApp(app("one-1"), app("changed")), false)
check("nothing installed", Signature.sameApp(app("none"), app("one-2")), false)
check("signed has a certificate", Signature.hasCertificate(app("one-1")), true)
check("ad-hoc has no certificate", Signature.hasCertificate(app("adhoc-1")), false)
exit(failures == 0 ? 0 : 1)
SWIFT
swiftc "$ROOT/mac/Sources/CodeAgent/Signature.swift" "$T/main.swift" -o "$T/check"
"$T/check" "$T"
