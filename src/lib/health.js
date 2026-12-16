// Password health: weak, reused and breached passwords.
//
// Nothing here stores a password. Each login gets a record with:
//  - weak: reasons from a local strength check
//  - breached: how many times Have I Been Pwned has seen the password. Only the first 5 hex
//    characters of its SHA-1 leave the machine (k-anonymity), with padding on the response.
//  - fp: a 32-bit fingerprint (truncated HMAC with a random per-install key) used to spot reuse.
//    32 bits is enough to tell your own few hundred passwords apart but far too short to test
//    guesses against: millions of other passwords share every fingerprint.

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

// A short list of the most common passwords and password stems.
const COMMON = new Set(("123456 123456789 12345678 password qwerty 12345 1234567 111111 123123 1234567890 " +
  "000000 abc123 password1 iloveyou 1q2w3e4r qwerty123 admin letmein welcome monkey dragon football " +
  "baseball sunshine princess master shadow superman trustno1 hello michael charlie login passw0rd " +
  "starwars whatever freedom qazwsx zaq12wsx asdfgh asdfghjkl 654321 666666 121212 7777777 secret " +
  "changeme summer winter spring autumn liverpool arsenal chelsea google apple iphone samsung").split(" "));

const SEQS = ["abcdefghijklmnopqrstuvwxyz", "qwertyuiopasdfghjklzxcvbnm", "01234567890"];
function hasRun(pw, len = 4) {
  const s = pw.toLowerCase();
  for (let i = 0; i + len <= s.length; i++) {
    const part = s.slice(i, i + len);
    if (/^(.)\1+$/.test(part)) return true;
    const rev = [...part].reverse().join("");
    if (SEQS.some((q) => q.includes(part) || q.includes(rev))) return true;
  }
  return false;
}

// Apple's generated format (xxxxxx-xxxxxx-xxxxxx) is strong by construction.
const APPLE_GENERATED = /^[A-Za-z0-9]{6}-[A-Za-z0-9]{6}-[A-Za-z0-9]{6}$/;

export function strength(password) {
  const pw = String(password ?? "");
  if (APPLE_GENERATED.test(pw)) return { weak: false, reasons: [] };
  const reasons = [];
  const stem = pw.toLowerCase().replace(/[\d!@#$%^&*?._-]+$/, "");
  if (COMMON.has(pw.toLowerCase()) || COMMON.has(stem)) reasons.push("common");
  if (pw.length < 10) reasons.push("short");
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (pw.length < 16 && classes <= 1) reasons.push("simple");
  if (hasRun(pw) && pw.length < 16) reasons.push("pattern");
  return { weak: reasons.length > 0, reasons };
}

export async function sha1Hex(password) {
  return hex(await crypto.subtle.digest("SHA-1", enc.encode(password))).toUpperCase();
}

// Returns how many breaches include the password (0 if none). Throws on network errors.
export async function breachCount(password, fetchImpl = fetch) {
  const h = await sha1Hex(password);
  const prefix = h.slice(0, 5), suffix = h.slice(5);
  const res = await fetchImpl(`https://api.pwnedpasswords.com/range/${prefix}`,
    { headers: { "Add-Padding": "true" }, credentials: "omit", cache: "no-store" });
  if (!res.ok) throw new Error(`Breach check failed (${res.status})`);
  for (const line of (await res.text()).split("\n")) {
    const [s, n] = line.trim().split(":");
    if (s === suffix) return Number(n) || 0; // padding rows have count 0
  }
  return 0;
}

export async function fingerprint(keyBytes, password) {
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, enc.encode(password))).slice(0, 8);
}

// Groups records into issues. Reuse counts other sites sharing a fingerprint.
export function summarize(records) {
  const bySite = new Map();
  for (const r of records) {
    if (!r.fp) continue;
    if (!bySite.has(r.fp)) bySite.set(r.fp, new Set());
    bySite.get(r.fp).add(r.hostname);
  }
  return records.map((r) => {
    const reusedOn = r.fp ? [...bySite.get(r.fp)].filter((h) => h !== r.hostname) : [];
    const issues = [];
    if (r.breached > 0) issues.push("breached");
    if (reusedOn.length) issues.push("reused");
    if (r.weak) issues.push("weak");
    return { ...r, reusedOn, issues };
  }).filter((r) => r.issues.length)
    .sort((a, b) => b.issues.length - a.issues.length || (b.breached ?? 0) - (a.breached ?? 0) || a.hostname.localeCompare(b.hostname));
}
