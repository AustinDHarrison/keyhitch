// Smoke test: routes, headers, path traversal, and donations-off behaviour. Run: npm test
import http from "node:http";
import assert from "node:assert/strict";
delete process.env.STRIPE_SECRET_KEY; delete process.env.STRIPE_PUBLISHABLE_KEY;
const { handle } = await import("../server.js");
const srv = http.createServer(handle).listen(0);
const base = `http://127.0.0.1:${srv.address().port}`;
const get = (p, o) => fetch(base + p, o);

let r = await get("/");
assert.equal(r.status, 200); assert.match(r.headers.get("content-security-policy"), /js\.stripe\.com/);
assert.match(await r.text(), /right in Chrome/);
assert.equal((await get("/donate")).status, 200);
assert.equal((await get("/donate/thanks")).status, 200);
assert.equal((await get("/privacy")).status, 200);
assert.equal((await get("/contact")).status, 200);
r = await get("/api/contact", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"topic":"help"}' });
assert.equal(r.status, 503);
assert.equal((await get("/site.css")).headers.get("content-type"), "text/css; charset=utf-8");
assert.equal((await get("/%2e%2e/server.js")).status, 404);
assert.equal((await get("/../package.json")).status, 404);
assert.equal((await get("/index.html")).status, 404);
r = await get("/api/config"); assert.deepEqual((await r.json()).enabled, false);
r = await get("/api/donate", { method: "POST", headers: { "Content-Type": "application/json" }, body: '{"amount":500}' });
assert.equal(r.status, 503);
r = await get("/api/stripe/webhook", { method: "POST", body: "{}" }); assert.equal(r.status, 503);
assert.equal((await get("/api/donate/status?session_id=nope")).status, 400);
assert.equal((await get("/", { method: "DELETE" })).status, 405);
srv.close(); console.log("site: all checks passed");
