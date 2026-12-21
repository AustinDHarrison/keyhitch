# admin.keyhitch.com

A private dashboard for running Keyhitch. It's a small Node server like the site, with no build step.

| Page | What it does |
| --- | --- |
| Overview | Donations and visits per day (7, 30 or 90 days), top pages, referrers and countries, release downloads, GitHub stars and open issues, site health (each page's status and speed, whether donations and the contact form are on, TLS certificate expiry), server load, memory and disk, Mac helper installs, Chrome Web Store users and a likely-real user count, and Ko-fi totals |
| Inbox | Mail sent to your Keyhitch addresses (Inbox, Sent, Archive, Junk, Trash), search, filter by address, read as text or formatted, download attachments, reply or reply all from the right address, write a new email, archive, flag, junk or delete, and saved replies with `{name}` |
| Donations | Every Ko-fi payment (name, message, one-off or monthly, amount), received by webhook |
| Activity | Who's signed in (sign out other sessions), and a log of sign-ins, refused sign-ins, emails sent, Ko-fi payments and other changes |

## How it stays private

- **Sign-in.** You sign in with Google through Firebase Authentication. The server checks the Firebase ID token itself (Google's signing keys, audience, issuer, expiry, a sign-in from the last 5 minutes), then lets you in only if the email is verified and on `ADMIN_EMAILS` (and, if set, the uid is on `ADMIN_UIDS`). Anyone else is refused and logged. Creating a Firebase account gets nobody in.
- **Sessions.** After that check, the browser gets a random session cookie (`__Host-`, HttpOnly, Secure, SameSite=Strict) and forgets the Firebase token. Only a hash of the cookie is kept, in memory. Sessions end after 30 minutes idle or 12 hours, on sign-out, or when the server restarts.
- **Requests.** Every change must come from the admin page itself (right Origin plus a custom header), so other sites can't post to it. Sign-in attempts, API calls and outgoing email are rate limited.
- **Pages.** A strict Content Security Policy (no inline scripts, no third-party scripts except Google's sign-in on the sign-in page), no framing, HSTS, noindex. The Firebase SDK is bundled locally in `public/vendor/` (rebuild with `npm run build:firebase`).
- **Mail.** Only messages to (or, in Sent, from) an address on `MAIL_ADDRESSES` are listed or opened, so personal mail on the same iCloud account stays out of view. Message text is shown as text. Formatted email opens in a sandboxed frame with no scripts and no remote images unless you click to load them. Attachments always download, never open in the admin's origin. You can only send from your Keyhitch addresses.
- **Logs.** The activity log keeps who, what, when and the IP. It never stores message bodies or passwords.
- **Extra walls (optional).** `ADMIN_ALLOW_IPS`, or the `allow`/`deny` lines in the nginx file, restrict the admin to your own IPs.

## Set up Firebase (once)

1. Go to [console.firebase.google.com](https://console.firebase.google.com), **Create a project** (for example `keyhitch-admin`). Analytics isn't needed.
2. **Build > Authentication > Get started > Sign-in method > Google > Enable.** Pick your support email and save.
3. **Authentication > Settings > Authorized domains > Add domain:** `admin.keyhitch.com`. (`localhost` is already there for testing.)
4. **Project settings (gear) > General > Your apps > Web (`</>`)**, register an app called "Keyhitch admin" (no hosting). Copy `apiKey`, `authDomain` and `projectId` into `.env`.
5. Optional but tidy: in Google Cloud console > APIs & Services > Credentials, restrict that API key to the websites `https://admin.keyhitch.com/*` and `https://<project>.firebaseapp.com/*`.

The Firebase web config is public by design. What keeps people out is the server-side check against `ADMIN_EMAILS`.

## Set up Ko-fi

Ko-fi has no API for past payments, so it tells the admin about each new one.

1. On Ko-fi: **Settings > API > Webhooks** (ko-fi.com/manage/webhooks). Webhook URL: `https://admin.keyhitch.com/api/kofi/webhook`. Save.
2. Copy the **Verification Token** shown there into `KOFI_VERIFICATION_TOKEN`, restart, then press **Send Single Donation Test** on Ko-fi. It shows up under Donations (you can ignore it in the totals, or delete its line from `kofi.jsonl`).

The webhook is the one route that works without a session (and ignores `ADMIN_ALLOW_IPS`), because Ko-fi can't sign in. It only accepts a request carrying the token, and stores each payment once even if Ko-fi retries. Donor emails are dropped unless `KOFI_KEEP_EMAIL=1`. With `KOFI_THANKS=1`, each new donation (and the first payment of a monthly one) gets one thank-you email from `KOFI_THANKS_FROM` in the Ink band design (`lib/thanks.js`), using the address only for that send. Privacy policy section 11 describes this, so change it if you change this.

## Set up mail

1. At [account.apple.com](https://account.apple.com) > Sign-In and Security > App-Specific Passwords, make one called "Keyhitch admin".
2. Put your Apple Account email in `IMAP_USER` and that password in `IMAP_PASS`. SMTP uses the same login.
3. List your Keyhitch addresses in `MAIL_ADDRESSES` (they must be addresses on that iCloud account, so iCloud lets you send from them).

## Run it

```sh
cd admin
npm install --omit=dev
cp .env.example .env && chmod 600 .env   # fill it in
npm start                                # http://localhost:3006
npm test                                 # token, session, origin and reply-addressing checks (needs: npm install)
```

## Deploy on the VPS (next to the site)

```sh
cd ~/keyhitch && git pull && cd admin && npm install --omit=dev
cp .env.example .env && chmod 600 .env && nano .env
pm2 start npm --name keyhitch-admin -- start && pm2 save
```

Then, with sudo: copy `admin.keyhitch.com.nginx` into nginx, reload it, and run `sudo certbot --nginx -d admin.keyhitch.com`.
DNS: an `A` record `admin` pointing at the VPS (DNS only, not proxied, like the site).

Update later: `cd ~/keyhitch && git pull && cd admin && npm install --omit=dev && pm2 restart keyhitch-admin`.
