import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { INFO_URL, LIST_URL, candidates, download, listed } from "../src/lib/blocklist.js";

assert.deepEqual(candidates("a.b.evil.example"), ["a.b.evil.example", "b.evil.example", "evil.example"]);
assert.deepEqual(candidates("x.fake.web.app"), ["x.fake.web.app", "fake.web.app"]); // never web.app itself

// Build a list with the real script, then look things up in it.
const dir = mkdtempSync(join(tmpdir(), "keyhitch-list-"));
const script = fileURLToPath(new URL("../scripts/build-phishing-list.mjs", import.meta.url));
const many = Array.from({ length: 3000 }, (_, i) => `site${i}.example`);
writeFileSync(join(dir, "d.txt"), ["www.evil.example", "fake.web.app", "web.app", "popular7.test", "docs.google.com", "bad host", "", "bucket1.s3.amazonaws.com", "amazonaws.com", "203.0.113.9", ...many].join("\n"));
writeFileSync(join(dir, "p.csv"), Array.from({ length: 1500 }, (_, i) => `${i + 1},popular${i}.test`).join("\r\n"));
const build = (min, ...extra) => execFileSync(process.execPath, [script, "d.txt", "p.csv", ...extra], { cwd: dir, env: { ...process.env, MIN_ENTRIES: String(min) }, stdio: "pipe" });
build(100);
const info = JSON.parse(readFileSync(join(dir, "dist-list/phishing-list.json"), "utf8")), bin = new Uint8Array(readFileSync(join(dir, "dist-list/phishing-list.bin")));
assert.equal(info.count, 3004);
for (const h of ["evil.example", "www.evil.example", "login.evil.example", "fake.web.app", "bucket1.s3.amazonaws.com", "203.0.113.9", "site0.example", "site2999.example"]) assert.ok(await listed(bin, h), h);
for (const h of ["example.com", "other.web.app", "web.app", "amazonaws.com", "bucket2.s3.amazonaws.com", "203.0.113.8", "popular7.test", "docs.google.com", "site3000.example"]) assert.ok(!(await listed(bin, h)), h);
assert.ok(!(await listed(new Uint8Array(), "evil.example")));

// Broken inputs leave the old list alone.
assert.throws(() => build(5000), /outside/);
writeFileSync(join(dir, "prev.json"), JSON.stringify({ count: 100000 }));
assert.throws(() => build(100, "prev.json"), /last list had/);

// Downloading: skipped when unchanged, refused when damaged, and the request names no site.
const asked = [];
const serve = (body) => async (url) => { asked.push(url); return { ok: true, json: async () => info, arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) }; };
assert.equal((await download(null, serve(bin))).bytes.length, bin.length);
assert.deepEqual(asked, [INFO_URL, LIST_URL]);
assert.equal((await download(info.sha256, serve(bin))).bytes, undefined);
const bent = bin.slice(); bent[3] ^= 1;
await assert.rejects(download(null, serve(bent)), /whole/);
assert.equal(createHash("sha256").update(bin).digest("hex"), info.sha256);
console.log("phishing list tests passed");
