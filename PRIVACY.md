# Keyhitch privacy policy

The full, current policy is at **https://keyhitch.com/privacy**. It covers the extension, the
Keyhitch Helper Mac app, the website and donations. This file is a summary for the extension.

Keyhitch is a Chrome extension that lets you use the passwords, verification codes and
passkeys saved in your iCloud Keychain. It is unofficial and not affiliated with Apple.

**What it handles.** Usernames, passwords and verification codes from your iCloud Keychain,
the email addresses you enter in its settings, and the address of the page you are on.

**Where that data goes.**
- Passwords and codes come from Apple's password helper on your own computer (through Chrome
  native messaging) and are only put into the page you chose to fill, or onto your clipboard
  when you press Copy. They are not stored by Keyhitch.
- New or changed passwords you choose to save are sent only to Apple's helper on your computer,
  which saves them to iCloud Keychain.
- Settings and the email addresses you enter are kept in Chrome's extension storage (synced by
  Chrome if you use Chrome sync).
- Password health keeps, for each login it has checked: the site, the username, whether the
  password looked weak, how many breaches it appeared in, and a 32-bit fingerprint used to spot
  reuse. It never keeps the password.
- The breach check sends the first 5 characters of the password's SHA-1 hash to
  Have I Been Pwned (api.pwnedpasswords.com, a third-party service served through Cloudflare),
  with response padding on. The password and the full hash never leave your computer. That service
  sees your IP address and the time of the request, as any website does. You can turn this off in
  Settings. Health results are a guide only; an unflagged password may still be weak or leaked.

- Phishing warnings compare the address of a sign-in page with a list built into the extension and
  the sites you use with Keyhitch, and compare a password you paste on an unfamiliar site with the
  fingerprints above. These checks run on your computer and send nothing. The pasted text is never stored.
  A sign-in form that would send your password to another site is held in the same way.
  Keyhitch keeps only the names of sites you said are fine or chose to go on with. Turn the
  warnings off in Settings › Security.
- Breach alerts download Have I Been Pwned's whole public list of breaches (haveibeenpwned.com)
  every few days and compare it with your sites on your computer. The request names none of your
  sites; the service sees your IP address. Turn them off in Settings › Password checks.
- In Incognito windows, Keyhitch doesn't remember email addresses, last-used logins, password
  checks, "Sign in with" buttons, generated passwords or allowed sites. Passwords you save, logins
  you pin and sites where you turn the list off are still kept. Hide My Email isn't offered there.
- The list of known phishing sites is downloaded whole from Keyhitch's GitHub releases about once a
  day and checked on your computer when a page has a sign-in form. The request is the same for
  everyone and says nothing about the sites you visit; GitHub sees your IP address. Turn it off in
  Settings › Security, which deletes the list.
- Update checks: about twice a day (and when you press Check now) Keyhitch asks GitHub
  (api.github.com) for the version number of the newest release. Nothing about you is sent;
  GitHub sees your IP address, as any website does. Turn it off in Settings › Updates. When you
  press Update, Keyhitch Helper downloads its new version from the same GitHub release.

- Remembered in this browser only, never synced: the "Sign in with" button you last pressed on each
  site (can be turned off, which deletes it), sites where you turned the list off, sites where you've
  used a saved code or passkey, and addresses made with Hide My Email.
- The last five generated passwords are held in memory until Chrome quits, and dropped once saved.
- Setting up a code from a QR code takes one picture of the tab when you ask, reads it on your
  computer and discards it.
- A page report holds the site's name and how its fields are built, never what's typed in them. You
  see all of it first, and it goes only where you send it. GitHub issues are public.
- Hide My Email (optional, off by default) sends requests to icloud.com using the sign-in already in
  your browser. Keyhitch doesn't read or keep that sign-in. It sends the site's name as the
  address's label.

**What it doesn't do.** No analytics, no tracking, no ads, no servers of its own. Keyhitch does
not sell or share data, and does not use it for anything except filling and saving your logins.

**Removing data.** Removing the extension deletes everything it stored. Password health records
can be cleared at any time by turning the feature off and on again in Settings.

**Automatic code entry (optional).** If you install the Keyhitch Code Helper Mac app and turn on
"Fill the code automatically", it uses macOS Accessibility to read the 6-digit pairing code from
Apple's dialog or Notification Center (only while Keyhitch is waiting for a pairing it started,
for at most 60 seconds), enters it for you and presses the dialog's Done button. This removes the
step where you approve a pairing by reading the code yourself. The code is kept in memory only
long enough to pass it on and is never stored, logged or sent anywhere else.

**Edit in Passwords (optional, Mac).** When you press the edit button on a login in the popup, the
Code Helper opens Apple's Passwords app and, using the same Accessibility permission, types that
site's name into the app's search field. It types nothing else and reads nothing from the app.

## Disclaimer

Keyhitch is an independent, unofficial project, not made, endorsed or supported by Apple. Apple,
iCloud, iCloud Keychain and macOS are trademarks of Apple Inc. It uses an undocumented interface to
Apple's password helper that Apple can change at any time. It is provided "as is", without warranty
of any kind, and to the fullest extent the law allows its authors are not liable for any loss
arising from its use. You are responsible for the security of your computer and accounts. The full
text is shown in the extension at src/legal/legal.html.
