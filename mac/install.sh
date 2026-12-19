#!/bin/bash
# Builds and installs Keyhitch Code Helper (macOS 14+, needs Xcode or the Command Line Tools).
#   ./install.sh            build + install + start
#   ./install.sh --remove   stop + uninstall
#   ./install.sh --hosts-only   only refresh the allowed extension IDs (keeps Accessibility)
#   SIGN_IDENTITY="Developer ID Application: ..." ./install.sh   sign with your own certificate
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE"

# Allowed extension IDs: scripts/extension-ids.txt (developer + Web Store builds), plus $EXT_ID.
IDS_FILE="$HERE/../scripts/extension-ids.txt"
ORIGINS=""
for id in ${EXT_ID:-} $(grep -Eo '^[a-p]{32}' "$IDS_FILE" 2>/dev/null || echo nafclhgdbmcmhnmhkdmmcilioojcbpjm); do
  [[ "$ORIGINS" == *"$id"* ]] && continue
  ORIGINS="${ORIGINS:+$ORIGINS, }\"chrome-extension://$id/\""
done
APP="$HOME/Applications/Keyhitch Helper.app"
LABEL="dev.keyhitch.codehelper"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
HOST_NAME="dev.keyhitch.code"
SIGN="${SIGN_IDENTITY:--}"
BROWSER_DIRS=(
  "$HOME/Library/Application Support/Google/Chrome"
  "$HOME/Library/Application Support/Google/Chrome Beta"
  "$HOME/Library/Application Support/Google/Chrome Canary"
  "$HOME/Library/Application Support/BraveSoftware/Brave-Browser"
  "$HOME/Library/Application Support/Microsoft Edge"
  "$HOME/Library/Application Support/Chromium"
  "$HOME/Library/Application Support/Arc/User Data"
  "$HOME/Library/Application Support/Vivaldi"
)

register_hosts() {
  for d in "${BROWSER_DIRS[@]}"; do
    [[ -d "$d" ]] || continue
    mkdir -p "$d/NativeMessagingHosts"
    cat > "$d/NativeMessagingHosts/$HOST_NAME.json" <<JSON
  {
    "name": "$HOST_NAME",
    "description": "Keyhitch Code Helper",
    "path": "$APP/Contents/MacOS/keyhitch-code-host",
    "type": "stdio",
    "allowed_origins": [$ORIGINS]
  }
JSON
    echo "Registered native host for: $d"
  done
}

# --hosts-only: just refresh which extension IDs may talk to the helper (no rebuild, so the
# Accessibility permission is kept). Use after adding the Web Store ID to extension-ids.txt.
if [[ "${1:-}" == "--hosts-only" ]]; then register_hosts; exit 0; fi

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true

# A helper installed before the rename to Keyhitch (Dec 2026) goes away on install and remove.
remove_passbridge() {
  launchctl bootout "gui/$(id -u)/dev.passbridge.codehelper" 2>/dev/null || true
  rm -f "$HOME/Library/LaunchAgents/dev.passbridge.codehelper.plist"
  rm -rf "$HOME/Applications/Passbridge Helper.app" "$HOME/Applications/PassbridgeCodeHelper.app" \
    "$HOME/Library/Application Support/Passbridge"
  for d in "${BROWSER_DIRS[@]}"; do
    rm -f "$d/NativeMessagingHosts/dev.passbridge.helper.json" "$d/NativeMessagingHosts/dev.passbridge.code.json"
  done
  tccutil reset Accessibility dev.passbridge.codehelper >/dev/null 2>&1 || true
}
remove_passbridge

if [[ "${1:-}" == "--remove" ]]; then
  rm -f "$PLIST"
  rm -rf "$APP"
  for d in "${BROWSER_DIRS[@]}"; do rm -f "$d/NativeMessagingHosts/$HOST_NAME.json"; done
  rm -f "$HOME/Library/Application Support/Keyhitch/agent.sock"
  tccutil reset Accessibility "$LABEL" >/dev/null 2>&1 || true
  echo "Removed Keyhitch Code Helper."; exit 0
fi

echo "Building…"
swift build -c release --product CodeAgent >/dev/null
swift build -c release --product CodeHost >/dev/null
BIN="$(swift build -c release --show-bin-path)"

echo "Installing $APP"
rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp Resources/Info.plist "$APP/Contents/Info.plist"
# Same icon as the downloadable app, so Spotlight and Launchpad show the Keyhitch mark.
ICONSET="$(mktemp -d)/AppIcon.iconset"; mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s "$HERE/../docs/brand/keyhitch-icon-512.png" --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) "$HERE/../docs/brand/keyhitch-icon-512.png" --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns" && rm -rf "$(dirname "$ICONSET")"
/usr/libexec/PlistBuddy -c "Add :CFBundleIconFile string AppIcon" "$APP/Contents/Info.plist" 2>/dev/null || true
cp "$BIN/CodeAgent" "$APP/Contents/MacOS/KeyhitchCodeHelper"
cp "$BIN/CodeHost" "$APP/Contents/MacOS/keyhitch-code-host"
codesign --force --options runtime -s "$SIGN" -i dev.keyhitch.code-host "$APP/Contents/MacOS/keyhitch-code-host"
codesign --force --options runtime -s "$SIGN" "$APP"

register_hosts

mkdir -p "$(dirname "$PLIST")"
cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$APP/Contents/MacOS/KeyhitchCodeHelper</string><string>--agent</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Background</string>
  <key>StandardErrorPath</key><string>/tmp/keyhitch-codehelper.log</string>
</dict></plist>
PL
# A rebuilt ad-hoc app has a new signature, so an old Accessibility entry silently stops
# applying. Clear it so macOS asks again for this build.
tccutil reset Accessibility "$LABEL" >/dev/null 2>&1 || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"

cat <<MSG

Installed. One more step:
  System Settings > Privacy & Security > Accessibility > turn on "Keyhitch Code Helper".
  (Opening that pane now. If it's not listed, click + and add ~/Applications/Keyhitch Helper.app.)
  Then restart the helper so it picks up the permission:
    launchctl kickstart -k gui/$(id -u)/dev.keyhitch.codehelper
Then in Keyhitch Settings, turn on "Fill the code automatically".
Log: /tmp/keyhitch-codehelper.log
MSG
open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility" || true
