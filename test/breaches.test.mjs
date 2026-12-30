import assert from "node:assert/strict";
import { affecting, fetchBreaches, trim } from "../src/lib/breaches.js";

const now = Date.parse("2026-12-30");
const b = (Name, Domain, o = {}) => ({ Name, Title: Name, Domain, BreachDate: "2026-10-01", AddedDate: "2026-11-01T00:00:00Z",
  DataClasses: ["Email addresses", "Passwords"], IsVerified: true, ...o });
const list = trim([b("Shop", "shop.example"), b("Old", "old.example", { AddedDate: "2020-01-01T00:00:00Z" }), b("Mail", "mail.example", { DataClasses: ["Email addresses"] }),
  b("Fake", "fake.example", { IsFabricated: true }), b("Combo", ""), b("Unsure", "u.example", { IsVerified: false })], now);
assert.deepEqual(list.map((x) => x.name), ["Shop"]);
assert.deepEqual(affecting(list, ["www.shop.example", "other.example"], [], now).map((x) => x.name), ["Shop"]);
assert.equal(affecting(list, ["www.shop.example"], ["Shop"], now).length, 0);
assert.equal(affecting(list, ["notshop.example"], [], now).length, 0);
assert.throws(() => trim({}));
// The request is the same for everyone: no site names in it.
let asked;
await fetchBreaches(async (url, opts) => { asked = { url, opts }; return { ok: true, json: async () => [] }; });
assert.equal(asked.url, "https://haveibeenpwned.com/api/v3/breaches");
assert.equal(asked.opts.credentials, "omit");
console.log("breach list tests passed");
