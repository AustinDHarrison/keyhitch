import assert from "node:assert/strict";
import { decodeLabel, lookalike, oneSlip, pastedFrom, sameOwner, splitHost } from "../src/lib/lookalike.js";

const flagged = (host, like, reason, known) => assert.deepEqual(lookalike(host, known), { like, reason }, host);
const fine = (host, known) => assert.equal(lookalike(host, known), null, host);

// Disguised letters, including other alphabets (Cyrillic а in "pаypal").
flagged("paypa1.com", "paypal.com", "letters");
flagged("www.rnicrosoft.com", "microsoft.com", "letters");
flagged(new URL("https://pаypal.com").hostname, "paypal.com", "letters");
flagged(new URL("https://аррӏе.com").hostname, "apple.com", "letters");
flagged("g00gle-login.com", "google.com", "letters");
// One letter off.
flagged("payppal.com", "paypal.com", "spelling");
flagged("gogole.com", "google.com", "spelling");
// The real address in front of another one.
flagged("paypal.com.account-check.ru", "paypal.com", "inside");
flagged("www.apple.com.signin.example.co.uk", "apple.com", "inside");
flagged("paypal-com-check.top", "paypal.com", "inside");
// Brand plus a bait word, also on free hosting.
flagged("paypal-login.com", "paypal.com", "added");
flagged("secure-coinbase.pages.dev", "coinbase.com", "added");
flagged("amazonverification.net", "amazon.com", "added");

// Real sites, including the brands' own other addresses.
for (const h of ["paypal.com", "www.paypal.com", "login.microsoftonline.com", "accounts.google.com", "amazon.co.uk",
  "google.com.br", "team.cloudflareaccess.com", "cloud.com", "pcloud.com", "paypay.ne.jp", "discovery.com", "discover.com", "reddit.com",
  "apple-orchard.com", "chase.org", "slack.example.com", "paypal.example.com", "user.github.io", "münchen.de",
  "example.com", "login.microsoft.com.mcas.ms", "www.paypal.com.proxy.lib.example.edu", "localhost", "127.0.0.1"]) fine(h);

// Sites you use are protected too, and never flagged themselves.
flagged("mybankk.com", "mybank.com", "spelling", ["www.mybank.com"]);
flagged("rnybank.com", "mybank.com", "letters", ["mybank.com"]);
fine("mybankk.com");
fine("paypal-login.com", ["paypal-login.com"]);
fine("mybank-login.com", ["mybank.com"]); // bait words only count for well-known brands

assert.equal(decodeLabel("xn--mnchen-3ya"), "münchen");
assert.equal(decodeLabel("xn--!!"), "xn--!!");
assert.equal(splitHost("a.b.example.co.uk").site, "example.co.uk");
assert.equal(splitHost("me.github.io").site, "me.github.io");
assert.ok(oneSlip("abcd", "abdc") && oneSlip("abcd", "abc") && !oneSlip("abcd", "abcd") && !oneSlip("abcd", "dcba"));

assert.ok(sameOwner("mail.google.com", "youtube.com") && sameOwner("amazon.com", "www.amazon.de"));
assert.ok(!sameOwner("amazon.com", "amazon.top") && !sameOwner("a.github.io", "b.github.io"));
const recs = [{ hostname: "www.github.com", fp: "aa" }, { hostname: "amazon.com", fp: "bb" }, { hostname: "shop.example", fp: null }];
assert.equal(pastedFrom(recs, "aa", "evil.example"), "github.com");
assert.equal(pastedFrom(recs, "aa", "gist.github.com"), null);
assert.equal(pastedFrom(recs, "bb", "amazon.co.uk"), null);
assert.equal(pastedFrom(recs, "cc", "evil.example"), null);
assert.equal(pastedFrom([...recs, { hostname: "evil.example", fp: "aa" }], "aa", "evil.example"), null); // reused, but known here
console.log("lookalike tests passed");
