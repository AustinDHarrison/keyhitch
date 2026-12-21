// Checks the security-critical parts: token checks, the admin list, sessions, same-origin rules,
// headers, and how replies are addressed. No network: Google's keys and the mailbox are stubbed. Run: npm test
import http from "node:http";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

Object.assign(process.env, { FIREBASE_API_KEY: "test-key", FIREBASE_PROJECT_ID: "keyhitch-admin", ADMIN_EMAILS: "Owner@Example.com",
  ADMIN_URL: "https://admin.example.com", SITE_URL: "http://127.0.0.1:9", DATA_DIR: mkdtempSync(join(tmpdir(), "kh-admin-")), CERT_HOSTS: "" });
process.env.KOFI_VERIFICATION_TOKEN = "kofi-secret-token";
for (const k of [ "MAIL_ADDRESSES", "IMAP_USER", "SMTP_USER", "CF_API_TOKEN", "ADMIN_ALLOW_IPS", "ADMIN_UIDS"]) delete process.env[k];

const auth = await import("../lib/auth.js");
const { handle } = await import("../server.js");
const { Mail, mailConfig, replySubject, quote } = await import("../lib/mail.js");

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
auth._setCertsForTest({ k1: publicKey });
const now = () => Math.floor(Date.now() / 1000);
function token(over = {}, { key = privateKey, kid = "k1", alg = "RS256" } = {}) {
  const enc = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const claims = { iss: "https://securetoken.google.com/keyhitch-admin", aud: "keyhitch-admin", sub: "uid-1", iat: now(), exp: now() + 3600,
    auth_time: now(), email: "owner@example.com", email_verified: true, firebase: { sign_in_provider: "google.com" }, ...over };
  const head = enc({ alg, kid, typ: "JWT" }), body = enc(claims);
  return `${head}.${body}.${sign("RSA-SHA256", Buffer.from(`${head}.${body}`), key).toString("base64url")}`;
}

// ---- token verification ----
const v = (t) => auth.verifyIdToken(t, { projectId: "keyhitch-admin" });
assert.equal((await v(token())).email, "owner@example.com");
for (const [why, t, msg] of [
  ["wrong key", token({}, { key: other.privateKey }), /bad signature/],
  ["unknown kid", token({}, { kid: "nope" }), /unknown signing key/],
  ["alg none", token({}, { alg: "none" }), /wrong algorithm/],
  ["audience", token({ aud: "someone-else" }), /audience/],
  ["issuer", token({ iss: "https://securetoken.google.com/someone-else" }), /issuer/],
  ["expired", token({ exp: now() - 3600 }), /expired/],
  ["old sign-in", token({ auth_time: now() - 3600 }), /too old/],
  ["no subject", token({ sub: "" }), /subject/],
  ["garbage", "a.b.c", /malformed/],
]) await assert.rejects(v(t), msg, why);

// ---- admin list ----
const A = { emails: ["owner@example.com"], uids: [], providers: ["google.com"] };
assert.ok(auth.isAdmin({ email: "Owner@example.com", email_verified: true, sub: "u", firebase: { sign_in_provider: "google.com" } }, A));
assert.ok(!auth.isAdmin({ email: "owner@example.com", email_verified: false, sub: "u", firebase: { sign_in_provider: "google.com" } }, A));
assert.ok(!auth.isAdmin({ email: "stranger@example.com", email_verified: true, sub: "u", firebase: { sign_in_provider: "google.com" } }, A));
assert.ok(!auth.isAdmin({ email: "owner@example.com", email_verified: true, sub: "u", firebase: { sign_in_provider: "password" } }, A));
assert.ok(!auth.isAdmin({ email: "owner@example.com", email_verified: true, sub: "u", firebase: { sign_in_provider: "google.com" } }, { ...A, uids: ["other"] }));

// ---- sessions expire ----
{
  const s = new auth.Sessions({ idleMs: 50, maxMs: 1000 });
  const id = s.create({ email: "a", uid: "b", ip: "", ua: "" });
  assert.ok(s.get(id)); assert.equal(s.get(id + "x"), null);
  await new Promise((r) => setTimeout(r, 80)); assert.equal(s.get(id), null, "idle session ends");
}

// ---- HTTP ----
const srv = http.createServer(handle).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;
const H = { "X-Keyhitch-Admin": "1", Origin: "https://admin.example.com", "Content-Type": "application/json" };
const req = (p, o = {}) => fetch(base + p, { redirect: "manual", ...o });

let r = await req("/");
assert.equal(r.status, 302); assert.equal(r.headers.get("location"), "/login");
r = await req("/api/me"); assert.equal(r.status, 401);
r = await req("/app.js"); assert.equal(r.status, 302, "the app's code isn't served before sign-in");
r = await req("/login"); assert.equal(r.status, 200);
assert.match(r.headers.get("content-security-policy"), /identitytoolkit\.googleapis\.com/);
assert.equal(r.headers.get("x-frame-options"), "DENY"); assert.match(r.headers.get("x-robots-tag"), /noindex/);
assert.match(r.headers.get("strict-transport-security"), /max-age/);
assert.equal((await req("/vendor/firebase-auth.js")).status, 200);
assert.equal((await req("/fonts/plex-sans.woff2")).status, 200);
assert.equal((await req("/fonts/..%2f..%2fserver.js")).status, 302, "no traversal through fonts");
assert.equal((await (await req("/api/auth/config")).json()).firebase.projectId, "keyhitch-admin");

const login = (t, headers = H) => req("/api/auth/session", { method: "POST", headers, body: JSON.stringify({ idToken: t }) });
assert.equal((await login(token(), { ...H, Origin: "https://evil.example" })).status, 403, "cross-origin sign-in refused");
assert.equal((await login(token(), { "Content-Type": "application/json" })).status, 403, "missing header refused");
assert.equal((await login(token({ email: "stranger@example.com" }))).status, 403);
assert.equal((await login(token({ aud: "x" }))).status, 401);
r = await login(token());
assert.equal(r.status, 200);
const setCookie = r.headers.get("set-cookie");
assert.match(setCookie, /^__Host-kh_admin=[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Strict/);
const cookie = setCookie.split(";")[0];
const C = { ...H, Cookie: cookie };

r = await req("/api/me", { headers: { Cookie: cookie } });
assert.equal(r.status, 200); assert.equal((await r.json()).email, "owner@example.com");
assert.equal((await req("/", { headers: { Cookie: cookie } })).status, 200);
assert.equal((await req("/login", { headers: { Cookie: cookie } })).status, 302);
assert.equal((await req("/api/mail/list", { headers: { Cookie: cookie } })).status, 503, "mail off without settings");
assert.equal((await req("/api/store-stats", { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" }, body: "{}" })).status, 403, "POST needs the header");
{ // Ko-fi webhook
  const hook = (d) => req("/api/kofi/webhook", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ data: JSON.stringify(d) }).toString() });
  const pay = { verification_token: "kofi-secret-token", message_id: "m1", kofi_transaction_id: "t1", timestamp: new Date().toISOString(), type: "Donation",
    from_name: "Sam", message: "Thanks!", amount: "3.00", currency: "GBP", email: "sam@example.com", is_public: true };
  assert.equal((await hook({ ...pay, verification_token: "wrong" })).status, 401);
  assert.equal((await hook({ ...pay, amount: "-1" })).status, 400);
  assert.equal((await hook(pay)).status, 200);
  assert.equal((await hook(pay)).status, 200, "a retry is accepted");
  const list = await (await req("/api/donations", { headers: { Cookie: cookie } })).json();
  assert.equal(list.total, 1, "and stored once");
  assert.deepEqual([list.items[0].amount, list.items[0].currency, list.items[0].name, list.items[0].email], [300, "gbp", "Sam", undefined], "email dropped by default");
  const { thanksEmail } = await import("../lib/thanks.js");
  const te = thanksEmail("https://keyhitch.com", { name: "<b>Sam</b> Carter", amount: 300, currency: "gbp" });
  assert.match(te.text, /^Thank you, <b>Sam<\/b>\./); assert.ok(!te.html.includes("<b>Sam"), "names are escaped in the HTML");
  assert.match(te.html, /Ko-fi sends your receipt/);
  const { Kofi } = await import("../lib/kofi.js");
  const st = await new Kofi(join(process.env.DATA_DIR, "kofi.jsonl")).stats({ days: 7 });
  assert.equal(st.totals.gbp, 300); assert.equal(st.series.at(-1).amount, 300);
  assert.equal((await req("/api/donations")).status, 401, "the list needs a session");
}
r = await req("/api/templates", { method: "PUT", headers: C, body: JSON.stringify({ templates: [{ name: "Hi", body: "Hello {name}" }, { name: "", body: "x" }] }) });
assert.deepEqual(await r.json(), [{ name: "Hi", body: "Hello {name}" }]);
r = await req("/api/store-stats", { method: "POST", headers: C, body: JSON.stringify({ weeklyUsers: "1,204", installs: "" }) });
assert.deepEqual((await r.json())[0].weeklyUsers, 1204);
assert.equal((await req("/api/store-stats", { method: "POST", headers: C, body: JSON.stringify({ weeklyUsers: "lots" }) })).status, 400);
{
  const { installCounts } = await import("../lib/stats.js");
  const c = installCounts([{ assets: [{ name: "Keyhitch-Helper.dmg", downloads: 3 }, { name: "Keyhitch-Helper.zip", downloads: 4 }, { name: "Keyhitch-Helper.zip.sha256", downloads: 4 }, { name: "keyhitch-1.1.0.zip", downloads: 7 }] },
    { assets: [{ name: "Passbridge-Helper.zip", downloads: 5 }, { name: "Passbridge-Helper.zip.sha256", downloads: 2 }, { name: "passbridge-1.0.1.zip.sha256", downloads: 9 }] }]);
  assert.deepEqual(c, { helper: { dmg: 3, zip: 9, updates: 6, installs: 6 }, extensionZip: 7 });
}
r = await req("/api/audit", { headers: { Cookie: cookie } });
const log = await r.json();
assert.ok(log.some((e) => e.action === "signed in" && e.email === "owner@example.com"));
assert.ok(log.some((e) => e.action === "sign-in refused" && e.detail === "not an admin"));
assert.equal((await (await req("/api/sessions", { headers: { Cookie: cookie } })).json()).length, 1);

assert.equal((await req("/api/auth/logout", { method: "POST", headers: C })).status, 200);
assert.equal((await req("/api/me", { headers: { Cookie: cookie } })).status, 401, "signed out means signed out");

// ---- reply addressing (mailbox stubbed) ----
assert.equal(replySubject("Hello"), "Re: Hello"); assert.equal(replySubject("RE: Hello"), "RE: Hello");
assert.match(quote("a\nb", { name: "Sam", address: "s@x.com" }, "2026-12-20T10:00:00Z"), /Sam <s@x\.com> wrote:\n> a\n> b$/);
{
  const cfg = mailConfig({ MAIL_ADDRESSES: "hello@keyhitch.com, privacy@keyhitch.com", IMAP_USER: "me@icloud.com", IMAP_PASS: "x" });
  assert.ok(cfg.enabled);
  const m = new Mail(cfg);
  assert.ok(m.ours("inbox", { from: [], to: [{ address: "hello@keyhitch.com" }], cc: [] }));
  assert.ok(!m.ours("inbox", { from: [], to: [{ address: "me@icloud.com" }], cc: [] }), "personal mail stays hidden");
  assert.ok(m.ours("sent", { from: [{ address: "privacy@keyhitch.com" }], to: [], cc: [] }));
  assert.deepEqual(m.searchQuery("inbox", "hello@keyhitch.com"), { or: [{ to: "hello@keyhitch.com" }, { cc: "hello@keyhitch.com" }] });
  let sent;
  m.read = async () => ({ from: [{ name: "Sam", address: "sam@example.com" }], replyTo: [], to: [{ name: "", address: "privacy@keyhitch.com" }],
    cc: [{ name: "", address: "friend@example.com" }, { name: "", address: "hello@keyhitch.com" }], subject: "Data request", date: "2026-12-20T10:00:00Z",
    messageId: "<abc@example.com>", text: "Please delete my data", _parsed: { references: "<root@example.com>" } });
  m.send = async (x) => { sent = x; };
  m.withBox = async () => {};
  await m.reply("inbox", 5, { text: "Done." });
  assert.equal(sent.from, "privacy@keyhitch.com", "replies from the address it was sent to");
  assert.deepEqual(sent.to.map((a) => a.address), ["sam@example.com"]); assert.deepEqual(sent.cc, []);
  assert.equal(sent.subject, "Re: Data request"); assert.equal(sent.inReplyTo, "<abc@example.com>");
  assert.deepEqual(sent.references, ["<root@example.com>", "<abc@example.com>"]);
  assert.match(sent.text, /^Done\.\n\nOn .* Sam <sam@example\.com> wrote:\n> Please delete my data$/);
  await m.reply("inbox", 5, { text: "Done.", all: true });
  assert.deepEqual(sent.cc.map((a) => a.address), ["friend@example.com"], "reply all never copies our own addresses");
  assert.throws(() => m.checkFrom("someone@gmail.com"), /Keyhitch addresses/);
}
{ // domain entries
  const m = new Mail(mailConfig({ MAIL_ADDRESSES: "hello@keyhitch.com,@keyhitch.com", IMAP_USER: "u", IMAP_PASS: "p" }));
  assert.deepEqual(m.cfg.domains, ["@keyhitch.com"]);
  assert.ok(m.ours("inbox", { from: [], to: [{ address: "austin@keyhitch.com" }], cc: [] }));
  assert.ok(!m.ours("inbox", { from: [], to: [{ address: "austin@keyhitch.com.evil.io" }], cc: [] }));
  assert.deepEqual(m.searchQuery("inbox"), { or: [{ to: "@keyhitch.com" }, { cc: "@keyhitch.com" }] });
  assert.equal(m.checkFrom("austin@keyhitch.com"), "austin@keyhitch.com");
}

srv.close();
console.log("admin tests passed");
