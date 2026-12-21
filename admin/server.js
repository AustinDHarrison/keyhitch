// admin.keyhitch.com: a private dashboard for Keyhitch. Stats, the Keyhitch mailboxes, donations and an audit log.
// Sign-in is Firebase Authentication (Google), checked on the server against ADMIN_EMAILS. See README.md.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyIdToken, isAdmin, Sessions, parseCookies } from "./lib/auth.js";
import { Mail, mailConfig, BOX_NAMES, EMAIL_RE } from "./lib/mail.js";
import { Kofi, checkToken } from "./lib/kofi.js";
import { thanksEmail } from "./lib/thanks.js";
import { githubStats, analyticsStats, healthStats, storeListing, clearCache } from "./lib/stats.js";
import { Store } from "./lib/store.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const PUBLIC = join(HERE, "public");
const FONTS = join(HERE, "..", "site", "public", "fonts");
const env = process.env;
const PORT = Number(env.PORT || 3006);
const HOST = env.HOST || "127.0.0.1";
const ADMIN_URL = (env.ADMIN_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const ADMIN_ORIGIN = new URL(ADMIN_URL).origin;
const SITE_URL = (env.SITE_URL || "https://keyhitch.com").replace(/\/$/, "");
const TRUST_PROXY = env.TRUST_PROXY === "1";
const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);

const FB = { apiKey: env.FIREBASE_API_KEY || "", authDomain: env.FIREBASE_AUTH_DOMAIN || (env.FIREBASE_PROJECT_ID ? `${env.FIREBASE_PROJECT_ID}.firebaseapp.com` : ""),
  projectId: env.FIREBASE_PROJECT_ID || "" };
const ADMINS = { emails: list(env.ADMIN_EMAILS).map((e) => e.toLowerCase()), uids: list(env.ADMIN_UIDS), providers: list(env.ADMIN_PROVIDERS || "google.com") };
const ALLOW_IPS = list(env.ADMIN_ALLOW_IPS);
const AUTH_READY = !!(FB.apiKey && FB.projectId && ADMINS.emails.length);
const COOKIE = "__Host-kh_admin";

const mail = new Mail(mailConfig(env));
const store = new Store(env.DATA_DIR || join(HERE, "data"));
const KOFI_TOKEN = env.KOFI_VERIFICATION_TOKEN || "";
const KOFI_PAGE = env.KOFI_PAGE || "https://ko-fi.com/keyhitch";
// After a new Ko-fi donation (or the first payment of a monthly one), send one thank-you email. The address
// Ko-fi gives us is used for that send only and isn't stored (see lib/kofi.js and privacy policy section 11).
const KOFI_THANKS = env.KOFI_THANKS === "1";
const KOFI_THANKS_FROM = (env.KOFI_THANKS_FROM || "hello@keyhitch.com").toLowerCase();
const kofi = new Kofi(store.path("kofi.jsonl"), { keepEmail: env.KOFI_KEEP_EMAIL === "1" });
const sessions = new Sessions({ idleMs: Number(env.SESSION_IDLE_MIN || 30) * 60e3, maxMs: Number(env.SESSION_MAX_HOURS || 12) * 3600e3 });
const CF = { token: env.CF_API_TOKEN || "", account: env.CF_ACCOUNT_ID || "", siteTag: env.CF_SITE_TAG || "" };
const REPO = env.GITHUB_REPO || "AustinDHarrison/keyhitch";
const CWS_ID = env.CWS_ITEM_ID ?? "cpadhoekiamjneflelmcdoieicpdelcf";
const CERT_HOSTS = list(env.CERT_HOSTS || `${new URL(SITE_URL).hostname},${new URL(ADMIN_URL).hostname}`).filter((h) => h !== "localhost");

// ---- headers ----
const BASE = {
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()", "X-Robots-Tag": "noindex, nofollow",
  "Cross-Origin-Resource-Policy": "same-origin",
  ...(ADMIN_URL.startsWith("https:") ? { "Strict-Transport-Security": "max-age=31536000; includeSubDomains" } : {}),
};
const csp = (extra = {}) => Object.entries({
  "default-src": "'self'", "script-src": "'self'", "style-src": "'self'", "img-src": "'self' data:", "font-src": "'self'",
  "connect-src": "'self'", "frame-src": "'self'", "object-src": "'none'", "base-uri": "'none'", "form-action": "'self'", "frame-ancestors": "'none'", ...extra,
}).map(([k, v]) => `${k} ${v}`).join("; ");
const APP_CSP = csp();
// The sign-in page loads Firebase Auth (bundled locally) which talks to Google and opens its popup from the auth domain.
const LOGIN_CSP = csp({ "script-src": "'self' https://apis.google.com", "connect-src": "'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com",
  "frame-src": `https://${FB.authDomain || "accounts.google.com"} https://accounts.google.com` });
// An email's HTML is shown in a sandboxed frame from this endpoint: no scripts, no forms, and no remote images unless asked.
const mailCsp = (images) => `default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: cid:${images ? " https:" : ""}; frame-ancestors 'self'; base-uri 'none'; form-action 'none'; sandbox allow-popups allow-popups-to-escape-sandbox`;

function send(res, code, body, headers = {}) { res.writeHead(code, { ...BASE, "Content-Security-Policy": APP_CSP, ...headers }); res.end(body); }
const json = (res, code, obj) => send(res, code, JSON.stringify(obj), { "Content-Type": "application/json", "Cache-Control": "no-store" });

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".woff2": "font/woff2",
  ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };
async function serve(res, root, rel, method, headers = {}) {
  const path = normalize(join(root, rel));
  if (!path.startsWith(root + sep)) return send(res, 404, "Not found", { "Content-Type": "text/plain" });
  try {
    const info = await stat(path);
    if (!info.isFile()) throw new Error();
    const type = TYPES[extname(path)];
    if (!type) throw new Error();
    const cache = extname(path) === ".html" ? "no-store" : root === FONTS ? "public, max-age=2592000, immutable" : "no-cache";
    return send(res, 200, method === "HEAD" ? null : await readFile(path), { "Content-Type": type, "Cache-Control": cache, ...headers });
  } catch { return send(res, 404, "Not found", { "Content-Type": "text/plain" }); }
}

// ---- request helpers ----
function limiter(max, win) {
  const hits = new Map();
  return (k) => {
    const now = Date.now(); const l = (hits.get(k) || []).filter((t) => now - t < win); l.push(now); hits.set(k, l);
    if (hits.size > 5000) for (const [key, v] of hits) if (!v.some((t) => now - t < win)) hits.delete(key);
    return l.length > max;
  };
}
const loginLimited = limiter(10, 15 * 60e3);
const apiLimited = limiter(600, 60e3);
const sendLimited = limiter(30, 60 * 60e3);
const hookLimited = limiter(60, 60e3);
const clientIp = (req) => (TRUST_PROXY && String(req.headers["x-forwarded-for"] || "").split(",").pop().trim()) || req.socket.remoteAddress || "";

async function body(req, limit = 16 * 1024) {
  if (!/^application\/json\b/.test(req.headers["content-type"] || "")) throw Object.assign(new Error("Expected JSON."), { status: 415 });
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error("Too large."), { status: 413 }); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { throw Object.assign(new Error("Bad JSON."), { status: 400 }); }
}

// Every state-changing request must come from our own page: right Origin plus a custom header a form can't set.
function sameOrigin(req) {
  if (req.headers["x-keyhitch-admin"] !== "1") return false;
  const origin = req.headers.origin;
  return !origin || origin === ADMIN_ORIGIN;
}

const cookie = (value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
const sessionOf = (req) => sessions.get(parseCookies(req.headers.cookie)[COOKIE]);
const addr = (a) => ({ name: "", address: String(a || "").trim().toLowerCase() });
const parseAddrs = (s) => (Array.isArray(s) ? s : String(s || "").split(/[,;\s]+/)).map(addr).filter((a) => a.address);
const fail = (res, e) => {
  const status = e?.status || 500;
  if (status >= 500) console.error("admin error:", e?.code || e?.message);
  return json(res, status, { error: status >= 500 && !e?.status ? "Something went wrong. Check the server log." : e.message });
};

// ---- routes ----
export async function handle(req, res) {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  const ip = clientIp(req);
  const m = req.method;

  // Ko-fi posts each new payment here. It can't sign in, so it proves itself with the verification token instead.
  // It's the only route that skips the IP allowlist.
  if (p === "/api/kofi/webhook" && m === "POST") {
    if (!KOFI_TOKEN) return json(res, 503, { error: "Ko-fi webhook not configured." });
    if (hookLimited(ip)) return json(res, 429, { error: "Too many." });
    if (!/^application\/x-www-form-urlencoded\b/.test(req.headers["content-type"] || "")) return json(res, 415, { error: "Expected a form." });
    let raw = ""; let size = 0;
    try { for await (const c of req) { size += c.length; if (size > 64 * 1024) throw new Error(); raw += c; } } catch { return json(res, 413, { error: "Too large." }); }
    let d;
    try { d = JSON.parse(new URLSearchParams(raw).get("data") || ""); } catch { return json(res, 400, { error: "Bad data." }); }
    if (!checkToken(d?.verification_token, KOFI_TOKEN)) { await store.audit({ action: "Ko-fi webhook refused", ip, detail: "wrong token" }); return json(res, 401, { error: "Bad token." }); }
    try {
      const { duplicate, entry } = await kofi.add(d);
      if (!duplicate) {
        await store.audit({ action: `Ko-fi ${entry.type.toLowerCase()} received`, ip, detail: `${(entry.amount / 100).toFixed(2)} ${entry.currency.toUpperCase()}${entry.name ? ` from ${entry.name}` : ""}`.slice(0, 200) });
        const wanted = entry.type === "Donation" ? !entry.subscription || entry.firstSubscription : entry.type === "Subscription" && entry.firstSubscription;
        const to = String(d.email || "").trim().toLowerCase();
        if (KOFI_THANKS && wanted && mail.transport && EMAIL_RE.test(to)) {
          // after replying to Ko-fi, so a slow mail server never makes it retry
          setImmediate(() => mail.send({ from: KOFI_THANKS_FROM, fromName: "Austin at Keyhitch", to: [{ name: entry.name, address: to }],
            ...thanksEmail(SITE_URL, { name: entry.name, amount: entry.amount, currency: entry.currency, monthly: entry.subscription, tier: entry.tier, when: new Date(entry.at) }) })
            .then(() => store.audit({ action: "sent Ko-fi thank-you", detail: `${entry.id}${entry.name ? ` to ${entry.name}` : ""}`.slice(0, 200) }))
            .catch((e) => { console.error("thank-you failed:", e?.code || e?.message); store.audit({ action: "Ko-fi thank-you failed", detail: String(e?.code || e?.message || "").slice(0, 120) }); }));
        }
      }
    } catch (e) { return json(res, 400, { error: "Not a payment." }); }
    return json(res, 200, { ok: true });
  }

  if (ALLOW_IPS.length && !ALLOW_IPS.includes(ip)) return send(res, 403, "Forbidden", { "Content-Type": "text/plain" });

  // Public: the sign-in page and what it needs.
  if (p === "/login" && (m === "GET" || m === "HEAD")) {
    if (sessionOf(req)) return send(res, 302, null, { Location: "/" });
    return serve(res, PUBLIC, "login.html", m, { "Content-Security-Policy": LOGIN_CSP, "Cross-Origin-Opener-Policy": "same-origin-allow-popups" });
  }
  if ((m === "GET" || m === "HEAD") && /^\/(admin\.css|login\.js|icon\.svg|vendor\/firebase-auth\.js)$/.test(p)) return serve(res, PUBLIC, p.slice(1), m);
  if ((m === "GET" || m === "HEAD") && /^\/fonts\/[\w.-]+\.woff2$/.test(p)) return serve(res, FONTS, p.slice(7), m);

  if (p === "/api/auth/config" && m === "GET") return json(res, 200, { ready: AUTH_READY, firebase: AUTH_READY ? FB : null });

  if (p === "/api/auth/session" && m === "POST") {
    if (!sameOrigin(req)) return json(res, 403, { error: "Bad origin." });
    if (!AUTH_READY) return json(res, 503, { error: "Sign-in isn't set up. Fill in the Firebase and ADMIN_EMAILS settings." });
    if (loginLimited(ip)) return json(res, 429, { error: "Too many attempts. Wait 15 minutes." });
    let claims;
    try { claims = await verifyIdToken((await body(req, 8192)).idToken, { projectId: FB.projectId }); }
    catch (e) { await store.audit({ action: "sign-in refused", ip, detail: String(e.message).slice(0, 100) }); return json(res, 401, { error: "Sign-in failed. Try again." }); }
    if (!isAdmin(claims, ADMINS)) {
      await store.audit({ action: "sign-in refused", ip, email: String(claims.email || "").slice(0, 200), detail: "not an admin" });
      return json(res, 403, { error: "This account isn't allowed here." });
    }
    const id = sessions.create({ email: claims.email.toLowerCase(), uid: claims.sub, ip, ua: req.headers["user-agent"] });
    await store.audit({ action: "signed in", ip, email: claims.email.toLowerCase() });
    return send(res, 200, JSON.stringify({ ok: true }), { "Content-Type": "application/json", "Cache-Control": "no-store", "Set-Cookie": cookie(id, sessions.maxMs / 1000) });
  }

  if (p === "/api/auth/logout" && m === "POST") {
    if (!sameOrigin(req)) return json(res, 403, { error: "Bad origin." });
    const s = sessionOf(req);
    sessions.destroy(parseCookies(req.headers.cookie)[COOKIE]);
    if (s) await store.audit({ action: "signed out", ip, email: s.email });
    return send(res, 200, '{"ok":true}', { "Content-Type": "application/json", "Set-Cookie": cookie("", 0) });
  }

  // Everything below needs a session.
  const s = sessionOf(req);
  if (!s) {
    if (p.startsWith("/api/")) return json(res, 401, { error: "Signed out.", signedOut: true });
    if (m === "GET" || m === "HEAD") return send(res, 302, null, { Location: "/login" });
    return send(res, 401, "Signed out", { "Content-Type": "text/plain" });
  }
  if (apiLimited(s.key)) return json(res, 429, { error: "Slow down a little." });
  if (m !== "GET" && m !== "HEAD" && !sameOrigin(req)) return json(res, 403, { error: "Bad origin." });
  const who = { email: s.email, ip };

  try {
    if ((m === "GET" || m === "HEAD") && (p === "/" || /^\/(inbox|donations|activity)$/.test(p))) return serve(res, PUBLIC, "index.html", m);
    if ((m === "GET" || m === "HEAD") && /^\/(app\.js|charts\.js)$/.test(p)) return serve(res, PUBLIC, p.slice(1), m);

    if (p === "/api/me" && m === "GET") {
      return json(res, 200, { email: s.email, since: s.created, mail: { enabled: mail.cfg.enabled, addresses: mail.cfg.addresses, domains: mail.cfg.domains, scopeAll: mail.cfg.scopeAll },
        kofi: !!KOFI_TOKEN, kofiPage: KOFI_PAGE, analytics: !!(CF.token && CF.account && CF.siteTag), repo: REPO, site: SITE_URL });
    }

    if (p === "/api/stats" && m === "GET") {
      const days = [7, 30, 90].includes(Number(url.searchParams.get("days"))) ? Number(url.searchParams.get("days")) : 30;
      if (url.searchParams.get("fresh") === "1") clearCache();
      const [donations, visits, github, health, listing, typed] = await Promise.all([KOFI_TOKEN ? kofi.stats({ days }) : { off: true }, analyticsStats(CF, { days }),
        githubStats(REPO, env.GITHUB_TOKEN), healthStats({ siteUrl: SITE_URL, hosts: CERT_HOSTS }), storeListing(CWS_ID), store.storeStats()]);
      return json(res, 200, { days, donations, visits, github, health, store: { ...listing, typed: typed.slice(0, 10) } });
    }
    if (p === "/api/store-stats" && m === "POST") {
      const b = await body(req);
      const list = await store.addStoreStats({ weeklyUsers: b.weeklyUsers, installs: b.installs });
      await store.audit({ ...who, action: "entered store numbers", detail: `weekly users ${list[0].weeklyUsers ?? "-"}, installs ${list[0].installs ?? "-"}` });
      return json(res, 200, list.slice(0, 10));
    }

    // ---- mail ----
    if (p.startsWith("/api/mail/")) {
      if (!mail.cfg.enabled) return json(res, 503, { error: "Mail isn't set up. Fill in MAIL_ADDRESSES and the IMAP/SMTP settings." });
      const box = url.searchParams.get("box") || "inbox";
      const uid = url.searchParams.get("uid") || "";
      if (!BOX_NAMES.includes(box)) return json(res, 400, { error: "Unknown mailbox." });
      if (uid && !/^\d{1,10}$/.test(uid)) return json(res, 400, { error: "Bad message id." });

      if (p === "/api/mail/list" && m === "GET") {
        const page = Math.max(0, Math.min(500, Number(url.searchParams.get("page")) || 0));
        return json(res, 200, await mail.list(box, { page, only: String(url.searchParams.get("to") || "").toLowerCase(), query: url.searchParams.get("q") || "" }));
      }
      if (p === "/api/mail/unread" && m === "GET") return json(res, 200, await mail.unreadCounts());
      if (p === "/api/mail/message" && m === "GET" && uid) {
        const { _parsed, html, ...msg } = await mail.read(box, uid);
        return json(res, 200, { ...msg, hasHtml: !!html });
      }
      if (p === "/api/mail/html" && m === "GET" && uid) {
        const msg = await mail.read(box, uid);
        const images = url.searchParams.get("images") === "1";
        // links open in a new tab, without telling the other site where they came from
        const doc = `<!doctype html><meta charset="utf-8"><base target="_blank"><meta name="referrer" content="no-referrer"><style>body{margin:16px;font:14px/1.5 -apple-system,system-ui,sans-serif;color:#12130F;background:#fff;word-break:break-word}img{max-width:100%;height:auto}</style>${msg.html}`;
        res.writeHead(200, { ...BASE, "X-Frame-Options": "SAMEORIGIN", "Content-Security-Policy": mailCsp(images), "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(doc);
      }
      if (p === "/api/mail/attachment" && m === "GET" && uid) {
        const a = await mail.attachment(box, uid, url.searchParams.get("i"));
        await store.audit({ ...who, action: "downloaded attachment", detail: `${box}/${uid}` });
        // Always a download, never rendered in our origin.
        return send(res, 200, a.content, { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${a.name.replace(/[^\x20-\x7e]/g, "_")}"`, "Cache-Control": "no-store" });
      }
      if (p === "/api/mail/flag" && m === "POST" && uid) {
        const { action } = await body(req);
        await mail.setFlags(box, uid, String(action || ""));
        if (["archive", "junk", "trash", "inbox"].includes(action)) await store.audit({ ...who, action: `moved mail to ${action}`, detail: `${box}/${uid}` });
        return json(res, 200, { ok: true });
      }
      if (p === "/api/mail/reply" && m === "POST" && uid) {
        if (sendLimited(s.key)) return json(res, 429, { error: "That's a lot of email in an hour. Try again later." });
        const b = await body(req, 128 * 1024);
        const out = await mail.reply(box, uid, { from: b.from, text: b.text, all: !!b.all });
        await store.audit({ ...who, action: "replied", detail: `${box}/${uid} from ${b.from || "default"} to ${[...out.to, ...out.cc].join(", ")}`.slice(0, 300) });
        return json(res, 200, out);
      }
      if (p === "/api/mail/send" && m === "POST") {
        if (sendLimited(s.key)) return json(res, 429, { error: "That's a lot of email in an hour. Try again later." });
        const b = await body(req, 128 * 1024);
        const to = parseAddrs(b.to), cc = parseAddrs(b.cc);
        if (!to.length || [...to, ...cc].some((a) => !EMAIL_RE.test(a.address))) return json(res, 400, { error: "Check the email addresses." });
        await mail.send({ from: b.from, to, cc, subject: b.subject, text: String(b.text || "") + (mail.cfg.signature ? `\n\n${mail.cfg.signature}` : "") });
        await store.audit({ ...who, action: "sent email", detail: `from ${b.from} to ${[...to, ...cc].map((a) => a.address).join(", ")}`.slice(0, 300) });
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { error: "Not found." });
    }

    if (p === "/api/templates" && m === "GET") return json(res, 200, await store.templates());
    if (p === "/api/templates" && m === "PUT") {
      const saved = await store.saveTemplates((await body(req, 256 * 1024)).templates);
      await store.audit({ ...who, action: "saved reply templates", detail: `${saved.length}` });
      return json(res, 200, saved);
    }

    // ---- donations (Ko-fi) ----
    if (p === "/api/donations" && m === "GET") {
      const page = Math.max(0, Math.min(1000, Number(url.searchParams.get("page")) || 0));
      const list = await kofi.all();
      return json(res, 200, { on: !!KOFI_TOKEN, total: list.length, more: list.length > (page + 1) * 50, items: list.slice(page * 50, page * 50 + 50) });
    }

    // ---- activity and sessions ----
    if (p === "/api/audit" && m === "GET") return json(res, 200, await store.auditTail(300));
    if (p === "/api/sessions" && m === "GET") return json(res, 200, sessions.list().map((x) => ({ ...x, current: x.key === s.key })));
    if (p === "/api/sessions/revoke" && m === "POST") {
      const { key, all } = await body(req);
      let n = 0;
      if (all) { for (const x of sessions.list()) if (x.key !== s.key && sessions.destroyKey(x.key)) n++; }
      else if (typeof key === "string" && key !== s.key && sessions.destroyKey(key)) n = 1;
      await store.audit({ ...who, action: "signed out other sessions", detail: String(n) });
      return json(res, 200, { ok: true, revoked: n });
    }

    if (p.startsWith("/api/")) return json(res, 404, { error: "Not found." });
    return send(res, 404, "Not found", { "Content-Type": "text/plain" });
  } catch (e) { return fail(res, e); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!AUTH_READY) console.warn("Sign-in isn't configured: set FIREBASE_API_KEY, FIREBASE_PROJECT_ID and ADMIN_EMAILS.");
  const server = http.createServer((req, res) => handle(req, res).catch((e) => { console.error(e); send(res, 500, "Server error"); }));
  server.listen(PORT, HOST, () => console.log(`Keyhitch admin on http://${HOST}:${PORT} (mail ${mail.cfg.enabled ? "on" : "off"}, Ko-fi ${KOFI_TOKEN ? "on" : "off"})`));
  const stop = () => { server.close(); mail.close().finally(() => process.exit(0)); };
  process.on("SIGTERM", stop); process.on("SIGINT", stop);
}
