// keyhitch.com: serves the landing page and takes donations with Stripe's embedded checkout.
// No framework, one dependency (stripe). Configure with environment variables, see .env.example.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import Stripe from "stripe";
import nodemailer from "nodemailer";
import { confirmationEmail, notificationEmail, donationThanksEmail } from "./email.js";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "public");
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1"; // behind a reverse proxy by default
const SITE_URL = (process.env.SITE_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const CURRENCY = (process.env.DONATION_CURRENCY || "gbp").toLowerCase();
const MIN = Number(process.env.DONATION_MIN || 100);      // smallest unit (pence)
const MAX = Number(process.env.DONATION_MAX || 50000);
const TRUST_PROXY = process.env.TRUST_PROXY === "1";
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const PUBLISHABLE = process.env.STRIPE_PUBLISHABLE_KEY || "";
// Ko-fi: a second way to give, shown on /donate only when KOFI_USERNAME is set. Its panel loads only after a click.
const KOFI = /^[A-Za-z0-9_]{1,50}$/.test(process.env.KOFI_USERNAME || "") ? process.env.KOFI_USERNAME : "";

// Contact form: Cloudflare Turnstile against spam, then one email to CONTACT_TO. Nothing is stored.
const TURNSTILE_SITE = process.env.TURNSTILE_SITE_KEY || "";
const TURNSTILE_SECRET = process.env.TURNSTILE_SECRET_KEY || "";
const CONTACT_TO = process.env.CONTACT_TO || "";
const CONTACT_FROM = process.env.CONTACT_FROM || process.env.SMTP_USER || "";
const mailer = process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS
  ? nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465, auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } })
  : null;
const CONTACT_ON = !!(mailer && CONTACT_TO && TURNSTILE_SITE && TURNSTILE_SECRET);
// Donation thank-you: Stripe calls /api/stripe/webhook after a paid checkout; we send one email from Austin.
// Off unless DONATION_THANKS=1, so the design can be approved first.
const WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET || "";
const THANKS_ON = process.env.DONATION_THANKS === "1" && !!(stripe && WEBHOOK_SECRET && mailer && CONTACT_FROM);
const thanked = new Set(); // Stripe retries webhooks; remember recent session ids so nobody is thanked twice
const TOPICS = { privacy: "Privacy or data request", help: "Help with setup", bug: "Bug report", donation: "Donation or refund", other: "Something else" };
const EMAIL_RE = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[^\s@<>"]{2,}$/;
const MESSAGE_MAX = 2000;
// The confirmation uses the approved "Letter" design. The notification to us stays plain text unless EMAIL_HTML=1.
const plain = ({ subject, text, html }) => (process.env.EMAIL_HTML === "1" ? { subject, text, html } : { subject, text });

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".ico": "image/x-icon",
  ".xml": "application/xml; charset=utf-8", ".webmanifest": "application/manifest+json", ".jpg": "image/jpeg", ".pdf": "application/pdf" };
const ROUTES = { "/": "index.html", "/donate": "donate.html", "/donate/": "donate.html", "/donate/thanks": "thanks.html", "/privacy": "privacy.html", "/privacy/": "privacy.html", "/contact": "contact.html", "/contact/": "contact.html",
  "/download/chrome": "download-chrome.html", "/download/chrome/": "download-chrome.html", "/download/mac": "download-mac.html", "/download/mac/": "download-mac.html" };
const REDIRECTS = { "/download": "/download/chrome", "/download/": "/download/chrome" };

// The extension zip has the version in its name, so /download/chrome/zip asks GitHub for the latest release
// (cached for 10 minutes) and redirects to it. If GitHub can't be reached, it sends people to the release page.
const REPO = "AustinDHarrison/keyhitch";
const RELEASES = `https://github.com/${REPO}/releases/latest`;
let latestZip = { url: "", at: 0 };
async function extensionZipUrl() {
  if (latestZip.url && Date.now() - latestZip.at < 10 * 60 * 1000) return latestZip.url;
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`,
      { headers: { Accept: "application/vnd.github+json", "User-Agent": "keyhitch.com" }, signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new Error(`GitHub ${r.status}`);
    const asset = ((await r.json()).assets || []).find((a) => /^keyhitch-[\d.]+\.zip$/.test(a.name));
    if (!asset || !/^https:\/\/github\.com\//.test(asset.browser_download_url)) throw new Error("no zip in the latest release");
    latestZip = { url: asset.browser_download_url, at: Date.now() };
    return latestZip.url;
  } catch (e) { console.error("latest release lookup failed:", e?.message); return latestZip.url || RELEASES; }
}

// Stripe's embedded checkout needs js.stripe.com scripts and frames; Ko-fi's donation panel is a frame from ko-fi.com;
// Cloudflare Web Analytics needs its beacon. Everything else is same-origin.
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://js.stripe.com https://static.cloudflareinsights.com https://challenges.cloudflare.com",
  "frame-src https://js.stripe.com https://checkout.stripe.com https://hooks.stripe.com https://challenges.cloudflare.com https://ko-fi.com",
  "connect-src 'self' https://api.stripe.com https://checkout.stripe.com https://cloudflareinsights.com",
  "img-src 'self' data: https://*.stripe.com",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
].join("; ");
const BASE_HEADERS = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

// Small in-memory limiter for the checkout endpoint: 10 sessions per IP per 10 minutes.
// The contact form gets its own bucket: 5 messages per IP per hour. Counts live in memory only.
function limiter(max, win) {
  const hits = new Map();
  return (ip) => {
    const now = Date.now();
    const list = (hits.get(ip) || []).filter((t) => now - t < win);
    list.push(now); hits.set(ip, list);
    if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < win)) hits.delete(k);
    return list.length > max;
  };
}
const limited = limiter(10, 10 * 60 * 1000);
const contactLimited = limiter(5, 60 * 60 * 1000);
const clientIp = (req) => (TRUST_PROXY && String(req.headers["x-forwarded-for"] || "").split(",")[0].trim()) || req.socket.remoteAddress || "";

function send(res, code, body, headers = {}) {
  res.writeHead(code, { ...BASE_HEADERS, ...headers });
  res.end(body);
}
const json = (res, code, obj) => send(res, code, JSON.stringify(obj), { "Content-Type": "application/json", "Cache-Control": "no-store" });

async function readJson(req, limit = 2048) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw new Error("too large"); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

// A friendly page for anything that doesn't exist, with a real 404 status so search engines drop it.
async function notFound(res, method) {
  try {
    const body = await readFile(join(ROOT, "404.html"));
    return send(res, 404, method === "HEAD" ? null : body, { "Content-Type": TYPES[".html"], "Cache-Control": "no-cache" });
  } catch { return send(res, 404, "Not found", { "Content-Type": "text/plain" }); }
}

async function serveFile(res, rel, method) {
  const path = normalize(join(ROOT, rel));
  if (!path.startsWith(ROOT + sep) || rel === "404.html") return notFound(res, method);
  try {
    const info = await stat(path);
    if (!info.isFile()) return notFound(res, method);
    const ext = extname(path);
    const cache = ext === ".html" ? "no-cache" : /\/(fonts|img)\//.test(path) ? "public, max-age=2592000" : "public, max-age=3600";
    const headers = { "Content-Type": TYPES[ext] || "application/octet-stream", "Cache-Control": cache, "Content-Length": info.size };
    if (ext === ".woff2") headers["Access-Control-Allow-Origin"] = "*"; // lets email clients load the brand fonts
    if (method === "HEAD") return send(res, 200, null, headers);
    return send(res, 200, await readFile(path), headers);
  } catch { return notFound(res, method); }
}

export async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;

  if (p === "/api/config" && req.method === "GET") {
    return json(res, 200, { enabled: !!(stripe && PUBLISHABLE), publishableKey: PUBLISHABLE, currency: CURRENCY, min: MIN, max: MAX,
      contact: CONTACT_ON, turnstileSiteKey: CONTACT_ON ? TURNSTILE_SITE : "", messageMax: MESSAGE_MAX, kofi: KOFI });
  }

  if (p === "/api/donate" && req.method === "POST") {
    if (!stripe) return json(res, 503, { error: "Donations aren't set up yet." });
    if (!/^application\/json/.test(req.headers["content-type"] || "")) return json(res, 415, { error: "Expected JSON." });
    if (limited(clientIp(req))) return json(res, 429, { error: "Too many attempts. Try again in a few minutes." });
    let amount;
    try { amount = Math.round(Number((await readJson(req)).amount)); } catch { return json(res, 400, { error: "Bad request." }); }
    if (!Number.isFinite(amount) || amount < MIN || amount > MAX) return json(res, 400, { error: "Choose an amount in range." });
    try {
      const session = await stripe.checkout.sessions.create({
        ui_mode: "embedded_page",
        mode: "payment",
        submit_type: "donate",
        line_items: [{ quantity: 1, price_data: { currency: CURRENCY, unit_amount: amount,
          product_data: { name: "Donation to Keyhitch" } } }],
        return_url: `${SITE_URL}/donate/thanks?session_id={CHECKOUT_SESSION_ID}`,
      });
      return json(res, 200, { clientSecret: session.client_secret });
    } catch (e) {
      console.error("checkout.sessions.create failed:", e?.message);
      return json(res, 502, { error: "Couldn't start the payment. Try again." });
    }
  }

  if (p === "/api/stripe/webhook" && req.method === "POST") {
    if (!stripe || !WEBHOOK_SECRET) return json(res, 503, { error: "Webhook not configured." });
    let raw = Buffer.alloc(0);
    try {
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > 512 * 1024) throw new Error("too large"); chunks.push(c); }
      raw = Buffer.concat(chunks);
    } catch { return json(res, 413, { error: "Too large." }); }
    let event;
    try { event = stripe.webhooks.constructEvent(raw, req.headers["stripe-signature"] || "", WEBHOOK_SECRET); }
    catch { return json(res, 400, { error: "Bad signature." }); }
    if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
      const s = event.data.object;
      const email = s.customer_details?.email;
      if (THANKS_ON && s.payment_status === "paid" && email && !thanked.has(s.id)) {
        thanked.add(s.id); if (thanked.size > 2000) thanked.delete(thanked.values().next().value);
        const name = String(s.customer_details?.name || "").replace(/[\r\n]+/g, " ").slice(0, 100);
        try {
          await mailer.sendMail({ from: { name: "Austin at Keyhitch", address: CONTACT_FROM }, to: name ? { name, address: email } : email,
            ...donationThanksEmail(SITE_URL, { name, amount: s.amount_total, currency: s.currency || CURRENCY }) });
        } catch (e) { thanked.delete(s.id); console.error("donation thanks failed:", e?.code || e?.message); return json(res, 500, { error: "Mail failed." }); }
      }
    }
    return json(res, 200, { received: true });
  }

  if (p === "/api/contact" && req.method === "POST") {
    if (!CONTACT_ON) return json(res, 503, { error: "The form isn't switched on yet. Please email us instead." });
    if (!/^application\/json/.test(req.headers["content-type"] || "")) return json(res, 415, { error: "Expected JSON." });
    const ip = clientIp(req);
    if (contactLimited(ip)) return json(res, 429, { error: "You've sent a few messages already. Please try again in an hour, or email us." });
    let b;
    try { b = await readJson(req, 8192); } catch { return json(res, 400, { error: "Bad request." }); }
    const topic = TOPICS[b.topic] ? b.topic : "";
    const name = String(b.name || "").replace(/[\r\n]+/g, " ").trim().slice(0, 100);
    const email = String(b.email || "").trim();
    const message = String(b.message || "").trim();
    if (b.website) return json(res, 200, { ok: true }); // honeypot: quietly drop bots
    if (!topic) return json(res, 400, { error: "Choose a topic." });
    if (!EMAIL_RE.test(email) || email.length > 254) return json(res, 400, { error: "Enter a valid email address so we can reply." });
    if (message.length < 10) return json(res, 400, { error: "Your message is a little short." });
    if (message.length > MESSAGE_MAX) return json(res, 400, { error: `Keep your message under ${MESSAGE_MAX} characters.` });
    try {
      const v = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST",
        body: new URLSearchParams({ secret: TURNSTILE_SECRET, response: String(b.token || ""), remoteip: ip }) });
      const out = await v.json();
      if (!out.success) return json(res, 400, { error: "The spam check didn't pass. Please try again." });
    } catch { return json(res, 502, { error: "Couldn't run the spam check. Please try again, or email us." }); }
    try {
      const topicLabel = TOPICS[topic];
      await mailer.sendMail({ from: { name: "Keyhitch contact form", address: CONTACT_FROM }, to: CONTACT_TO,
        replyTo: name ? { name, address: email } : email, ...plain(notificationEmail(SITE_URL, { name, email, topicLabel, message })) });
      // Confirmation to the visitor. It never repeats their message. A failure here doesn't fail the request.
      mailer.sendMail({ from: { name: "Keyhitch", address: CONTACT_FROM }, to: name ? { name, address: email } : email,
        ...confirmationEmail(SITE_URL, { name, topicLabel }) }).catch((e) => console.error("contact confirmation failed:", e?.code || e?.message));
      return json(res, 200, { ok: true });
    } catch (e) {
      console.error("contact mail failed:", e?.code || e?.message); // never log the message or address
      return json(res, 502, { error: "Couldn't send your message. Please email us instead." });
    }
  }

  if (p === "/api/donate/status" && req.method === "GET") {
    const id = url.searchParams.get("session_id") || "";
    if (!stripe || !/^cs_[A-Za-z0-9_]{10,200}$/.test(id)) return json(res, 400, { error: "Bad request." });
    try {
      const s = await stripe.checkout.sessions.retrieve(id);
      // Only the status goes back to the browser: no email, no amount.
      return json(res, 200, { status: s.status });
    } catch { return json(res, 404, { error: "Not found." }); }
  }

  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "Method not allowed", { Allow: "GET, HEAD" });
  if (REDIRECTS[p]) return send(res, 301, null, { Location: REDIRECTS[p] });
  if (p === "/download/chrome/zip") return send(res, 302, null, { Location: await extensionZipUrl(), "Cache-Control": "no-store" });
  if (ROUTES[p]) return serveFile(res, ROUTES[p], req.method);
  if (p.endsWith(".html")) return notFound(res, req.method);
  let rel;
  try { rel = decodeURIComponent(p).replace(/^\/+/, ""); } catch { return notFound(res, req.method); }
  return serveFile(res, rel, req.method);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  http.createServer((req, res) => handle(req, res).catch((e) => { console.error(e); send(res, 500, "Server error"); }))
    .listen(PORT, HOST, () => console.log(`Keyhitch site on http://${HOST}:${PORT} (donations ${stripe && PUBLISHABLE ? "on" : "off"})`));
}
