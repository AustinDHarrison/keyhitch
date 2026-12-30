// Making passwords: Apple-style, words, or whatever a site's own rules ask for.
//
// Rules come from the field's passwordrules attribute or from Apple's public list
// (src/data/password-rules.json), in Apple's "Password Rules" format, for example
//   minlength: 8; maxlength: 20; required: lower; required: digit; allowed: [-_];
// The attribute is written by the page, so it's read defensively and can't make a password
// shorter than 8 characters unless the field itself can't hold more.
import { randInt, strongPassword } from "../ui/generator.js";

const SETS = {
  lower: "abcdefghijkmnopqrstuvwxyz", // no l
  upper: "ABCDEFGHJKLMNPQRSTUVWXYZ",  // no I, O
  digit: "23456789",                  // no 0, 1
  special: "-~!@#$%^&*_+=`|(){}[:;\"'<>,.?]",
};
SETS["ascii-printable"] = SETS.unicode = SETS.lower + SETS.upper + SETS.digit + SETS.special;

/** "required: lower, [-_]; minlength: 8" -> { min, max, consecutive, required: [chars], allowed: chars } */
export function parseRules(text) {
  const out = { min: 0, max: 0, consecutive: 0, required: [], allowed: "" };
  const src = String(text ?? "").slice(0, 500);
  // Split on ; and , but not inside [...]. "]" counts as a member only as the last character.
  const parts = (s, sep) => {
    const res = [""];
    let inside = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === "[" && !inside) inside = true;
      else if (c === "]" && inside && s[i + 1] !== "]") inside = false;
      if (c === sep && !inside) res.push(""); else res[res.length - 1] += c;
    }
    return res.map((p) => p.trim()).filter(Boolean);
  };
  const chars = (cls) => {
    if (/^\[.*\]$/s.test(cls)) return [...new Set(cls.slice(1, -1).replace(/[^\x21-\x7e]/g, ""))].join("");
    return SETS[cls.toLowerCase()] ?? "";
  };
  for (const p of parts(src, ";")) {
    const at = p.indexOf(":");
    if (at < 0) continue;
    const key = p.slice(0, at).trim().toLowerCase(), value = p.slice(at + 1).trim();
    const n = /^\d{1,3}$/.test(value) ? Number(value) : 0;
    if (key === "minlength") out.min = Math.max(out.min, n);
    else if (key === "maxlength" && n) out.max = out.max ? Math.min(out.max, n) : n;
    else if (key === "max-consecutive") out.consecutive = n;
    else if (key === "required" || key === "allowed") {
      const set = [...new Set(parts(value, ",").map(chars).join(""))].join("");
      if (!set) continue;
      if (key === "required") out.required.push(set); else out.allowed += set;
    }
  }
  return out;
}

const runs = (pw) => Math.max(0, ...[...pw.matchAll(/(.)\1*/gs)].map((m) => m[0].length));

/** Does this password satisfy the rules? */
export function fits(pw, r) {
  if (pw.length < r.min || (r.max && pw.length > r.max)) return false;
  if (r.consecutive && runs(pw) > r.consecutive) return false;
  if (!r.required.every((set) => [...pw].some((c) => set.includes(c)))) return false;
  const all = r.required.join("") + r.allowed;
  return !all || [...pw].every((c) => all.includes(c) || (/[a-z]/.test(c) && all.includes("a") && all.includes("b")) ||
    (/[A-Z]/.test(c) && all.includes("A") && all.includes("B")) || (/\d/.test(c) && all.includes("2")));
}

/** A random password that satisfies the rules. */
export function fromRules(r) {
  const pool = [...new Set(r.required.join("") + r.allowed)].join("") || SETS.lower + SETS.upper + SETS.digit;
  const floor = r.max && r.max < 8 ? r.max : 8;
  const length = Math.min(64, Math.max(floor, r.min, r.required.length, Math.min(r.max || 20, 20)));
  for (let i = 0; i < 200; i++) {
    const pick = (s) => s[randInt(s.length)];
    const out = r.required.map(pick);
    while (out.length < length) out.push(pick(pool));
    for (let j = out.length - 1; j > 0; j--) { const k = randInt(j + 1); [out[j], out[k]] = [out[k], out[j]]; }
    const pw = out.join("");
    if (!r.consecutive || runs(pw) <= r.consecutive) return pw;
  }
  return null;
}

/** "Correct-horse7-battery-staple-lamp": 5 of 7,776 words (about 65 bits), one capital, one digit. */
export function fromWords(words, count = 5) {
  const picked = Array.from({ length: count }, () => words[randInt(words.length)]);
  const cap = randInt(count), dig = randInt(count);
  return picked.map((w, i) => `${i === cap ? w[0].toUpperCase() + w.slice(1) : w}${i === dig ? SETS.digit[randInt(8)] : ""}`).join("-");
}

let lists = null;
const load = () => (lists ??= Promise.all([
  fetch(chrome.runtime.getURL("src/data/password-rules.json")).then((r) => r.json()),
  fetch(chrome.runtime.getURL("src/data/words.txt")).then((r) => r.text()).then((t) => t.trim().split("\n")),
]).catch((e) => { lists = null; throw e; }));

/** The listed rule for a host, or for the closest parent domain that has one. */
export function ruleFor(rules, hostname) {
  const parts = String(hostname ?? "").toLowerCase().split(".");
  for (let i = 0; i < parts.length - 1; i++) {
    const d = parts.slice(i).join(".");
    if (Object.hasOwn(rules, d)) return rules[d];
  }
  return null;
}

/**
 * @param {{ style?: "apple"|"words", hostname?: string, pageRules?: string, maxLength?: number }} o
 * @returns {Promise<{ password: string, siteRules: boolean }>}
 */
export async function makePassword({ style = "apple", hostname, pageRules, maxLength } = {}) {
  let rules = {}, words = null;
  try { [rules, words] = await load(); } catch { /* the lists are optional */ }
  const text = pageRules || ruleFor(rules, hostname);
  const r = parseRules(text);
  if (pageRules && r.max < 8) r.max = 0; // the page can't ask for a weaker one
  if (maxLength > 0) r.max = r.max ? Math.min(r.max, maxLength) : maxLength;
  if (style === "words" && words) {
    for (let i = 0; i < 20; i++) { const pw = fromWords(words); if (fits(pw, r)) return { password: pw, siteRules: !!text }; }
  }
  for (let i = 0; i < 20; i++) { const pw = strongPassword(); if (fits(pw, r)) return { password: pw, siteRules: !!text }; }
  return { password: fromRules(r) ?? strongPassword(), siteRules: true };
}
