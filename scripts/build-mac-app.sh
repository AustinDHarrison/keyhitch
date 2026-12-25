#!/bin/bash
# Builds the downloadable Mac app (universal):
#   dist/Keyhitch-Helper.dmg  what people download: drag the app to Applications, then open it
#   dist/Keyhitch-Helper.zip  what the helper's own updater downloads (mac/Sources/CodeAgent/Updater.swift)
# Opening it runs the first-run setup (mac/Sources/CodeAgent/Setup.swift). Used by .github/workflows/mac-app.yml.
#
# Signing, from the environment (see "Signing the Mac app" in RELEASING.md):
#   SIGN_IDENTITY   "Developer ID Application: Name (TEAMID)". Unset: ad-hoc signed, not notarized.
#   NOTARY_KEY      path to the App Store Connect API key (.p8), with NOTARY_KEY_ID and
#                   NOTARY_ISSUER. Set: Apple notarizes the app and the disk image.
#   NOTARY_TIMEOUT  how long to wait for Apple per upload (default 45m).
set -euo pipefail
SIGN_IDENTITY="${SIGN_IDENTITY:--}"
NOTARY_KEY="${NOTARY_KEY:-}"
if [[ -n "$NOTARY_KEY" ]]; then
  [[ "$SIGN_IDENTITY" != "-" ]] || { echo "NOTARY_KEY needs SIGN_IDENTITY: Apple doesn't notarize ad-hoc builds." >&2; exit 1; }
  : "${NOTARY_KEY_ID:?}" "${NOTARY_ISSUER:?}"
fi
# Apple only notarizes signatures with a secure timestamp, and ad-hoc signatures can't have one.
SIGN=(--force -s "$SIGN_IDENTITY")
[[ "$SIGN_IDENTITY" == "-" ]] || SIGN+=(--timestamp)

# Sends one file to Apple and waits for the verdict. Prints Apple's log when it isn't accepted.
notarize() {
  local auth=(--key "$NOTARY_KEY" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER")
  local result id status
  echo "Notarizing $(basename "$1")…"
  result="$(xcrun notarytool submit "$1" "${auth[@]}" --wait --timeout "${NOTARY_TIMEOUT:-45m}" --output-format json)" || true
  echo "$result"
  id="$(sed -n 's/.*"id" *: *"\([^"]*\)".*/\1/p' <<<"$result" | head -n 1)"
  [[ -n "$id" ]] || { echo "Apple didn't take the upload. Check the API key, its key ID and the issuer ID, and that no agreement is waiting in your Apple Developer account." >&2; return 1; }
  status="$(xcrun notarytool info "$id" "${auth[@]}" --output-format json | sed -n 's/.*"status" *: *"\([^"]*\)".*/\1/p' | head -n 1)"
  case "$status" in
    Accepted) ;;
    "In Progress")
      echo "Apple is still checking submission $id. A new account's first uploads can take hours or days. Run this again later." >&2
      return 1 ;;
    *)
      echo "Apple's answer for submission $id: ${status:-unknown}" >&2
      xcrun notarytool log "$id" "${auth[@]}" >&2 || true
      return 1 ;;
  esac
}

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$ROOT/manifest.json" | head -n 1)"
OUT="$ROOT/dist"
APP="$OUT/Keyhitch Helper.app"
cd "$ROOT/mac"

ARCHS=(--arch arm64 --arch x86_64)
swift build -c release "${ARCHS[@]}" --product CodeAgent
swift build -c release "${ARCHS[@]}" --product CodeHost
BIN="$(swift build -c release "${ARCHS[@]}" --show-bin-path)"

rm -rf "$APP" "$OUT/Keyhitch-Helper.zip" "$OUT/Keyhitch-Helper.dmg"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp Resources/Info.plist "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString $VERSION" "$APP/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Add :CFBundleIconFile string AppIcon" "$APP/Contents/Info.plist"
cp "$BIN/CodeAgent" "$APP/Contents/MacOS/KeyhitchCodeHelper"
cp "$BIN/CodeHost" "$APP/Contents/MacOS/keyhitch-code-host"

# Icon from the 512 px brand icon (docs/brand), so large sizes stay sharp.
ICONSET="$OUT/AppIcon.iconset"
rm -rf "$ICONSET"; mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s "$ROOT/docs/brand/keyhitch-icon-512.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) "$ROOT/docs/brand/keyhitch-icon-512.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
rm -rf "$ICONSET"

codesign "${SIGN[@]}" --options runtime -i dev.keyhitch.code-host "$APP/Contents/MacOS/keyhitch-code-host"
codesign "${SIGN[@]}" --options runtime "$APP"
codesign --verify --deep --strict "$APP"

# Staple Apple's ticket to the app itself, so both downloads open without a warning, even offline.
if [[ -n "$NOTARY_KEY" ]]; then
  ditto -c -k --keepParent "$APP" "$OUT/notarize.zip"
  notarize "$OUT/notarize.zip"
  rm -f "$OUT/notarize.zip"
  xcrun stapler staple "$APP"
  spctl --assess --type execute --verbose=2 "$APP"
fi

(cd "$OUT" && ditto -c -k --keepParent "Keyhitch Helper.app" Keyhitch-Helper.zip)
shasum -a 256 "$OUT/Keyhitch-Helper.zip" | tee "$OUT/Keyhitch-Helper.zip.sha256"

# Disk image: the app beside a link to /Applications, in a window styled like the setup window (mac/dmg).
VENV="$OUT/dmg-venv"
rm -rf "$VENV"
python3 -m venv "$VENV"
"$VENV/bin/pip" install --quiet --disable-pip-version-check --only-binary :all: --require-hashes -r "$ROOT/mac/dmg/requirements.txt"
"$VENV/bin/dmgbuild" -s "$ROOT/mac/dmg/settings.py" -D root="$ROOT" -D app="$APP" "Keyhitch Helper" "$OUT/Keyhitch-Helper.dmg"
rm -rf "$VENV"
codesign "${SIGN[@]}" "$OUT/Keyhitch-Helper.dmg"
if [[ -n "$NOTARY_KEY" ]]; then
  notarize "$OUT/Keyhitch-Helper.dmg"
  xcrun stapler staple "$OUT/Keyhitch-Helper.dmg"
  spctl --assess --type open --context context:primary-signature --verbose=2 "$OUT/Keyhitch-Helper.dmg"
fi
shasum -a 256 "$OUT/Keyhitch-Helper.dmg" | tee "$OUT/Keyhitch-Helper.dmg.sha256"
