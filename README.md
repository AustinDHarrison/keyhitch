<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/hero-dark.png">
    <img src="docs/images/hero-light.png" alt="Passbridge: your Mac's passwords, right in Chrome. The popup shows the login for example.com ready to fill." width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/AustinDHarrison/passbridge-chrome/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/AustinDHarrison/passbridge-chrome?label=release&color=4A5A00"></a>
  <img alt="Manifest V3" src="https://img.shields.io/badge/Chrome-Manifest%20V3-1f2328">
  <img alt="macOS 14+ and Windows" src="https://img.shields.io/badge/macOS%2014%2B%20%C2%B7%20Windows-1f2328">
  <a href="LICENSE"><img alt="Apache-2.0" src="https://img.shields.io/badge/licence-Apache--2.0-1f2328"></a>
</p>

<p align="center">
  <b>Passbridge</b> is an unofficial Chrome extension for the passwords in your iCloud Keychain.<br>
  It talks to the same password helper on your Mac that Apple's own extension uses, with a faster,<br>
  keyboard-first interface and far fewer 6-digit codes.
</p>

<p align="center">
  <a href="https://usepassbridge.com">Website</a> &nbsp;&middot;&nbsp;
  <a href="#install">Install</a> &nbsp;&middot;&nbsp;
  <a href="#features">Features</a> &nbsp;&middot;&nbsp;
  <a href="PRIVACY.md">Privacy</a> &nbsp;&middot;&nbsp;
  <a href="#licence">Licence</a>
</p>

<br>

<table>
  <tr>
    <td width="50%" valign="middle">
      <h3>Fills logins as you click</h3>
      <p>Click into a sign-in field and your saved logins drop down under it. Pick one with the mouse or with the arrow keys and Enter. The list runs in an isolated extension frame, so the page can't read your usernames.</p>
      <p>Verification codes, new strong passwords and passkeys appear in the same list.</p>
    </td>
    <td width="50%">
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/images/demo-dark.gif">
        <img src="docs/images/demo-light.gif" alt="A sign-in form: the email field is clicked, the Passbridge list of logins appears under it, and the email and password fill in" width="100%">
      </picture>
    </td>
  </tr>
</table>

## Features

- Press <kbd>⌘</kbd><kbd>⇧</kbd><kbd>L</kbd> and the popup opens with search ready. <kbd>↵</kbd> fills, <kbd>⌘</kbd><kbd>C</kbd> copies the password, <kbd>⌘</kbd><kbd>⇧</kbd><kbd>O</kbd> fills the code.
- Verification codes saved in Apple Passwords show inside the login they belong to, with a live countdown. They fill split six-box inputs too.
- New and changed passwords are offered for saving to Apple Passwords, and sign-up forms get a strong password in Apple's style.
- Leaked, reused and weak passwords get a quiet note. The leak check sends only the first 5 characters of a hashed password, never the password.
- You type the 6-digit pairing code about once per Chrome session, and the optional Code Helper Mac app can type it for you.
- Chrome's own "Save password?" offer and password list stay out of the way on login pages, and come back when you remove Passbridge.

<table>
  <tr>
    <td width="50%"><img src="docs/images/setup.png" alt="Setup, step 1: the connection chain at the top and a sample sign-in with the login list"><br><sub><b>Setup.</b> One page that shows only the current step and moves on by itself.</sub></td>
    <td width="50%"><img src="docs/images/health.png" alt="Password checks in the popup: a reused password with a Change password button"><br><sub><b>Password checks.</b> Each one has a Change password button that opens the site.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/settings.png" alt="Settings: two columns of short labelled switches with an index on the left"><br><sub><b>Settings.</b> Short labels, two columns, and an index to jump around.</sub></td>
    <td width="50%"><a href="https://usepassbridge.com/donate"><b>Donate</b></a><br><sub>Passbridge is free. If it saves you time, you can chip in.</sub></td>
  </tr>
</table>

## Install

You need macOS 14 (Sonoma) or later with iCloud Keychain turned on, or Windows with iCloud for
Windows and Passwords turned on. Chrome, Edge, Brave, Arc and Vivaldi all work.

1. **Add the extension.** Download this repository (or `git clone https://github.com/AustinDHarrison/passbridge-chrome`),
   open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the folder.
2. **Follow the setup guide.** It opens by itself. On a Mac it gives you the
   [Passbridge Helper](https://github.com/AustinDHarrison/passbridge-chrome/releases/latest/download/Passbridge-Helper.zip)
   app, which connects Chrome to Apple's password helper and installs the optional Code Helper.
3. **Pair once.** Type the code your Mac shows. You won't be asked again until the browser quits.

The by-hand steps, for Windows or if you'd rather use Terminal, are under [Manual install](#manual-install).

## How often you'll see the code, honestly

The code is an SRP pairing secret. Apple's helper generates a new one for every handshake.
The resulting session key lives only inside the helper process, and Chrome starts one helper
process per extension connection.

| Event | Official extension | Passbridge |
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

Passbridge opens a setup guide when it's first installed (also under Settings → Setup guide).
It gives you a one-line Terminal command, checks the connection live, pairs, and covers the
optional Code Helper. The steps below are the same thing by hand.

To see the first run again without losing your setup, run `./scripts/first-run-sandbox.sh`. It opens
a throwaway Chrome profile and puts your real setup back when that window quits (or with `--restore`).

You need macOS 14 (Sonoma) or later with iCloud Keychain turned on, or Windows with iCloud
for Windows and Passwords turned on. Chrome, Edge and Brave all work.

### 1. Get the code

```bash
git clone https://github.com/AustinDHarrison/passbridge-chrome
cd passbridge-chrome
```

### 2. Load the extension

Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and pick the
`passbridge-chrome` folder. The manifest pins the extension ID to `nafclhgdbmcmhnmhkdmmcilioojcbpjm`;
check that the card shows that ID.

### 3. Connect it to Apple's password helper

This registers Apple's helper for Passbridge's extension ID. It doesn't change Apple's own setup.

- macOS: `./scripts/install-macos.sh`
- Windows: `powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1`

Then reload the extension (↻ on its card).

### 4. Pair once

Click the Passbridge icon (or press ⌘⇧L / Ctrl+Shift+L). Your Mac shows a 6-digit code; type
or paste it in. You won't be asked again until the browser quits or the helper restarts.

### 5. Optional: skip typing the code (macOS)

Passbridge Code Helper is a small Mac app that reads the code from the notification and hands
it only to Passbridge. It needs Xcode or the Command Line Tools (`xcode-select --install`).

```bash
./mac/install.sh
```

1. In **System Settings > Privacy & Security > Accessibility**, turn on **Passbridge Code
   Helper**. The installer opens that pane for you.
2. In Passbridge's **Settings** (gear icon in the popup), turn on **Fill the code
   automatically**. The status line under it should say "ready".

Next time you pair, the code fills itself in. See [mac/README.md](mac/README.md) for how it's
locked down, what it doesn't protect against, and troubleshooting.

### Uninstall

The easiest way is **Settings > Uninstall** in Passbridge: it puts Chrome's own password settings
back, removes the Mac helpers and then the extension. By hand:

- Mac code helper: `./mac/install.sh --remove`
- Helper registration: `./scripts/install-macos.sh --remove` (Windows: add `-Remove`)
- Extension: Remove on `chrome://extensions`

The installers register a host named `dev.passbridge.helper` that points at Apple's helper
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
- **Saving passwords:** when you sign in, sign up or change a password, Passbridge offers to
  save it to iCloud Keychain (or update the saved one). Multi-step logins, where you enter
  the email on one page and the password on the next, are handled. "Never for this site" and
  "Save without asking" are in Settings. The password stays in the extension's memory for at
  most 2 minutes, and the prompt never sees it. Uses helper command 6, as in bendews/apw.
- **Chrome's own prompts off:** by default Passbridge turns off Chrome's "Save password?"
  prompt, so you only get one offer. Chrome gets the setting back if you turn that option off
  or remove Passbridge. Chrome can still fill passwords you'd already saved to Google; turn
  that off under `chrome://password-manager/settings` if you like.
- **Password generator:** on sign-up and change-password forms the chooser offers a strong
  password in Apple's style (`abcdef-ghiJk2-mnopqr`) and fills the confirm box too. The popup
  has one as well (wand icon or ⌘G). You're offered a save to iCloud Keychain when you submit.
- **Passkeys:** on sites with passkeys, "Sign in with a passkey" sits at the top of the list.
  It replays the site's own passkey request so Chrome shows its iCloud Keychain / Touch ID
  sheet. Passbridge never handles the passkey itself. New passkeys are still saved by Chrome's
  own flow (turn on "Use passkeys across your Apple devices" at `chrome://password-manager/settings`).
- **Your email on sign-up forms:** add your addresses under Settings → Your email addresses
  (it can also learn the emails you use as usernames). Sign-up email fields, and email login
  fields with no saved login, then list them, so you don't need Chrome's email menu.
- **Password checks:** the note in the popup's status bar (for example "1 reused password") opens a
  list of leaked, reused and weak passwords, each with a Change password button that opens the site.
  A password is checked when Passbridge fills, copies or saves it, or when you press "Check passwords for" the site. No passwords are stored; the
  breach check sends only a 5-character hash prefix to Have I Been Pwned.
- **Editing a login:** the pencil on a login in the popup opens Apple's Passwords app. With the
  Passbridge Helper installed and Accessibility allowed, it also types the site into the app's search.
- **Clipboard clearing:** a copied password or code is cleared after 1 minute (30 s–2 min or
  never in Settings), but only if it's still what's on the clipboard.
- **Autofill safety:** fills only on https (or localhost), only into frames whose hostname
  matches the site, and fetches the password only at the moment you fill or copy.

## Releases and auto-update

Tagged releases are published to an unlisted Chrome Web Store listing by GitHub Actions, so
Chrome keeps Passbridge up to date. See [RELEASING.md](RELEASING.md) for the one-time setup and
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
scripts/                 helper registration for macOS and Windows
mac/                     Passbridge Code Helper (Swift): optional automatic code entry
docs/images/             README pictures
test/                    offline tests against a mock helper (node test/session.test.mjs)
```

## Left to Apple and Chrome

Editing or deleting saved logins happens in Apple's Passwords app (the pencil in the popup opens it). Creating passkeys is left to
Chrome and Apple, which already handle it well.

## Licence

Apache License 2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). The pairing and crypto code is a
port of [au2001/icloud-passwords-firefox](https://github.com/au2001/icloud-passwords-firefox)
(Apache-2.0). Passbridge is not affiliated with Apple; see [PRIVACY.md](PRIVACY.md) for the privacy
policy and disclaimer.
