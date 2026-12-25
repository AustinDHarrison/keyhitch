import test from "node:test";
import assert from "node:assert/strict";
import { newer, parseRelease, summarize, fetchLatest } from "../src/lib/updates.js";

test("newer compares dotted versions", () => {
  assert.equal(newer("1.0.1", "1.0.0"), true);
  assert.equal(newer("v1.10.0", "1.9.9"), true);
  assert.equal(newer("1.0", "1.0.0"), false);
  assert.equal(newer("1.0.0", "1.0.0"), false);
  assert.equal(newer("0.9.0", "1.0.0"), false);
  assert.equal(newer("nightly", "1.0.0"), false);
  assert.equal(newer("1.0.0", null), true);
});

const release = (over = {}) => ({
  tag_name: "v1.1.0", html_url: "https://github.com/AustinDHarrison/keyhitch/releases/tag/v1.1.0",
  published_at: "2026-12-18T00:00:00Z",
  assets: [{ name: "keyhitch-1.1.0.zip" }, { name: "Keyhitch-Helper.zip" }, { name: "Keyhitch-Helper.zip.sha256" }],
  ...over,
});

test("parseRelease keeps version, page and whether the Mac app is attached", () => {
  assert.deepEqual(parseRelease(release()), {
    version: "1.1.0", page: "https://github.com/AustinDHarrison/keyhitch/releases/tag/v1.1.0",
    published: "2026-12-18T00:00:00Z", helper: true,
  });
  assert.equal(parseRelease(release({ assets: [] })).helper, false);
  assert.equal(parseRelease(release({ prerelease: true })), null);
  assert.equal(parseRelease(release({ tag_name: "latest" })), null);
  // A page outside the repo is never linked.
  assert.equal(parseRelease(release({ html_url: "https://evil.example/" })).page, "https://github.com/AustinDHarrison/keyhitch/releases/latest");
});

test("summarize: extension states", () => {
  const latest = parseRelease(release());
  const s = (o) => summarize({ extVersion: "1.0.0", store: false, latest, helper: null, ...o }).ext.state;
  assert.equal(s({}), "available");
  assert.equal(s({ store: true }), "waiting");
  assert.equal(s({ store: true, downloaded: "1.1.0" }), "downloaded");
  assert.equal(s({ extVersion: "1.1.0" }), "current");
  assert.equal(s({ latest: null }), "unknown");
});

test("summarize: helper states", () => {
  const latest = parseRelease(release());
  const s = (helper, l = latest) => summarize({ extVersion: "1.0.0", store: true, latest: l, helper }).helper.state;
  assert.equal(s(null), "missing");
  assert.equal(s({ version: null, canUpdate: false }), "old");
  assert.equal(s({ version: "1.0.0", canUpdate: true }), "available");
  assert.equal(s({ version: "1.0.0", canUpdate: false }), "old");
  assert.equal(s({ version: "1.1.0", canUpdate: true }), "current");
  assert.equal(s({ version: "1.0.0", canUpdate: true }, parseRelease(release({ assets: [] }))), "pending");
  assert.equal(s({ version: "1.0.0", canUpdate: true }, null), "unknown");
});

test("summarize: whether an update keeps Accessibility", () => {
  const latest = parseRelease(release());
  const s = (helper) => summarize({ extVersion: "1.0.0", store: true, latest, helper }).helper.keepsAccess;
  assert.equal(s({ version: "1.0.0", canUpdate: true, keepsAccess: true }), true);
  assert.equal(s({ version: "1.0.0", canUpdate: true }), false); // helpers from before Developer ID signing
  assert.equal(s(null), false);
});

test("fetchLatest handles no release and rate limits", async () => {
  const reply = (status, body) => async () => ({ status, ok: status === 200, json: async () => body });
  assert.equal(await fetchLatest(reply(404)), null);
  assert.equal((await fetchLatest(reply(200, release()))).version, "1.1.0");
  await assert.rejects(fetchLatest(reply(403)), /busy/);
});
