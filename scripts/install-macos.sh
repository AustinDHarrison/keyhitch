#!/bin/bash
# Registers Apple's built-in password helper (macOS 14+) as a native messaging host for
# Keyhitch, under our own host name. Apple's own manifest is left untouched.
#   ./install-macos.sh            install
#   ./install-macos.sh --remove   uninstall
#   EXT_ID=... ./install-macos.sh also allow another extension ID
set -euo pipefail

HOST="dev.keyhitch.helper"
# Allowed extension IDs: scripts/extension-ids.txt (developer + Web Store builds), plus $EXT_ID.
IDS_FILE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/extension-ids.txt"
ORIGINS=""
for id in ${EXT_ID:-} $(grep -Eo '^[a-p]{32}' "$IDS_FILE" 2>/dev/null || echo nafclhgdbmcmhnmhkdmmcilioojcbpjm); do
  [[ "$ORIGINS" == *"$id"* ]] && continue
  ORIGINS="${ORIGINS:+$ORIGINS, }\"chrome-extension://$id/\""
done

BROWSER_DIRS=(
  "$HOME/Library/Application Support/Google/Chrome"
  "$HOME/Library/Application Support/Google/Chrome Beta"
  "$HOME/Library/Application Support/Google/Chrome Canary"
  "$HOME/Library/Application Support/Chromium"
  "$HOME/Library/Application Support/BraveSoftware/Brave-Browser"
  "$HOME/Library/Application Support/Microsoft Edge"
  "$HOME/Library/Application Support/Arc/User Data"
  "$HOME/Library/Application Support/Dia/User Data"
  "$HOME/Library/Application Support/Vivaldi"
)

if [[ "${1:-}" == "--remove" ]]; then
  for d in "${BROWSER_DIRS[@]}"; do rm -f "$d/NativeMessagingHosts/$HOST.json" "$d/NativeMessagingHosts/dev.passbridge.helper.json"; done
  echo "Removed $HOST."; exit 0
fi

# Find the helper. Prefer the path in Apple's own manifest, then known locations.
HELPER=""
for m in \
  "/Library/Google/Chrome/NativeMessagingHosts/com.apple.passwordmanager.json" \
  "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.apple.passwordmanager.json" \
  "/Library/Application Support/Chromium/NativeMessagingHosts/com.apple.passwordmanager.json"; do
  if [[ -f "$m" ]]; then
    p=$(/usr/bin/osascript -l JavaScript -e "JSON.parse($.NSString.stringWithContentsOfFileEncodingError('$m', 4, null).js).path" 2>/dev/null || true)
    if [[ -n "$p" && "$p" != /* ]]; then p="$(dirname "$m")/$p"; fi
    if [[ -x "$p" ]]; then HELPER="$p"; break; fi
  fi
done
for p in \
  "/System/Cryptexes/App/System/Library/CoreServices/PasswordManagerBrowserExtensionHelper.app/Contents/MacOS/PasswordManagerBrowserExtensionHelper" \
  "/System/Library/CoreServices/PasswordManagerBrowserExtensionHelper.app/Contents/MacOS/PasswordManagerBrowserExtensionHelper"; do
  [[ -z "$HELPER" && -x "$p" ]] && HELPER="$p"
done
if [[ -z "$HELPER" ]]; then
  echo "Couldn't find PasswordManagerBrowserExtensionHelper. It ships with macOS 14 (Sonoma) or later." >&2
  echo "Tip: install Apple's iCloud Passwords extension once so macOS writes its manifest, then re-run." >&2
  exit 1
fi
echo "Helper: $HELPER"

installed=0
for d in "${BROWSER_DIRS[@]}"; do
  [[ -d "$d" ]] || continue
  mkdir -p "$d/NativeMessagingHosts"
  cat > "$d/NativeMessagingHosts/$HOST.json" <<JSON
{
  "name": "$HOST",
  "description": "Apple password manager helper (registered for Keyhitch)",
  "path": "$HELPER",
  "type": "stdio",
  "allowed_origins": [$ORIGINS]
}
JSON
  echo "Registered for: $d"; installed=1
done
[[ $installed == 1 ]] || { echo "No Chromium-based browser profile folder found." >&2; exit 1; }
echo "Done. Reload the extension (chrome://extensions) and open its popup."
