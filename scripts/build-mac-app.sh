#!/bin/bash
# Builds the downloadable Mac app (universal, ad-hoc signed, not notarized):
#   dist/Keyhitch-Helper.dmg  what people download: drag the app to Applications, then open it
#   dist/Keyhitch-Helper.zip  what the helper's own updater downloads (mac/Sources/CodeAgent/Updater.swift)
# Opening it runs the first-run setup (mac/Sources/CodeAgent/Setup.swift). Used by .github/workflows/mac-app.yml.
set -euo pipefail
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

codesign --force --options runtime -s - -i dev.keyhitch.code-host "$APP/Contents/MacOS/keyhitch-code-host"
codesign --force --options runtime -s - "$APP"
codesign --verify --deep --strict "$APP"

(cd "$OUT" && ditto -c -k --keepParent "Keyhitch Helper.app" Keyhitch-Helper.zip)
shasum -a 256 "$OUT/Keyhitch-Helper.zip" | tee "$OUT/Keyhitch-Helper.zip.sha256"

# Disk image: the app beside a link to /Applications, so it can be dragged across.
STAGE="$OUT/dmg"
rm -rf "$STAGE"; mkdir -p "$STAGE"
ditto "$APP" "$STAGE/Keyhitch Helper.app"
ln -s /Applications "$STAGE/Applications"
hdiutil create -volname "Keyhitch Helper" -srcfolder "$STAGE" -fs HFS+ -format UDZO -ov "$OUT/Keyhitch-Helper.dmg" >/dev/null
rm -rf "$STAGE"
codesign --force -s - "$OUT/Keyhitch-Helper.dmg"
shasum -a 256 "$OUT/Keyhitch-Helper.dmg" | tee "$OUT/Keyhitch-Helper.dmg.sha256"
