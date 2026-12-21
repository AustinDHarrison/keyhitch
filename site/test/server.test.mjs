// Smoke test: routes, headers, path traversal, and donations-off behaviour. Run: npm test
import http from "node:http";
import assert from "node:assert/strict";
delete process.env.STRIPE_SECRET_KEY; delete process.env.STRIPE_PUBLISHABLE_KEY; process.env.KOFI_USERNAME = "keyhitch";
const { handle } = await import("../server.js");
const srv = http.createServer(handle).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;
const get = (p, o) => fetch(base + p, o);

let r = await get("/");
assert.equal(r.status, 200); assert.match(r.headers.get("content-security-policy"), /js\.stripe\.com/);
assert.match(await r.text(), /right in Chrome/);
assert.equal((await get("/donate")).status, 200);
assert.equal((await get("/donate/thanks")).status, 200);
r = await get("/privacy"); assert.equal(r.status, 200);
{ // The PDF must be rebuilt (npm run pdf) whenever the policy's version changes.
  const page = await r.text(), v = page.match(/Version ([\d.]+)/)[1];
  assert.match(page, new RegExp(`download="Keyhitch-privacy-policy-v${v.replace(".", "\\.")}\\.pdf"`));
  const pdf = await get("/privacy.pdf"); assert.equal(pdf.headers.get("content-type"), "application/pdf");
  const title = Buffer.from(await pdf.arrayBuffer()).toString("latin1").match(/\/Title \(([^)]*)\)/)?.[1] || "";
  assert.ok(title.endsWith(`version ${v}`), `privacy.pdf is out of date (${title || "no title"}); run npm run pdf`);
}
assert.equal((await get("/contact")).status, 200);
for (const p of ["/download/chrome", "/download/mac"]) {
  r = await get(p); assert.equal(r.status, 200); const t = await r.text();
  assert.match(t, /rel="canonical"/); assert.match(t, /og:image/); assert.match(t, /application\/ld\+json/);
}
r = await get("/download", { redirect: "manual" }); assert.equal(r.status, 301); assert.equal(r.headers.get("location"), "/download/chrome");
assert.match(await (await get("/sitemap.xml")).text(), /keyhitch\.com\/download\/mac/);
assert.equal((await get("/sitemap.xml")).headers.get("content-type"), "application/xml; charset=utf-8");
assert.match(await (await get("/robots.txt")).text(), /Sitemap: https:\/\/keyhitch\.com\/sitemap\.xml/);
assert.equal((await get("/favicon.ico")).status, 200);
assert.equal((await get("/site.webmanifest")).status, 200);
assert.equal((await get("/img/og.png")).headers.get("content-type"), "image/png");
assert.match(await (await get("/donate/thanks")).text(), /noindex/);
r = await get("/no-such-page"); assert.equal(r.status, 404); assert.match(await r.text(), /This page isn/);
assert.equal((await get("/404.html")).status, 404);
assert.equal((await get("/%E0%A4%A")).status, 404);
r = await get("/api/contact", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"topic":"help"}' });
assert.equal(r.status, 503);
assert.equal((await get("/site.css")).headers.get("content-type"), "text/css; charset=utf-8");
assert.equal((await get("/%2e%2e/server.js")).status, 404);
assert.equal((await get("/../package.json")).status, 404);
assert.equal((await get("/index.html")).status, 404);
r = await get("/api/config"); { const c = await r.json(); assert.equal(c.enabled, false); assert.equal(c.kofi, "keyhitch"); }
assert.match((await get("/donate")).headers.get("content-security-policy"), /frame-src [^;]*https:\/\/ko-fi\.com/);
r = await get("/api/donate", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"amount":500}' });
assert.equal(r.status, 503);
r = await get("/api/stripe/webhook", { method: "POST", body: "{}" }); assert.equal(r.status, 503);
assert.equal((await get("/api/donate/status?session_id=nope")).status, 400);
assert.equal((await get("/", { method: "DELETE" })).status, 405);
srv.close(); console.log("site: all checks passed");
