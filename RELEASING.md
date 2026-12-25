# Releasing Keyhitch

Releases go out through an **unlisted** Chrome Web Store listing. Only people with the link can
find it, and Chrome keeps every install up to date by itself.

## Every release (after the one-time setup)

1. Bump `"version"` in `manifest.json` (for example 0.5.0 → 0.5.1) and commit.
2. Tag and push: `git tag v0.5.1 && git push origin v0.5.1`
3. GitHub Actions runs the tests, attaches the package to a GitHub release, uploads it to the
   Web Store and submits it. Google reviews it (usually within a day), then Chrome updates
   your copy within a few hours.

## How people get updates

Settings › Updates in the extension shows both parts and what to do:
- **Extension, Web Store copy:** Chrome updates it. Check now also asks Chrome to look; a
  downloaded update applies when Keyhitch restarts (it restarts by itself when it isn't paired,
  otherwise Settings shows Restart).
- **Extension, developer copy:** shows the new version with a link to the release.
- **Keyhitch Helper:** the Update button makes the Mac app download `Keyhitch-Helper.zip` and
  its `.sha256` from the latest GitHub release, check the hash, bundle ID, version and signature,
  swap itself into `~/Applications` and restart. Opening the app also offers Check for updates,
  and `KeyhitchCodeHelper --update` does it from Terminal.

The check reads `api.github.com/repos/AustinDHarrison/keyhitch/releases/latest`, so:
- the release must not be a draft or pre-release, and its tag must match the manifest version;
- the Mac app workflow attaches `Keyhitch-Helper.dmg` (the download) and `Keyhitch-Helper.zip` (for the Update button) a few minutes after the tag. Until then
  Settings says the Mac app is still being built.

An update from an ad-hoc signed copy (1.1.0 and earlier) needs Accessibility switched on again.
Between copies signed with the Developer ID certificate it stays on, and a signed copy refuses an
update that isn't signed by the same Apple team. So once a signed release is out, don't release an
ad-hoc one: signed copies won't install it.
Helpers from before 1.0.0 can't update themselves; Settings links their users to the download.

## One-time setup (needs your accounts)

### 1. Become a Chrome Web Store developer
- Open the [Developer Dashboard](https://chrome.google.com/webstore/devconsole), sign in with
  your Google account and pay the one-time $5 registration fee.

### 2. Make the first upload by hand
- Push the first tag (the workflow still makes a GitHub release without Web Store secrets).
  Download `keyhitch-<version>.zip` from the release.
- In the dashboard: **New item** → upload the zip.
- **Store listing:** use the description below, category *Productivity*, the 128 px icon
  (`icons/128.png`) and at least one 1280×800 screenshot (`store/` in the project files).
- **Privacy:** paste the permission reasons below. Under data usage, tick *Authentication
  information* and *Personally identifiable information* (email addresses), and confirm the
  three statements (no selling, no unrelated use, no creditworthiness). The privacy policy
  URL is `https://keyhitch.com/privacy`.
- **Distribution:** set Visibility to **Unlisted**.
- Submit for review.

### 3. Let your Mac's helpers accept the Web Store copy
The Web Store gives the extension its own ID (shown in the dashboard). Add it as a new line in
`scripts/extension-ids.txt`, then run:
```
./scripts/install-macos.sh
./mac/install.sh --hosts-only     # keeps the Code Helper's Accessibility permission
```

### 4. Switch over
Once it's approved, install it from the unlisted link and remove the developer-mode copy from
`chrome://extensions`. Settings don't carry across (they belong to the old ID), so set them again
and enter the code once to pair.

### 5. Let GitHub publish for you (service account)
1. In [Google Cloud Console](https://console.cloud.google.com/), create a project, search for
   **Chrome Web Store API** and enable it.
2. **IAM & Admin → Service accounts → Create**. It needs no roles. Open it → **Keys → Add key →
   JSON** and download the file.
3. In the Web Store Developer Dashboard → **Account**, add the service account's email.
4. In GitHub → the repo → **Settings → Secrets and variables → Actions**, add:
   - `CWS_SERVICE_ACCOUNT_JSON`: the whole JSON key file
   - `CWS_PUBLISHER_ID`: from the dashboard's Account page
   - `CWS_EXTENSION_ID`: the Web Store ID from step 3
   Then delete the downloaded key file.

(OAuth instead of a service account also works: set `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET` and
`CWS_REFRESH_TOKEN`.)

### 6. Signing the Mac app (Apple Developer account)
Without these secrets the Mac app workflow still builds, but the app is ad-hoc signed and macOS
warns when people open it. With all five it is signed with your Developer ID certificate and
notarized by Apple. If only some are set, the build stops and names the missing ones.

1. **Certificate.** On your Mac, in Xcode › Settings › Accounts, select your team and click
   **Manage Certificates**. Click **+** › **Developer ID Application** (only the Account Holder can).
   Control-click the new certificate › **Export Certificate**, and choose a strong password.
2. **Notarization key.** In [App Store Connect](https://appstoreconnect.apple.com/access/integrations/api)
   › Users and Access › Integrations › App Store Connect API › **Team Keys**, generate a key with the
   **Developer** role. Individual keys can't notarize. The .p8 file downloads only once.
3. In GitHub → the repo → **Settings → Secrets and variables → Actions**, add:
   - `MACOS_CERTIFICATE_P12`: the .p12 file as base64 (`base64 -i Certificates.p12 | pbcopy`)
   - `MACOS_CERTIFICATE_PASSWORD`: the password you gave the .p12
   - `NOTARY_KEY_P8`: the whole text of the .p8 file (`pbcopy < AuthKey_XXXXXXXXXX.p8`)
   - `NOTARY_KEY_ID`: the key's Key ID, 10 characters
   - `NOTARY_ISSUER_ID`: the Issuer ID shown above the list of team keys
4. Run the **Mac app** workflow by hand with `release_tag` empty to try it. Apple can hold a new
   account's first uploads for hours or days, so do this before you tag a release.

Keep a backup of the .p12 and its password (in Apple Passwords, for example), then delete both
downloaded files. When the first signed release is out, change the texts that say the app isn't
notarized: `src/setup/setup.html`, `src/legal/legal.html`, `site/public/download-mac.html` and
`site/public/privacy.html`.

## Listing text

**Summary (132 characters max):** Your iCloud Keychain passwords and verification codes in Chrome
on your Mac, with logins right under the field and a fast popup.

**Description:**
Keyhitch is an unofficial front end for Apple Passwords (iCloud Keychain) in Chrome. It talks to
Apple's own password helper on your Mac, so your passwords stay in iCloud Keychain and nothing is
copied into Chrome.

• Your logins listed right under the sign-in field. Click one, or use the arrow keys and Enter.
• A popup with the best login for the site at the top, search and keyboard shortcuts.
• Verification (2FA) codes saved in Apple Passwords, with a countdown, filled in one step.
• A strong password suggested when you sign up, and new or changed passwords saved to Apple Passwords.
• Password checks: weak, reused and leaked passwords (the leak check never sends your password).
• Asks for Apple's pairing code about once per browser launch. Keyhitch Helper can enter it for you.
• Passkey sign-in and your own email addresses on sign-up forms.

Needs a Mac with macOS 14 or later and iCloud Keychain turned on, plus the free Keyhitch Helper
app for the one-time connection (keyhitch.com/download/mac). No account, no servers, no
analytics.

Not made by Apple. iCloud and Apple Passwords are trademarks of Apple Inc.

**Listing fields:** homepage `https://keyhitch.com`, support `https://keyhitch.com/contact`,
privacy policy `https://keyhitch.com/privacy`. Screenshots: `store/store-1.png` to
`store-5.png` (1280×800, captured from the real extension with a fake helper), small promo tile
`store/promo-small-440x280.png`, marquee tile `store/promo-marquee-1400x560.png`.

## Permission reasons (Privacy tab)

- **Single purpose:** fill, save and manage the user's iCloud Keychain logins in Chrome.
- **nativeMessaging:** talks to Apple's password helper on the Mac, which holds the passwords, and to the optional Keyhitch Helper app, which enters the pairing code and installs its own updates.
- **Host permission (all https sites):** shows login suggestions and fills credentials on whichever site the user signs in to, which can be any site. Also reaches api.pwnedpasswords.com for the optional k-anonymity breach check and api.github.com to check for a newer release.
- **Content scripts:** find login, verification-code and sign-up fields and fill them. (No "scripting" permission: the store rejected it as unused.)
- **tabs, webNavigation:** check which site and frame a fill goes to, so credentials only go to the matching site.
- **storage:** settings, the user's email addresses, password-health results, which login was last used or pinned on each site, and the last update check (never passwords).
- **clipboardWrite, clipboardRead, offscreen:** copy a password or code, then clear it from the clipboard after a set time if it hasn't changed.
- **idle, alarms:** optional auto-lock after inactivity or when the screen locks; clipboard clearing timer; the twice-daily update check.
- **privacy:** turns off Chrome's own password-saving prompt (and, if chosen, address suggestions on login pages) so the two don't clash; Chrome restores them if Keyhitch is removed.
- **favicon:** site icons in the list, from Chrome's own cache.
- **Remote code:** none. All code ships in the package.
- **Data usage:** tick *Authentication information* and *Personally identifiable information* (email addresses), and the three statements (no selling, no unrelated use, no creditworthiness).

## Review risks
- The name uses "iCloud". If review objects, rename to just "Keyhitch" with "for iCloud
  Keychain" in the description.
