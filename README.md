<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png">
    <img src="docs/images/hero-light.png" alt="Keyhitch: your Mac's passwords, right in Chrome. The popup shows the login for example.com ready to fill." width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/AustinDHarrison/keyhitch/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/AustinDHarrison/keyhitch?label=release&color=4A5A00"></a>
  <img alt="Manifest V3" src="https://img.shields.io/badge/Chrome-Manifest%20V3-1f2328">
  <img alt="macOS 14+" src="https://img.shields.io/badge/macOS-14%2B-1f2328">
  <a href="LICENSE"><img alt="Apache-2.0" src="https://img.shields.io/badge/licence-Apache--2.0-1f2328"></a>
</p>

<p align="center">
  Keyhitch fills the logins and codes already in Apple Passwords, right in Chrome.<br>
  Nothing is copied. No account, no tracking. Not made by Apple.<br>
  <sub>Formerly called Passbridge.</sub>
</p>

<p align="center">
  <a href="https://keyhitch.com"><b>keyhitch.com</b></a> &nbsp;&middot;&nbsp;
  <a href="#install">Install</a> &nbsp;&middot;&nbsp;
  <a href="PRIVACY.md">Privacy</a> &nbsp;&middot;&nbsp;
  <a href="https://keyhitch.com/donate">Donate</a>
</p>

<br>

## Click a field, pick a login

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-dark.gif">
    <img src="docs/images/demo-light.gif" alt="A sign-in form: the email field is clicked, the Keyhitch list of logins appears under it, and the email and password fill in" width="640">
  </picture>
</p>

Your logins for the site drop down under the field. Pick one with the mouse, or with the arrow keys and Enter.
The list runs in its own extension frame, so the page can't read your usernames. Codes, new strong passwords
and passkeys appear in the same list.

## The popup

<picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/popup-dark.png">
    <img src="docs/images/popup-light.png" alt="The Keyhitch popup: the login for example.com at the top with Fill login, Copy password and Fill code, and Password checks showing a reused password with a Change password button" width="100%">
  </picture>

Press <kbd>⌘</kbd><kbd>⇧</kbd><kbd>L</kbd> on any page. The login you used last on the site is at the top, ready to fill.
<kbd>↵</kbd> fills it, <kbd>⌘</kbd><kbd>C</kbd> copies the password and <kbd>⌘</kbd><kbd>⇧</kbd><kbd>O</kbd> fills the code.
Leaked, reused and weak passwords get a quiet note in the status bar, and each one has a Change password button.

## Set up once

<picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/setup-dark.png">
    <img src="docs/images/setup-light.png" alt="Setup, step 1: the connection chain from Chrome to iCloud Keychain, and a sample sign-in with the login list" width="100%">
  </picture>

Setup is one page. It shows the chain from Chrome to your Mac, only the step you're on, and moves on by itself.
You type the 6-digit pairing code about once per Chrome session, and the optional Keyhitch Helper Mac app
can type it for you.

## Settings

<picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/settings-dark.png">
    <img src="docs/images/settings-light.png" alt="Settings: short labelled switches in two columns, with an index on the left and the connection status at the top" width="100%">
  </picture>

Short labels in two columns, with an index to jump around. New and changed passwords are offered for saving to
Apple Passwords, and Chrome's own "Save password?" prompt stays out of the way until you remove Keyhitch.

## Install

You need a Mac with macOS 14 (Sonoma) or later and iCloud Keychain turned on. Keyhitch works in
Chrome, Edge, Brave, Arc, Dia and Vivaldi.

1. **Add the extension.** Download this repository (or `git clone https://github.com/AustinDHarrison/keyhitch`),
   open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the folder.
2. **Follow the setup guide.** It opens by itself. On a Mac it gives you the
   [Keyhitch Helper](https://github.com/AustinDHarrison/keyhitch/releases/latest/download/Keyhitch-Helper.dmg)
   app, which connects Chrome to Apple's password helper and installs the optional Code Helper.
3. **Pair once.** Type the code your Mac shows. You won't be asked again until the browser quits.

The by-hand steps, if you'd rather use Terminal, are under [Manual install](#manual-install).

## How often you'll see the code, honestly

The code is an SRP pairing secret. Apple's helper generates a new one for every handshake.
The resulting session key lives only inside the helper process, and Chrome starts one helper
process per extension connection.

| Event | Official extension | Keyhitch |
|---|---|---|
| Open a new tab or window, or reopen the popup | sometimes asks again | no code |
| Background worker goes idle | session cleared, asks again | worker stays alive while the port is open (Chrome 105+), so no code |
| Worker reloads while the helper is alive | asks again | resumes with the in-memory key, so no code |
| Quit or restart the browser | asks | **asks** (new helper process) |
| Reboot or log out, helper crash or OS update | asks | **asks** |
| Mac sleeps or screen locks | often asks | unknown; depends on whether the helper ends the session. Lock-on-screen-lock is an optional setting |

What we never do: save, guess or skip the code, or write the session key to disk. The key is
kept in `chrome.storage.session`, which lives in memory only, is cleared when the browser
quits and can't be read by content scripts. You can turn on auto-lock in Settings.

## Manual install

Keyhitch opens a setup guide when it's first installed (also under Settings → Setup guide).
It gives you a one-line Terminal command, checks the connection live, pairs, and covers the
optional Code Helper. The steps below are the same thing by hand.

To see the first run again without losing your setup, run `./scripts/first-run-sandbox.sh`. It opens
a throwaway Chrome profile and puts your real setup back when that window quits (or with `--restore`).

You need a Mac with macOS 14 (Sonoma) or later and iCloud Keychain turned on. Keyhitch works in
Chrome, Edge, Brave, Arc, Dia and Vivaldi (the last three are new and need the newest Keyhitch Helper for
automatic code entry).

### 1. Get the code

```bash
git clone https://github.com/AustinDHarrison/keyhitch
cd keyhitch
```

### 2. Load the extension

Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the
`keyhitch` folder. The manifest pins the extension ID to `nafclhgdbmcmhnmhkdmmcilioojcbpjm`;
check that the card shows that ID.

### 3. Connect it to Apple's password helper

This registers Apple's helper for Keyhitch's extension ID. It doesn't change Apple's own setup.

```bash
./scripts/install-macos.sh
```

Then reload the extension (↻ on its card).

### 4. Pair once

Click the Keyhitch icon (or press ⌘⇧L). Your Mac shows a 6-digit code; type
or paste it in. You won't be asked again until the browser quits or the helper restarts.

### 5. Optional: skip typing the code (macOS)

Keyhitch Code Helper is a small Mac app that reads the code from the notification and hands
it only to Keyhitch. It needs Xcode or the Command Line Tools (`xcode-select --install`).

```bash
./mac/install.sh
```

1. In **System Settings > Privacy & Security > Accessibility**, turn on **Keyhitch Code
   Helper**. The installer opens that pane for you.
2. In Keyhitch's **Settings** (gear icon in the popup), turn on **Fill the code
   automatically**. The status line under it should say "ready".

Next time you pair, the code fills itself in. See [mac/README.md](mac/README.md) for how it's
locked down, what it doesn't protect against, and troubleshooting.

### Uninstall

The easiest way is **Settings > Uninstall** in Keyhitch: it puts Chrome's own password settings
back, removes the Mac helpers and then the extension. By hand:

- Mac code helper: `./mac/install.sh --remove`
- Helper registration: `./scripts/install-macos.sh --remove`
- Extension: Remove on `chrome://extensions`

The installers register a host named `dev.keyhitch.helper` that points at Apple's helper
binary. As a fallback, the extension also tries `com.apple.passwordmanager`.

> **Untested assumption:** Apple's helper may check which extension is calling it. The
> Firefox project works with a non-Apple ID, which suggests it doesn't check, but this hasn't
> been confirmed on Chrome. If pairing fails right away with the installer in place, that
> check is the likely cause.

## Using it

- **Popup:** opens with the search box focused and the current site's logins listed.
  ↑/↓ to move, ↵ to fill, ⌘C to copy the password, ⌘⇧C to copy the username, ⌘⇧O to copy the code, ⌘G for a new password. Type another
  domain (for example `github.com`) to look up its logins. The helper only supports lookups
  by site, not a full-text search of every password.
- **Inline:** focus an empty username, password or code field and pick an entry with the
  mouse, or with ↓/↑ and ↵ without leaving the field. The chooser runs
  in an isolated extension frame, so the page can't read your usernames or the code you type.
- **Verification codes (2FA):** codes you've saved in Apple Passwords show under
  "Verification codes" with a live countdown. Click to fill, or press ⌘⇧O to copy. On 2FA
  pages, focusing the code field (including split six-box inputs) opens the inline chooser.
  Logins that have a saved code get a 2FA badge. Uses helper commands 16 and 17, as in
  [bendews/apw](https://github.com/bendews/apw).
- **Saving passwords:** when you sign in, sign up or change a password, Keyhitch offers to
  save it to iCloud Keychain (or update the saved one). Multi-step logins, where you enter
  the email on one page and the password on the next, are handled. "Never for this site" and
  "Save without asking" are in Settings. The password stays in the extension's memory for at
  most 2 minutes, and the prompt never sees it. Uses helper command 6, as in bendews/apw.
- **Chrome's own prompts off:** by default Keyhitch turns off Chrome's "Save password?"
  prompt, so you only get one offer. Chrome gets the setting back if you turn that option off
  or remove Keyhitch. Chrome can still fill passwords you'd already saved to Google; turn
  that off under `chrome://password-manager/settings` if you like.
- **Password generator:** on sign-up and change-password forms the chooser offers a strong
  password in Apple's style (`abcdef-ghiJk2-mnopqr`) and fills the confirm box too. The popup
  has one as well (wand icon or ⌘G). You're offered a save to iCloud Keychain when you submit.
- **Passkeys:** on sites with passkeys, "Sign in with a passkey" sits at the top of the list.
  It replays the site's own passkey request so Chrome shows its iCloud Keychain / Touch ID
  sheet. Keyhitch never handles the passkey itself. New passkeys are still saved by Chrome's
  own flow (turn on "Use passkeys across your Apple devices" at `chrome://password-manager/settings`).
- **Your email on sign-up forms:** add your addresses under Settings → Your email addresses
  (it can also learn the emails you use as usernames). Sign-up email fields, and email login
  fields with no saved login, then list them, so you don't need Chrome's email menu.
- **Password checks:** the note in the popup's status bar (for example "1 reused password") opens a
  list of leaked, reused and weak passwords, each with a Change password button that opens the site.
  A password is checked when Keyhitch fills, copies or saves it, or when you press "Check passwords for" the site. No passwords are stored; the
  breach check sends only a 5-character hash prefix to Have I Been Pwned.
- **Editing a login:** the pencil on a login in the popup opens Apple's Passwords app. With the
  Keyhitch Helper installed and Accessibility allowed, it also types the site into the app's search.
- **Clipboard clearing:** a copied password or code is cleared after 1 minute (30 s–2 min or
  never in Settings), but only if it's still what's on the clipboard.
- **Autofill safety:** fills only on https (or localhost), only into frames whose hostname
  matches the site, and fetches the password only at the moment you fill or copy.

- **Quiet mode and per-site off:** Settings can show a small icon in the field instead of opening the
  list. The ⋯ button in the popup turns the list off for one site.
- **Fill with one shortcut:** ⌃⇧L fills the login the popup would put first. Press it again for the next one.
- **Right-click menu:** fill a login, only the password, a code or a new password into any field, even
  one Keyhitch doesn't recognise.
- **Codes from a QR code:** right-click a site's QR code to open it in Apple Passwords. It's read on
  your Mac with [jsQR](https://github.com/cozmo/jsQR).
- **Password rules:** generated passwords follow the site's own rules or
  [Apple's public list](https://github.com/apple/password-manager-resources). Words are an option too.
- **Safer sign-in tips:** Password checks points out sites you use that offer passkeys or codes, from the
  [2FA Directory](https://2fa.directory) and [Passkeys Directory](https://passkeys.2fa.directory) lists
  that ship with Keyhitch.
- **"Sign in with" memory:** reminds you which button you used last on a site.
- **Browser sign-in pop-ups:** on https sites that use Chrome's plain name and password box, pick a saved login.
- **Hide My Email (optional):** makes a private address on sign-up forms, using your icloud.com sign-in.
  Needs iCloud+. It uses the same requests as icloud.com's own page, which Apple can change at any time.
- **Reporting a page:** the ⋯ button builds a report of how a form is made, for you to check and send.

## Releases and auto-update

Tagged releases are published to an unlisted Chrome Web Store listing by GitHub Actions, so
Chrome keeps Keyhitch up to date. See [RELEASING.md](RELEASING.md) for the one-time setup and
[PRIVACY.md](PRIVACY.md) for the privacy policy.

## Layout

```
manifest.json
src/background.js        service worker: one helper session, message API, auto-lock
src/lib/helper.js        the single long-lived native messaging port
src/lib/session.js       pairing, resume, encrypted queries
src/lib/srp.js, bytes.js SRP-6a (RFC 5054 3072-bit) + AES-GCM, Web Crypto only
src/popup/               search popup
src/inline/              inline chooser frame
src/content/autofill.js  field detection and filling
src/options/             settings
scripts/                 helper registration for macOS
mac/                     Keyhitch Code Helper (Swift): optional automatic code entry
docs/images/             README pictures
test/                    offline tests against a mock helper (node test/session.test.mjs)
test/e2e/                browser tests: the real extension in Chromium with a fake helper (node test/e2e/run.mjs, node test/e2e/features.mjs)
```

## Left to Apple and Chrome

Editing or deleting saved logins happens in Apple's Passwords app (the pencil in the popup opens it). Creating passkeys is left to
Chrome and Apple, which already handle it well.

## Licence

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). The pairing and crypto code is a
port of [au2001/icloud-passwords-firefox](https://github.com/au2001/icloud-passwords-firefox)
(Apache-2.0). Keyhitch is not affiliated with Apple; see [PRIVACY.md](PRIVACY.md) for the privacy
policy and disclaimer.
