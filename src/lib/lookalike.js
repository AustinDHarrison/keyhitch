// Lookalike-site check: does this address imitate a well-known site, or one you have logins for?
//
// Runs entirely on this computer. Nothing here makes a network request: the list of well-known
// sites is below, and the caller adds sites Keyhitch has filled or checked before. It judges the
// address only, never the page, so it can miss a phishing site with an unrelated address and it
// can be wrong. Callers warn; they never block the page.
//
// To retune it, run scripts/lookalike-report.mjs over a list of popular domains.

// Common phishing targets. label: the word people recognise. The first domain is where the
// "Go to" button leads; the rest are the company's other real addresses.
const BRANDS = Object.entries({
  apple: "apple.com icloud.com me.com apple.news", icloud: "icloud.com apple.com icloud-content.com",
  google: "google.com youtube.com gmail.com goo.gl withgoogle.com googleblog.com google.dev googlesource.com",
  gmail: "gmail.com google.com",
  youtube: "youtube.com youtube-nocookie.com youtubekids.com youtubeeducation.com",
  microsoft: "microsoft.com live.com office.com microsoftonline.com azure.com windows.com microsoft365.com microsoftonline.us microsoftonline.cn",
  microsoftonline: "microsoftonline.com microsoft.com microsoftonline-p.com microsoftonline.us microsoftonline.cn", outlook: "outlook.com live.com office.com office365.com",
  onedrive: "onedrive.com live.com", office365: "office365.com office.com microsoft.com",
  amazon: "amazon.com amazonaws.com aws.dev amazon.dev amazon.jobs amazonpay.com payments-amazon.com",
  facebook: "facebook.com fb.com meta.com facebookmail.com messenger.com", instagram: "instagram.com",
  whatsapp: "whatsapp.com whatsapp.net", telegram: "telegram.org t.me telegram.me", linkedin: "linkedin.com",
  twitter: "x.com twitter.com", tiktok: "tiktok.com tiktokv.com tiktokw.us tiktokv.us tiktokv.eu tiktokw.eu", snapchat: "snapchat.com", reddit: "reddit.com redd.it",
  discord: "discord.com discord.gg discordapp.com", pinterest: "pinterest.com",
  paypal: "paypal.com paypal.me paypalobjects.com paypal-community.com", stripe: "stripe.com", venmo: "venmo.com",
  cashapp: "cash.app", wise: "wise.com transferwise.com", revolut: "revolut.com", klarna: "klarna.com", monzo: "monzo.com",
  netflix: "netflix.com nflxext.com", spotify: "spotify.com", disneyplus: "disneyplus.com disney-plus.net", hulu: "hulu.com",
  steampowered: "steampowered.com steamcommunity.com", steamcommunity: "steamcommunity.com steampowered.com",
  epicgames: "epicgames.com", roblox: "roblox.com", playstation: "playstation.com", nintendo: "nintendo.com",
  ebay: "ebay.com ebayinc.com", walmart: "walmart.com wal-mart.com", bestbuy: "bestbuy.com", aliexpress: "aliexpress.com",
  alibaba: "alibaba.com", shopify: "shopify.com myshopify.com", etsy: "etsy.com",
  dropbox: "dropbox.com", docusign: "docusign.com docusign.net", adobe: "adobe.com", github: "github.com github.io githubusercontent.com",
  gitlab: "gitlab.com", bitbucket: "bitbucket.org", cloudflare: "cloudflare.com cloudflareaccess.com cloudflareportal.com", godaddy: "godaddy.com", namecheap: "namecheap.com",
  wordpress: "wordpress.com wordpress.org", squarespace: "squarespace.com", mailchimp: "mailchimp.com",
  salesforce: "salesforce.com force.com", okta: "okta.com", yahoo: "yahoo.com", protonmail: "proton.me protonmail.com",
  coinbase: "coinbase.com", binance: "binance.com binance.us", kraken: "kraken.com", metamask: "metamask.io",
  blockchain: "blockchain.com", opensea: "opensea.io", robinhood: "robinhood.com", trezor: "trezor.io",
  chase: "chase.com", wellsfargo: "wellsfargo.com", bankofamerica: "bankofamerica.com bofa.com", citibank: "citi.com citibank.com citibankonline.com",
  capitalone: "capitalone.com", americanexpress: "americanexpress.com aexp.com", usbank: "usbank.com",
  schwab: "schwab.com", fidelity: "fidelity.com", barclays: "barclays.co.uk barclays.com", barclaycard: "barclaycard.co.uk",
  hsbc: "hsbc.com hsbc.co.uk", lloydsbank: "lloydsbank.com lloydsbank.co.uk", natwest: "natwest.com",
  santander: "santander.com santander.co.uk", halifax: "halifax.co.uk", nationwide: "nationwide.co.uk nationwide.com",
  usps: "usps.com", fedex: "fedex.com", royalmail: "royalmail.com", hermes: "hermes.com", evri: "evri.com",
  airbnb: "airbnb.com airbnbpayments.com", expedia: "expedia.com", uber: "uber.com",
  bitwarden: "bitwarden.com", onepassword: "1password.com", lastpass: "lastpass.com", dashlane: "dashlane.com",
  turbotax: "turbotax.com intuit.com", quickbooks: "quickbooks.com intuit.com", zoom: "zoom.us zoom.com",
  verizon: "verizon.com", xfinity: "xfinity.com", vodafone: "vodafone.com",
}).map(([label, d]) => ({ label, domains: d.split(" ") }));

// Ordinary words, or names other businesses share. Only a disguised spelling of these counts.
const PLAIN_WORDS = new Set("apple chase wise target zoom hermes halifax nationwide fidelity kraken blockchain office365 stripe discord".split(" "));

// Real, unrelated sites and words that are one letter from a brand.
const REAL_NEIGHBOURS = new Set(("cloud finance paypay telegraf telegra klara klasna feddit lithub isbank psbank citicbank " +
  "discover discovery eupedia enpedia dfinity ufinity revolt openspa ubank nsbank teleguam twister").split(" "));
const isNeighbour = (name) => REAL_NEIGHBOURS.has(name) || (/^[a-z0-9]{1,2}cloud$/.test(name) && !/^[l1]cloud$/.test(name));

// Schools and governments control who gets these. Library proxies put the real address in front.
const VETTED = /^(edu|gov|mil|ac|(edu|ac|gov|mil|nhs)\.[a-z]{2})$/;
// Company security services that show the real site through their own address.
const PROXIES = new Set("mcas.ms mcas-gov.us myshn.net myshn.eu".split(" "));

// Words phishing addresses bolt on to a brand name.
const BAIT = new Set(("login logins signin signon logon account accounts secure security secured verify verification verified " +
  "support helpdesk update updates billing invoice payment payments refund unlock unlocked suspended suspension " +
  "locked recover recovery restore confirm confirmation auth authenticate authentication wallet airdrop " +
  "password passwords alert alerts limited customer id sso 2fa mfa web online access portal").split(" "));

// Places where anyone can get an address under a shared name, so the part before it is the site.
const SHARED = new Set(("github.io gitlab.io pages.dev workers.dev web.app firebaseapp.com vercel.app netlify.app " +
  "herokuapp.com onrender.com fly.dev surge.sh glitch.me repl.co replit.app r2.dev blogspot.com wordpress.com " +
  "weebly.com wixsite.com webflow.io godaddysites.com myshopify.com square.site notion.site framer.app framer.website " +
  "carrd.co azurewebsites.net web.core.windows.net blob.core.windows.net cloudfront.net amplifyapp.com ngrok.io " +
  "ngrok-free.app trycloudflare.com duckdns.org 000webhostapp.com ghost.io typedream.app").split(" "));
const SECOND_LEVEL = /^(co|com|org|net|ac|gov|edu|ltd|plc|me|or|ne|go|gob|nhs|sch|nom)$/;

/** Splits a host into the registrable site, its name, and what's in front of it. */
export function splitHost(hostname) {
  const host = String(hostname ?? "").toLowerCase().replace(/\.$/, "");
  if (!host.includes(".") || /^[\d.]+$/.test(host) || host.startsWith("[")) return null;
  const p = host.split(".");
  let suffix = 1, shared = false;
  if (p.length > 2 && p.at(-1).length === 2 && SECOND_LEVEL.test(p.at(-2))) suffix = 2;
  for (let n = 2; n <= 4 && n < p.length; n++) if (SHARED.has(p.slice(-n).join("."))) { suffix = n; shared = true; }
  return { site: p.slice(-suffix - 1).join("."), name: p.at(-suffix - 1), suffix: p.slice(-suffix).join("."), sub: p.slice(0, -suffix - 1), shared };
}

// RFC 3492. Returns the label unchanged if it isn't valid punycode.
export function decodeLabel(label) {
  if (!label.startsWith("xn--")) return label;
  const input = label.slice(4), out = [];
  const cut = input.lastIndexOf("-");
  if (cut > 0) out.push(...[...input.slice(0, cut)].map((c) => c.codePointAt(0)));
  let n = 128, i = 0, bias = 72, pos = cut > 0 ? cut + 1 : 0;
  while (pos < input.length) {
    const start = i;
    for (let w = 1, k = 36; ; k += 36) {
      const c = input.charCodeAt(pos++);
      const d = c >= 97 && c <= 122 ? c - 97 : c >= 48 && c <= 57 ? c - 22 : 99;
      if (d >= 36) return label;
      i += d * w;
      const t = k <= bias ? 1 : k >= bias + 26 ? 26 : k - bias;
      if (d < t) break;
      w *= 36 - t;
    }
    const len = out.length + 1;
    let delta = start === 0 ? Math.floor((i - start) / 700) : (i - start) >> 1;
    delta += Math.floor(delta / len);
    let k = 0;
    for (; delta > 455; k += 36) delta = Math.floor(delta / 35);
    bias = k + Math.floor((36 * delta) / (delta + 38));
    n += Math.floor(i / len);
    i %= len;
    if (n > 0x10ffff) return label;
    out.splice(i++, 0, n);
  }
  return String.fromCodePoint(...out);
}

// Letters from other alphabets that look like Latin ones.
const TWINS = {};
for (const [latin, twins] of Object.entries({
  a: "аɑαạą", b: "Ььƅв", c: "сϲƈ", d: "ԁɗ", e: "еҽєε", g: "ɡց", h: "һհ", i: "іıɩӏї", j: "јϳ", k: "κкҝ", l: "ӏⅼłι",
  m: "мⅿ", n: "пոח", o: "оοօσөø", p: "рρ", q: "ԛգ", r: "гɾ", s: "ѕʂ", t: "тτ", u: "υսц", v: "ѵν", w: "ԝωш", x: "хχ", y: "уүγ", z: "ᴢʐ",
})) for (const t of twins) TWINS[t] ??= latin;

/** Replaces foreign lookalike letters and accents with plain ones. */
const latinise = (s) => [...s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")].map((c) => TWINS[c] ?? c).join("");
/** Folds spellings that look alike at a glance, so paypa1 and paypal come out the same. */
const fold = (s) => s.replace(/rn/g, "m").replace(/vv/g, "w").replace(/0/g, "o").replace(/[1i|]/g, "l").replace(/5/g, "s").replace(/3/g, "e").replace(/4/g, "a");

/** One letter added, dropped, changed or swapped with its neighbour. */
export function oneSlip(a, b) {
  if (a === b || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  const [s, l] = a.length < b.length ? [a, b] : [b, a];
  return s.slice(i) === l.slice(i + 1);
}

const target = (label, site, brand) => ({ label, site, brand, plain: brand && PLAIN_WORDS.has(label), folded: fold(label) });
const BRAND_SITES = new Set(BRANDS.flatMap((b) => b.domains));
export const isBrandSite = (site) => BRAND_SITES.has(site);
export const isSharedSuffix = (host) => SHARED.has(host);
const BRAND_TARGETS = BRANDS.map((b) => target(b.label, b.domains[0], true));

/**
 * @param {string} hostname the page's host
 * @param {string[]} known hosts you already use with Keyhitch
 * @returns {{like: string, reason: "letters"|"spelling"|"inside"|"added"}|null}
 *   like: the real site it resembles.
 *   letters: disguised characters (paypa1). spelling: one letter off (payppal).
 *   inside: the real address used as a prefix (paypal.com.example.net). added: brand plus a bait word (paypal-login).
 */
export function lookalike(hostname, known = []) {
  const h = splitHost(hostname);
  if (!h || VETTED.test(h.suffix) || PROXIES.has(h.site)) return null;
  const mine = new Set(known.map((k) => splitHost(k)?.site).filter(Boolean));
  if (mine.has(h.site) || BRAND_SITES.has(h.site)) return null;

  const targets = [...BRAND_TARGETS,
    ...[...mine].map(splitHost).filter((s) => s && !s.shared).map((s) => target(s.name, s.site, false))];
  const hit = (t, reason) => ({ like: t.site, reason });

  const name = latinise(decodeLabel(h.name));
  const foreign = name !== h.name;
  const words = name.split("-").filter(Boolean);

  // The real address used as the start of another one.
  const foldedName = fold(name), foldedWords = words.map(fold);
  const front = `.${[...h.sub, h.shared ? h.name : ""].filter(Boolean).join(".")}.`;
  for (const t of targets) if (t.site.length >= 6 && front.includes(`.${t.site}.`)) return hit(t, "inside");
  for (const t of targets) if (t.brand && !t.plain && h.name.startsWith(`${t.site.replace(/\./g, "-")}-`)) return hit(t, "inside");

  for (const t of targets) {
    if (t.label.length < 4) continue;
    // Disguised letters: anywhere in the name for a brand, the whole name for your own sites.
    if (foreign && name === t.label) return hit(t, "letters");
    if (t.label.length < 5) continue;
    if (foldedName === t.folded && name !== t.label) return hit(t, "letters");
    if (t.brand && words.some((w, i) => foldedWords[i] === t.folded && w !== t.label)) return hit(t, "letters");
  }
  for (const t of targets) {
    if (!t.brand || t.plain || t.label.length < 4) continue;
    if (words.length > 1 && words.includes(t.label) && words.some((w) => BAIT.has(w))) return hit(t, "added");
    // paypallogin, securepaypal
    if (t.label.length >= 6 && name.includes(t.label)) {
      const rest = name.replace(t.label, "").replace(/-/g, "");
      if (rest.length >= 5 && BAIT.has(rest)) return hit(t, "added");
    }
  }
  for (const t of targets) {
    if (t.plain || t.label.length < 6 || h.shared || isNeighbour(name)) continue;
    if (oneSlip(name, t.label)) return hit(t, "spelling");
  }
  return null;
}

/** Do two hosts belong together, so a password for one is expected on the other? */
export function sameOwner(a, b) {
  const x = splitHost(a), y = splitHost(b);
  if (!x || !y) return a === b;
  if (x.site === y.site) return true;
  if (BRANDS.some((br) => br.domains.includes(x.site) && br.domains.includes(y.site))) return true;
  // amazon.com and amazon.de, but not amazon.top.
  const national = (h) => h.suffix === "com" || /(^|\.)[a-z]{2}$/.test(h.suffix);
  return !x.shared && !y.shared && x.name === y.name && national(x) && national(y);
}

/**
 * The site a pasted password belongs to, if that isn't this one.
 * @param {{hostname: string, fp: string}[]} records password check records (lib/health.js)
 * @returns {string|null} null when nothing matches or the password is also used here
 */
export function pastedFrom(records, fp, hostname) {
  const matches = records.filter((r) => r.fp && r.fp === fp);
  if (!matches.length || matches.some((r) => sameOwner(r.hostname, hostname))) return null;
  return matches[0].hostname.replace(/^www\./, "");
}
