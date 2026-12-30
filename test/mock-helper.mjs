// A fake Apple helper implementing the server side of the protocol, for offline tests.
import { bigToBytes, bytesToBig, concat, fromBase64, fromHex, mod, modPow, pad, randomBytes, sha256, toBase64, toHex } from "../src/lib/bytes.js";

import { N, g } from "../src/lib/srp.js";
const NB = 384;
const ser = (b) => "0x" + toHex(b);
const de = (s) => fromHex(s);

export class MockHelper {
  pin = String(Math.floor(100000 + Math.random() * 900000));
  sessions = 0;
  constructor(send, { site = "github.com", logins } = {}) {
    this.send = send; this.K = null; this.site = site;
    this.logins = logins ?? [{ username: "octocat", password: "hunter2" }];
  }
  async onMessage(m) {
    if (m.cmd === 14) return this.send({ cmd: 14, capabilities: { secretSessionVersion: 1, shouldUseBase64: false } });
    if (m.cmd === 2 && m.msg.QID === "m0") {
      const p = JSON.parse(new TextDecoder().decode(fromBase64(m.msg.PAKE)));
      this.I = p.TID; this.A = bytesToBig(de(p.A));
      this.salt = bytesToBig(randomBytes(16)); this.b = bytesToBig(randomBytes(32));
      const x = bytesToBig(await sha256(concat(bigToBytes(this.salt), await sha256(`${this.I}:${this.pin}`))));
      this.v = modPow(g, x, N);
      const k = bytesToBig(await sha256(concat(bigToBytes(N), pad(bigToBytes(g), NB))));
      this.B = mod(k * this.v + modPow(g, this.b, N), N);
      return this.send({ cmd: 2, payload: { PAKE: toBase64(new TextEncoder().encode(JSON.stringify({ TID: this.I, MSG: 1, B: ser(bigToBytes(this.B)), s: ser(bigToBytes(this.salt)), PROTO: 1, VER: "1.0" }))) } });
    }
    if (m.cmd === 2 && m.msg.QID === "m2") {
      const p = JSON.parse(new TextDecoder().decode(fromBase64(m.msg.PAKE)));
      const u = bytesToBig(await sha256(concat(pad(bigToBytes(this.A), NB), pad(bigToBytes(this.B), NB))));
      const S = modPow(this.A * modPow(this.v, u, N), this.b, N);
      const K = bytesToBig(await sha256(bigToBytes(S)));
      const [hN, hg, hI] = await Promise.all([sha256(bigToBytes(N)), sha256(pad(bigToBytes(g), NB)), sha256(this.I)]);
      const M = await sha256(concat(hN.map((b, i) => b ^ hg[i]), hI, bigToBytes(this.salt), bigToBytes(this.A), bigToBytes(this.B), bigToBytes(K)));
      const ok = toHex(M) === p.M.replace(/^0x/, "");
      if (ok) { this.K = K; this.sessions++; }
      const HAMK = await sha256(concat(bigToBytes(this.A), M, bigToBytes(K)));
      return this.send({ cmd: 2, payload: { PAKE: toBase64(new TextEncoder().encode(JSON.stringify({ TID: this.I, MSG: 3, ErrCode: ok ? 0 : 1, HAMK: ser(HAMK) }))) } });
    }
    if (m.cmd === 4 || m.cmd === 5 || m.cmd === 6 || m.cmd === 16 || m.cmd === 17) {
      const smsg = JSON.parse(m.payload.SMSG);
      if (!this.K) return this.send({ cmd: m.cmd, payload: { SMSG: { TID: smsg.TID, SDATA: "0x00" } } });
      const key = await crypto.subtle.importKey("raw", bigToBytes(this.K).subarray(0, 16), "AES-GCM", false, ["encrypt", "decrypt"]);
      const raw = de(smsg.SDATA);
      const req = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.subarray(raw.length - 16) }, key, raw.subarray(0, raw.length - 16))));
      if (m.cmd === 6) {
        this.saved = (this.saved ?? []).concat([req]);
        const iv = randomBytes(16);
        const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify({ STATUS: 0 }))));
        return this.send({ cmd: 4, payload: { SMSG: { TID: smsg.TID, SDATA: ser(concat(iv, ct)) } } });
      }
      const otpHost = req.frameURLs ? new URL(req.frameURLs[0]).hostname : null;
      const res = otpHost !== null
        ? (otpHost === this.site
          ? { STATUS: 0, RequiresUserAuthenticationToFill: true, Entries: [
              { username: "octocat", domain: this.site, source: "totp", code: m.cmd === 17 && req.username === "octocat" && req.ACT === 2 ? "123456" : null },
              { username: "second", domain: this.site, source: "totp", code: m.cmd === 17 && req.username === "second" && req.ACT === 2 ? "654321" : null },
              { username: "nocode", domain: this.site, source: "totp", code: null }] }
          : { STATUS: 3 })
        : req.URL === this.site && (m.cmd === 4 || this.logins.some((l) => l.username === req.USR))
        ? { STATUS: 0, Entries: m.cmd === 4 ? this.logins.map((l) => ({ USR: l.username, sites: [this.site] }))
          : this.logins.filter((l) => l.username === req.USR).map((l) => ({ USR: l.username, PWD: l.password, sites: [this.site] })) }
        : { STATUS: 3, Entries: [] };
      const iv = randomBytes(16);
      const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(res))));
      return this.send({ cmd: m.cmd, payload: { SMSG: { TID: smsg.TID, SDATA: ser(concat(iv, ct)) } } });
    }
  }
}
