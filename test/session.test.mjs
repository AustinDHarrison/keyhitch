// Offline end-to-end test of pairing, queries, wrong PIN, and resume, against MockHelper.
import assert from "node:assert/strict";
import { MockHelper } from "./mock-helper.mjs";

const store = {};
let helper, ports = 0;
globalThis.chrome = {
  runtime: {
    lastError: undefined,
    connectNative(name) {
      if (name !== "dev.passbridge.helper") throw new Error("unexpected host " + name);
      ports++;
      const onMsg = [], onDisc = [];
      helper = new MockHelper((m) => setTimeout(() => onMsg.forEach((f) => f(m)), 1));
      const port = {
        onMessage: { addListener: (f) => onMsg.push(f) },
        onDisconnect: { addListener: (f) => onDisc.push(f) },
        postMessage: (m) => helper.onMessage(structuredClone(m)),
        disconnect() {},
        _kill() { onDisc.forEach((f) => f()); },
      };
      globalThis.__port = port;
      return port;
    },
  },
  storage: { session: {
    async get(k) { return { [k]: store[k] }; },
    async set(o) { Object.assign(store, structuredClone(o)); },
    async remove(k) { delete store[k]; },
  } },
};

const { SessionManager } = await import("../src/lib/session.js");
const s = new SessionManager();

assert.equal((await s.ensure()).state, "locked");
await s.requestPin();
assert.equal(s.state, "awaiting-pin");
await assert.rejects(s.submitPin("000000"), /didn't match/);
await s.requestPin();
await s.submitPin(helper.pin);
assert.equal(s.state, "ready");
assert.deepEqual(await s.loginNames("github.com"), [{ username: "octocat", sites: ["github.com"] }]);
assert.deepEqual(await s.loginNames("nope.com"), []);
assert.equal((await s.password("github.com", { username: "octocat", sites: ["github.com"] })).password, "hunter2");
assert.deepEqual((await s.oneTimeCodeAccounts("github.com")).map((e) => e.username), ["octocat", "second", "nocode"]);
assert.deepEqual(await s.oneTimeCodeAccounts("nope.com"), []);
assert.equal((await s.oneTimeCode("github.com", "octocat")).code, "123456");
await assert.rejects(s.oneTimeCode("nope.com"), /No verification code/);
assert.equal((await s.oneTimeCode("github.com", "Second")).code, "654321"); // second account, matched by name
await assert.rejects(s.oneTimeCode("github.com", "nocode"), /Couldn't get the code/); // no fallback to octocat
assert.deepEqual((await s.oneTimeCodesAll("github.com")).codes.map((e) => [e.username, e.code]), [["octocat", "123456"], ["second", "654321"]]);
await assert.rejects(s.oneTimeCode("github.com", "stranger"), /No verification code saved for stranger/);
assert.deepEqual(await s.savePassword("example.com", { username: "new@x.com", password: "pw1" }), { saved: true, updated: false });
assert.equal(helper.saved.at(-1).ACT, 4);
assert.equal(helper.saved.at(-1).NUSR, "new@x.com");
await s.savePassword("github.com", { username: "octocat", password: "new" }, { username: "octocat", password: "hunter2" });
assert.equal(helper.saved.at(-1).ACT, 1);
assert.equal(helper.saved.at(-1).PWD, "hunter2");
assert.ok(store.srpSession?.K, "session cached in storage.session");

// Service worker restart while the same helper is alive: resume without a PIN.
const oldHelper = helper;
const s2 = new SessionManager();
const realConnect = chrome.runtime.connectNative;
chrome.runtime.connectNative = (n) => { const p = realConnect(n); helper.K = oldHelper.K; return p; };
assert.equal((await s2.ensure()).state, "ready", "resumed with cached key");
chrome.runtime.connectNative = realConnect;

// Helper restarted (new process, no key): falls back to locked and clears cache.
const s3 = new SessionManager();
assert.equal((await s3.ensure()).state, "locked");
assert.equal(store.srpSession, undefined);

// Port drop goes offline, next ensure reconnects.
__port._kill();
assert.equal(s3.state, "offline");
assert.equal((await s3.ensure()).state, "locked");

console.log("all session tests passed; ports opened:", ports);
