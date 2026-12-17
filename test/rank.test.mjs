import assert from "node:assert/strict";
import { rankLogins, recordUse } from "../src/lib/rank.js";

const you = { username: "you@icloud.com", sites: ["github.com"] };
const work = { username: "work@company.com", sites: ["github.com"] };
const bot = { username: "ci-bot", sites: ["gist.github.com"] };
const all = [you, work, bot];

assert.equal(rankLogins([], { hostname: "github.com" }).top, null);
assert.equal(rankLogins([bot], { hostname: "github.com" }).reason, "only");

// Pin wins over everything.
let r = rankLogins(all, { hostname: "github.com", pinned: "ci-bot", typed: "you@icloud.com", lastUsed: "work@company.com" });
assert.equal(r.top, bot); assert.equal(r.reason, "pinned"); assert.deepEqual(r.rest, [you, work]);

// Typed beats last used; matching ignores case.
r = rankLogins(all, { hostname: "github.com", typed: "WORK@company.com", lastUsed: "you@icloud.com" });
assert.equal(r.top, work); assert.equal(r.reason, "typed");

r = rankLogins(all, { hostname: "github.com", lastUsed: "you@icloud.com" });
assert.equal(r.top, you); assert.equal(r.reason, "last-used");

// A pin for a login that no longer exists is ignored.
r = rankLogins(all, { hostname: "github.com", pinned: "gone", lastUsed: "ci-bot" });
assert.equal(r.top, bot);

// Exact host only decides when it's unique; otherwise no top login.
r = rankLogins([you, bot], { hostname: "gist.github.com" });
assert.equal(r.top, bot); assert.equal(r.reason, "exact-site");
r = rankLogins(all, { hostname: "github.com" });
assert.equal(r.top, null); assert.equal(r.rest.length, 3);

// recordUse keeps 500 newest sites.
let m = {};
for (let i = 0; i < 505; i++) m = recordUse(m, `s${i}.com`, "u", i);
assert.equal(Object.keys(m).length, 500);
assert.ok(!m["s0.com"] && m["s504.com"]);

console.log("rank ok");
