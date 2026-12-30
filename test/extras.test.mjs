import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fits, fromRules, fromWords, parseRules, ruleFor } from "../src/lib/passwords.js";
import { parseSetup } from "../src/lib/otpauth.js";
import { recordProvider } from "../src/lib/signin.js";
const data = (f) => JSON.parse(readFileSync(new URL(`../src/data/${f}`, import.meta.url), "utf8"));

test("password rules: parsing", () => {
  const r = parseRules("minlength: 8; maxlength: 20; required: lower, upper; required: digit; allowed: [-_,;]; max-consecutive: 2;");
  assert.equal(r.min, 8); assert.equal(r.max, 20); assert.equal(r.consecutive, 2);
  assert.equal(r.required.length, 2);
  assert.equal(r.allowed, "-_,;");
  assert.ok(parseRules("required: []];").required[0].includes("]"));
  assert.deepEqual(parseRules("rubbish"), { min: 0, max: 0, consecutive: 0, required: [], allowed: "" });
});

test("password rules: every rule on Apple's list gives a password that fits", () => {
  const rules = data("password-rules.json");
  for (const [site, text] of Object.entries(rules)) {
    const r = parseRules(text);
    for (let i = 0; i < 20; i++) {
      const pw = fromRules(r);
      assert.ok(pw && fits(pw, r), `${site}: ${pw} for ${text}`);
    }
  }
});

test("password rules: closest parent domain wins", () => {
  assert.equal(ruleFor({ "a.com": "x", "b.a.com": "y" }, "c.b.a.com"), "y");
  assert.equal(ruleFor({ "a.com": "x" }, "nota.com"), null);
  assert.equal(ruleFor({}, "constructor.com"), null);
});

test("word passwords have five words, a capital and a digit", () => {
  const words = readFileSync(new URL("../src/data/words.txt", import.meta.url), "utf8").trim().split("\n").filter((w) => !w.includes("-"));
  const pw = fromWords(words);
  assert.equal(pw.split("-").length, 5);
  assert.match(pw, /[A-Z]/); assert.match(pw, /\d/);
});

test("QR setup links", () => {
  const s = parseSetup("otpauth://totp/Example:me%40example.com?secret=jbsw%20y3dpehpk3pxp&issuer=Example&digits=6&evil=1");
  assert.equal(s.issuer, "Example"); assert.equal(s.account, "me@example.com"); assert.equal(s.secret, "JBSWY3DPEHPK3PXP");
  assert.ok(s.link.startsWith("apple-otpauth://totp/Example:me%40example.com?secret=JBSWY3DPEHPK3PXP"));
  assert.ok(!s.link.includes("evil"));
  assert.throws(() => parseSetup("https://example.com"), /isn't for verification/);
  assert.throws(() => parseSetup("otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP"), /doesn't support/);
  assert.throws(() => parseSetup("otpauth-migration://offline?data=abc"), /Google Authenticator/);
  assert.throws(() => parseSetup("otpauth://totp/x?secret=1"), /no usable/);
});

test("sign-in memory keeps the newest 500 sites", () => {
  let m = {};
  for (let i = 0; i < 510; i++) m = recordProvider(m, `s${i}.com`, "Google", i);
  assert.equal(Object.keys(m).length, 500);
  assert.ok(!m["s0.com"] && m["s509.com"]);
});

test("shipped site lists are sane", () => {
  const o = data("sign-in-options.json");
  assert.equal(o["github.com"].c, 1); assert.equal(o["github.com"].p, 1);
  for (const [d, v] of Object.entries(o)) { assert.match(d, /^[a-z0-9.-]+$/); if (v.d) assert.match(v.d, /^https:\/\//); }
  const g = data("shared-sites.json");
  assert.equal(g["envato.com"], g["themeforest.net"]);
});
