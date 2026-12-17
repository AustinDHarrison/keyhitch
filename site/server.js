// usepassbridge.com: serves the landing page and takes donations with Stripe's embedded checkout.
// No framework, one dependency (stripe). Configure with environment variables, see .env.example.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import Stripe from "stripe";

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

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".ico": "image/x-icon" };
const ROUTES = { "/": "index.html", "/donate": "donate.html", "/donate/": "donate.html", "/donate/thanks": "thanks.html", "/privacy": "privacy.html", "/privacy/": "privacy.html" };

// Stripe's embedded checkout needs js.stripe.com scripts and frames; Cloudflare Web Analytics needs its beacon. Everything else is same-origin.
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://js.stripe.com https://static.cloudflareinsights.com",
  "frame-src https://js.stripe.com https://checkout.stripe.com https://hooks.stripe.com",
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
const hits = new Map();
function limited(ip) {
  const now = Date.now(), win = 10 * 60 * 1000;
  const list = (hits.get(ip) || []).filter((t) => now - t < win);
  list.push(now); hits.set(ip, list);
  if (hits.size > 5000) for (const [k, v] of hits) if (!v.some((t) => now - t < win)) hits.delete(k);
  return list.length > 10;
}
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

async function serveFile(res, rel, method) {
  const path = normalize(join(ROOT, rel));
  if (!path.startsWith(ROOT + sep)) return send(res, 404, "Not found");
  try {
    const info = await stat(path);
    if (!info.isFile()) return send(res, 404, "Not found");
    const ext = extname(path);
    const cache = ext === ".html" ? "no-cache" : /\/(fonts|img)\//.test(path) ? "public, max-age=2592000" : "public, max-age=3600";
    const headers = { "Content-Type": TYPES[ext] || "application/octet-stream", "Cache-Control": cache, "Content-Length": info.size };
    if (method === "HEAD") return send(res, 200, null, headers);
    return send(res, 200, await readFile(path), headers);
  } catch { return send(res, 404, "Not found", { "Content-Type": "text/plain" }); }
}

export async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;

  if (p === "/api/config" && req.method === "GET") {
    return json(res, 200, { enabled: !!(stripe && PUBLISHABLE), publishableKey: PUBLISHABLE, currency: CURRENCY, min: MIN, max: MAX });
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
          product_data: { name: "Donation to Passbridge" } } }],
        return_url: `${SITE_URL}/donate/thanks?session_id={CHECKOUT_SESSION_ID}`,
      });
      return json(res, 200, { clientSecret: session.client_secret });
    } catch (e) {
      console.error("checkout.sessions.create failed:", e?.message);
      return json(res, 502, { error: "Couldn't start the payment. Try again." });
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
  if (ROUTES[p]) return serveFile(res, ROUTES[p], req.method);
  if (p.endsWith(".html")) return send(res, 404, "Not found");
  return serveFile(res, decodeURIComponent(p).replace(/^\/+/, ""), req.method);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  http.createServer((req, res) => handle(req, res).catch((e) => { console.error(e); send(res, 500, "Server error"); }))
    .listen(PORT, HOST, () => console.log(`Passbridge site on http://${HOST}:${PORT} (donations ${stripe && PUBLISHABLE ? "on" : "off"})`));
}
