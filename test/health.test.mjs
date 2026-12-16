import assert from "node:assert/strict";
import { strength, breachCount, sha1Hex, fingerprint, summarize } from "../src/lib/health.js";

assert.equal(strength("password1").weak, true);
assert.ok(strength("password1").reasons.includes("common"));
assert.ok(strength("abc").reasons.includes("short"));
assert.ok(strength("qwertyuiopzx").reasons.includes("pattern"));
assert.equal(strength("Xk3mPq-9vRtZw2-LcN8yH").weak, false);
assert.equal(strength("correct-Horse-battery-7").weak, false);

// k-anonymity: only the 5-char prefix is requested.
assert.equal(await sha1Hex("password"), "5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8");
let asked;
const fakeFetch = async (url, opts) => {
  asked = { url, opts };
  return { ok: true, text: async () => "0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:3861493\r\nFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF:0" };
};
assert.equal(await breachCount("password", fakeFetch), 3861493);
assert.equal(asked.url, "https://api.pwnedpasswords.com/range/5BAA6");
assert.equal(asked.opts.headers["Add-Padding"], "true");
assert.equal(await breachCount("not-in-list", fakeFetch), 0);

const key = new Uint8Array(32).fill(7);
const a = await fingerprint(key, "hunter2"), b = await fingerprint(key, "hunter2"), c = await fingerprint(key, "other");
assert.equal(a, b); assert.notEqual(a, c); assert.equal(a.length, 8);

const s = summarize([
  { hostname: "a.com", username: "u", fp: a, weak: false, breached: 0 },
  { hostname: "b.com", username: "u", fp: a, weak: false, breached: 0 },
  { hostname: "c.com", username: "u", fp: c, weak: false, breached: 0 },
  { hostname: "d.com", username: "u", fp: "x", weak: true, reasons: ["short"], breached: 5 },
]);
assert.deepEqual(s.map((r) => r.hostname), ["d.com", "a.com", "b.com"]);
assert.deepEqual(s[1].reusedOn, ["b.com"]);
console.log("health tests passed");
