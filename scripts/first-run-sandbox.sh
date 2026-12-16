#!/bin/bash
# See Passbridge's first run (welcome page, setup guide) from scratch, in a throwaway Chrome
# profile, without losing your real setup.
#
#   ./scripts/first-run-sandbox.sh                 start (waits until that Chrome window quits)
#   ./scripts/first-run-sandbox.sh --code-helper   also hide the Code Helper registration
#   ./scripts/first-run-sandbox.sh --restore       put your real setup back (if a run was cut short)
#
# How it works: Chrome reads native host registrations from <profile folder>/NativeMessagingHosts.
# The throwaway profile's folder is linked to your real Chrome one, and your real Passbridge
# registration is copied to a safe place and taken out while the test runs. Running the setup
# guide's Terminal command in the test therefore works for real. When the test Chrome quits (or
# you press Ctrl-C, or run --restore), your original files are put back exactly as they were.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SANDBOX="/tmp/passbridge-fresh"
REAL="$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts"
STASH="$HOME/Library/Application Support/Passbridge/first-run-backup"
HOSTS=(dev.passbridge.helper.json)
for a in "$@"; do [[ "$a" == "--code-helper" ]] && HOSTS+=(dev.passbridge.code.json); done

restore() {
  local any=0
  for f in "$STASH"/*.json; do
    [[ -e "$f" ]] || continue
    mkdir -p "$REAL"
    cp -p "$f" "$REAL/$(basename "$f")" && rm -f "$f"
    echo "Restored $(basename "$f")"; any=1
  done
  rmdir "$STASH" 2>/dev/null || true
  [[ $any == 1 ]] || echo "Nothing to restore."
}

if [[ "${1:-}" == "--restore" ]]; then restore; exit 0; fi

# A backup left over from a run that didn't finish: put it back before starting again.
if compgen -G "$STASH/*.json" >/dev/null; then
  echo "Found a backup from an earlier test run. Restoring it first."
  restore
fi

# 1. Back up and take out the real registrations (copy first, check, then remove).
mkdir -p "$STASH" "$REAL"
for h in "${HOSTS[@]}"; do
  [[ -f "$REAL/$h" ]] || continue
  cp -p "$REAL/$h" "$STASH/$h"
  cmp -s "$REAL/$h" "$STASH/$h" || { echo "Backup of $h failed; stopping without changes." >&2; rm -f "$STASH/$h"; exit 1; }
  rm -f "$REAL/$h"
  echo "Set aside $h (backup in $STASH)"
done
trap 'echo; restore' EXIT
trap 'exit 130' INT TERM

# 2. A brand-new profile whose registrations folder is your real one.
[[ "$SANDBOX" == /tmp/passbridge-fresh ]] && rm -rf "$SANDBOX"
mkdir -p "$SANDBOX"
ln -s "$REAL" "$SANDBOX/NativeMessagingHosts"

# 3. Launch it. Recent Chrome versions ignore --load-extension; if Passbridge isn't on the
#    extensions page that opens, turn on Developer mode and use Load unpacked (path is copied).
printf %s "$REPO" | pbcopy 2>/dev/null || true
echo
echo "Opening a fresh Chrome profile. Your real Chrome isn't touched."
echo "If Passbridge isn't listed: Developer mode → Load unpacked → paste: $REPO"
echo "Quit that Chrome window (⌘Q) when you're done; your setup is restored automatically."
open -W -na "Google Chrome" --args \
  --user-data-dir="$SANDBOX" --no-first-run --no-default-browser-check \
  --disable-features=DisableLoadExtensionCommandLineSwitch \
  --load-extension="$REPO" chrome://extensions
