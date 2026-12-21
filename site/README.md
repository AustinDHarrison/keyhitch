# keyhitch.com

The Keyhitch website: the landing page, plus donations taken with Stripe's embedded checkout on `/donate`.
It's a small Node server (`server.js`) with one dependency, `stripe`. There's no build step.

## Run it locally

```sh
cd site
npm install
cp .env.example .env    # add Stripe test keys to turn donations on
npm start               # http://localhost:3000
npm test                # route and header checks
```

Without Stripe keys the site still works, and the donate page says donations aren't switched on yet.
The contact form stays off (the email links still work) until the Turnstile and SMTP settings in `.env` are filled in.

## Pages

| Path | What it is |
| --- | --- |
| `/` | Landing page (`public/index.html`) |
| `/donate` | Pick £3, £5, £10 or another amount; Stripe's checkout opens in the page. With `KOFI_USERNAME` set, Ko-fi's panel is offered too, loaded only on click |
| `/donate/thanks` | Stripe returns here; shows whether the payment went through |
| `/api/donate` | `POST {amount}` in pence; creates a Checkout Session and returns its client secret |
| `/contact` | Email addresses by topic, plus a form (Turnstile spam check, emailed via SMTP, nothing stored) |
| `/api/contact` | `POST {topic, name, email, message, token}`; 5 per IP per hour |
| `/privacy` | Privacy policy |
| `/privacy.pdf` | The same policy as a styled A4 PDF. Rebuild it with `npm run pdf` after any policy change (needs Playwright with Chromium); `npm test` fails if its version doesn't match the page |
| `/download/chrome` | Web Store button, plus steps to install the extension by hand (`/download` redirects here) |
| `/download/chrome/zip` | Redirects to the extension .zip in the latest GitHub release (looked up and cached for 10 minutes) |
| `/download/mac` | Starts the Keyhitch Helper download and shows what to do next (`?start=0` skips the auto-download) |
| `/sitemap.xml`, `/robots.txt` | For search engines. Add new public pages to the sitemap |
| `/api/donate/status` | Returns only the session's status, never the email or amount |

Every page has a canonical link, Open Graph and Twitter tags, and the share picture `public/img/og.png` (1200×630).
The home and download pages also carry schema.org `SoftwareApplication` data. Unknown paths get `public/404.html` with a 404 status.

The extension's Donate buttons link to `https://keyhitch.com/donate`.

## Deploy on a VPS

1. Install Node 20 or later.
2. Copy this folder to `/srv/keyhitch-site`, run `npm install --omit=dev`, and create `.env` from `.env.example`.
3. Add a system user: `sudo useradd --system keyhitch`, and give it read access to the folder.
4. Install `keyhitch-site.service` (instructions at the top of the file).
5. Put a TLS proxy in front. With Caddy, the whole config is:

   ```
   keyhitch.com {
     reverse_proxy 127.0.0.1:3000
   }
   ```

6. In Stripe, try a test card (4242 4242 4242 4242) with test keys, then switch `.env` to live keys and restart.

Payments and receipts are in your Stripe dashboard. The site keeps no record of donations and sets no cookies.
Third-party content: Cloudflare Web Analytics' cookieless beacon on every page, Stripe's script and frames on `/donate` only, and Ko-fi's frame there once a visitor presses "Open Ko-fi here".
