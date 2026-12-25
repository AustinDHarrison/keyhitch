# Keyhitch Code Helper (macOS, optional)

A small background app that reads the 6-digit pairing code from the macOS notification and
hands it **only to Keyhitch**, so you don't have to type it.

## How it stays locked down

```
Keyhitch (extension)
   │ chrome.runtime.sendNativeMessage("dev.keyhitch.code")
   ▼  Chrome only launches the host for Keyhitch's extension ID
keyhitch-code-host (no permissions)
   │ Unix socket in ~/Library/Application Support/Keyhitch (0700)
   ▼  agent checks the peer's audit token
Keyhitch Code Helper agent (holds the Accessibility permission)
```

- **Only Keyhitch can get a code.** The agent answers a connection only if the peer is
  exactly its bundled `keyhitch-code-host` binary (code-signing hash match, checked via the
  kernel audit token so a PID can't be swapped), and that host was launched by a browser signed
  by Google, Microsoft or Brave. Chrome only launches the host for Keyhitch's extension ID.
  Another program running as you can't connect directly, and can't run the host itself either,
  because then the host's parent isn't a browser.
- **It only looks when asked.** The agent reads on-screen text only while Keyhitch is waiting
  for a pairing it just started (at most 60 seconds). It reads only windows of background
  system processes (where Apple's "Enable Password AutoFill" dialog lives) and Notification
  Center, never regular apps like your browser or Messages. It ignores codes that were already
  on screen, needs the window to mention a verification code or Password AutoFill, and gives
  up if two different new codes appear. After filling, it clicks the dialog's Done button.
- **Pairing still starts with you.** Keyhitch only asks for a code when you open the popup or
  click "Unlock to fill". It never pairs silently in the background.
- **Nothing is stored or logged.** Codes stay in memory only long enough to reply.

### What it doesn't protect against

- Accessibility access is a broad permission. This app could read other on-screen text, so
  only install a build you compiled from this source.
- Malware that can inject code into your browser can already read everything the browser
  sees, so this doesn't add protection there.
- Compared with typing the code, you give up "a human looked at this pairing". The checks
  above limit who can pair; they don't add a human back in.

## Install

Needs macOS 14+ and Xcode or the Command Line Tools (`xcode-select --install`).

```bash
cd mac
./install.sh
```

Then:
1. In System Settings > Privacy & Security > Accessibility, turn on **Keyhitch Code Helper**.
2. In Keyhitch's Settings, turn on **Fill the code automatically**. The status line there
   shows whether the helper is reachable.

Uninstall with `./install.sh --remove`. This build is ad-hoc signed by default, so macOS asks for
the Accessibility toggle again after each rebuild. Use `SIGN_IDENTITY=...` to sign with your
own certificate. How the downloadable app is signed and notarized is in
[RELEASING.md](../RELEASING.md).

## If it doesn't pick up the code

Tested on macOS with Apple's "Enable Password AutoFill" dialog. If a future macOS changes that
dialog, run:

```bash
~/Applications/Keyhitch\ Helper.app/Contents/MacOS/KeyhitchCodeHelper --dump
```

and trigger a code from Keyhitch within 30 seconds. It prints the text of background-process
windows, marking the one where it found a code. **This will include the code**, so remove the digits before sharing the output. Logs
are in `/tmp/keyhitch-codehelper.log`.
