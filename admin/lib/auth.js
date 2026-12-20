// Sign-in for admin.keyhitch.com.
//
// The browser signs in with Firebase Authentication (Google) and sends us the Firebase ID token once.
// We check that token ourselves against Google's published signing certificates (no service account
// needed), then require the email to be on ADMIN_EMAILS. If it passes, we hand out our own session
// cookie and the browser forgets the Firebase token. Sessions live in memory: a restart signs everyone out.
import { createPublicKey, createHash, randomBytes, verify as rsaVerify } from "node:crypto";

const CERTS_URL = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
let certs = { keys: {}, until: 0 };

async function signingKeys(fetchImpl = fetch) {
  if (Date.now() < certs.until && Object.keys(certs.keys).length) return certs.keys;
  const r = await fetchImpl(CERTS_URL, { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`certificate fetch failed (${r.status})`);
  const maxAge = Number(/max-age=(\d+)/.exec(r.headers.get("cache-control") || "")?.[1] || 3600);
  const keys = {};
  for (const [kid, pem] of Object.entries(await r.json())) keys[kid] = createPublicKey(pem);
  certs = { keys, until: Date.now() + Math.min(maxAge, 6 * 3600) * 1000 };
  return keys;
}
export function _setCertsForTest(keys) { certs = { keys, until: Date.now() + 3600e3 }; }

const b64json = (s) => JSON.parse(Buffer.from(s, "base64url").toString("utf8"));

// Returns the token's claims, or throws with a short reason. Follows Firebase's documented checks:
// RS256, a current Google key id, aud = project id, iss = securetoken.google.com/<project>, exp in the
// future, iat and auth_time in the past, and a non-empty sub.
export async function verifyIdToken(token, { projectId, maxAuthAgeSec = 300, now = Date.now() / 1000, fetchImpl } = {}) {
  if (!projectId) throw new Error("no Firebase project configured");
  const parts = String(token || "").split(".");
  if (parts.length !== 3 || token.length > 4096) throw new Error("malformed token");
  let header, claims;
  try { header = b64json(parts[0]); claims = b64json(parts[1]); } catch { throw new Error("malformed token"); }
  if (header.alg !== "RS256" || typeof header.kid !== "string") throw new Error("wrong algorithm");
  const key = (await signingKeys(fetchImpl))[header.kid];
  if (!key) throw new Error("unknown signing key");
  const ok = rsaVerify("RSA-SHA256", Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], "base64url"));
  if (!ok) throw new Error("bad signature");
  const skew = 60;
  if (claims.aud !== projectId) throw new Error("wrong audience");
  if (claims.iss !== `https://securetoken.google.com/${projectId}`) throw new Error("wrong issuer");
  if (!(claims.exp > now - skew)) throw new Error("expired");
  if (!(claims.iat <= now + skew)) throw new Error("issued in the future");
  if (!(claims.auth_time <= now + skew)) throw new Error("bad auth time");
  if (now - claims.auth_time > maxAuthAgeSec) throw new Error("sign-in is too old, sign in again");
  if (typeof claims.sub !== "string" || !claims.sub || claims.sub.length > 128) throw new Error("no subject");
  return claims;
}

// Decides whether verified claims belong to an admin. Email must be verified and on the list;
// if ADMIN_UIDS is set, the Firebase uid must match too (so a re-created account with the same email can't get in).
export function isAdmin(claims, { emails, uids, providers }) {
  const email = String(claims.email || "").toLowerCase();
  if (!claims.email_verified || !emails.includes(email)) return false;
  if (uids.length && !uids.includes(claims.sub)) return false;
  const provider = claims.firebase?.sign_in_provider;
  if (providers.length && !providers.includes(provider)) return false;
  return true;
}

// ---- sessions ----

const hash = (id) => createHash("sha256").update(id).digest("hex");

export class Sessions {
  constructor({ idleMs = 30 * 60e3, maxMs = 12 * 3600e3 } = {}) { this.map = new Map(); this.idleMs = idleMs; this.maxMs = maxMs; }
  create({ email, uid, ip, ua }) {
    const id = randomBytes(32).toString("base64url");
    const now = Date.now();
    this.map.set(hash(id), { key: hash(id).slice(0, 12), email, uid, ip, ua: String(ua || "").slice(0, 200), created: now, seen: now });
    this.sweep();
    return id;
  }
  get(id) {
    if (typeof id !== "string" || id.length < 40 || id.length > 60) return null;
    const h = hash(id), s = this.map.get(h);
    if (!s) return null;
    const now = Date.now();
    if (now - s.seen > this.idleMs || now - s.created > this.maxMs) { this.map.delete(h); return null; }
    s.seen = now;
    return s;
  }
  destroy(id) { if (typeof id === "string") this.map.delete(hash(id)); }
  destroyKey(key) { for (const [h, s] of this.map) if (s.key === key) { this.map.delete(h); return true; } return false; }
  list() { this.sweep(); return [...this.map.values()].map(({ key, email, ip, ua, created, seen }) => ({ key, email, ip, ua, created, seen })); }
  sweep() {
    const now = Date.now();
    for (const [h, s] of this.map) if (now - s.seen > this.idleMs || now - s.created > this.maxMs) this.map.delete(h);
  }
}

export function parseCookies(header) {
  const out = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
