// SRP-6a client (RFC 5054 3072-bit group, SHA-256) as spoken by Apple's helper.
// The helper shows a 6-digit PIN; that PIN is the SRP "password" for one handshake.

import {
  bigToBytes, bytesToBig, concat, fromBase64, fromHex, mod, modPow, pad,
  randomBytes, sha256, toBase64, toHex, equalBytes,
} from "./bytes.js";

export const N = BigInt("0x" + `
  FFFFFFFF FFFFFFFF C90FDAA2 2168C234 C4C6628B 80DC1CD1 29024E08
  8A67CC74 020BBEA6 3B139B22 514A0879 8E3404DD EF9519B3 CD3A431B
  302B0A6D F25F1437 4FE1356D 6D51C245 E485B576 625E7EC6 F44C42E9
  A637ED6B 0BFF5CB6 F406B7ED EE386BFB 5A899FA5 AE9F2411 7C4B1FE6
  49286651 ECE45B3D C2007CB8 A163BF05 98DA4836 1C55D39A 69163FA8
  FD24CF5F 83655D23 DCA3AD96 1C62F356 208552BB 9ED52907 7096966D
  670C354E 4ABC9804 F1746C08 CA18217C 32905E46 2E36CE3B E39E772C
  180E8603 9B2783A2 EC07A28F B5C55DF0 6F4C52C9 DE2BCBF6 95581718
  3995497C EA956AE5 15D22618 98FA0510 15728E5A 8AAAC42D AD33170D
  04507A33 A85521AB DF1CBA64 ECFB8504 58DBEF0A 8AEA7157 5D060C7D
  B3970F85 A6E1E4C7 ABF5AE8C DB0933D7 1E8C94E0 4A25619D CEE3D226
  1AD2EE6B F12FFA06 D98A0864 D8760273 3EC86A64 521F2B18 177B200C
  BBE11757 7A615D6C 770988C0 BAD946E2 08E24FA0 74E5AB31 43DB5BFC
  E0FD108E 4B82D120 A93AD2CA FFFFFFFF FFFFFFFF`.replace(/[^0-9A-F]/g, ""));
const N_BYTES = 3072 / 8;
export const g = 5n;

export class SRPSession {
  /**
   * @param {object} o
   * @param {boolean} o.base64  helper capability "shouldUseBase64"
   */
  constructor({ base64, username, a, B, salt, K }) {
    this.base64 = !!base64;
    this.username = username ?? this.serialize(randomBytes(16)); // I (sent as TID)
    this.a = a ?? bytesToBig(randomBytes(32));
    this.B = B; this.salt = salt; this.K = K;
    this._aesKey = null;
  }

  get A() { return modPow(g, this.a, N); }
  get hasKey() { return this.K !== undefined; }

  serialize(bytes, prefix = true) {
    return this.base64 ? toBase64(bytes) : (prefix ? "0x" : "") + toHex(bytes);
  }
  deserialize(s) { return this.base64 ? fromBase64(s) : fromHex(s); }

  setServerHello(B, salt) {
    if (mod(B, N) === 0n) throw new Error("Invalid server hello: bad public key");
    this.B = B; this.salt = salt; this.K = undefined; this._aesKey = null;
  }

  async deriveKey(pin) {
    if (this.B === undefined || this.salt === undefined) throw new Error("No server hello yet");
    const [u, k, x] = (await Promise.all([
      sha256(concat(pad(bigToBytes(this.A), N_BYTES), pad(bigToBytes(this.B), N_BYTES))),
      sha256(concat(bigToBytes(N), pad(bigToBytes(g), N_BYTES))),
      sha256(`${this.username}:${pin}`).then((h) => sha256(concat(bigToBytes(this.salt), h))),
    ])).map(bytesToBig);
    const S = modPow(mod(this.B - k * modPow(g, x, N), N), this.a + u * x, N);
    this.K = bytesToBig(await sha256(bigToBytes(S)));
    this._aesKey = null;
  }

  async computeM() {
    const [hN, hg, hI] = await Promise.all([
      sha256(bigToBytes(N)), sha256(pad(bigToBytes(g), N_BYTES)), sha256(this.username),
    ]);
    return sha256(concat(
      hN.map((b, i) => b ^ hg[i]), hI, bigToBytes(this.salt),
      bigToBytes(this.A), bigToBytes(this.B), bigToBytes(this.K),
    ));
  }

  async verifyHAMK(M, hamkBytes) {
    const expected = await sha256(concat(bigToBytes(this.A), M, bigToBytes(this.K)));
    // Compare as integers (the helper may drop leading zero bytes).
    return equalBytes(bigToBytes(bytesToBig(expected)), bigToBytes(bytesToBig(hamkBytes)));
  }

  async aesKey() {
    if (!this.hasKey) throw new Error("No session key");
    this._aesKey ??= await crypto.subtle.importKey(
      "raw", bigToBytes(this.K).subarray(0, 16), "AES-GCM", false, ["encrypt", "decrypt"]);
    return this._aesKey;
  }

  // Wire format quirk (mirrors working implementations): requests are ciphertext||IV,
  // responses are IV||ciphertext.
  async encrypt(obj) {
    const iv = randomBytes(16);
    const ct = new Uint8Array(await crypto.subtle.encrypt(
      { name: "AES-GCM", iv }, await this.aesKey(), new TextEncoder().encode(JSON.stringify(obj))));
    return concat(ct, iv);
  }

  async decrypt(bytes) {
    const pt = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(0, 16) }, await this.aesKey(), bytes.subarray(16));
    return JSON.parse(new TextDecoder().decode(pt));
  }

  // For chrome.storage.session (memory-only, cleared when the browser quits).
  toJSON() {
    const h = (n) => (n === undefined ? undefined : n.toString(16));
    return { base64: this.base64, username: this.username, a: h(this.a), B: h(this.B), salt: h(this.salt), K: h(this.K) };
  }
  static fromJSON(j) {
    const b = (s) => (s === undefined ? undefined : BigInt("0x" + s));
    return new SRPSession({ base64: j.base64, username: j.username, a: b(j.a), B: b(j.B), salt: b(j.salt), K: b(j.K) });
  }
}
