// Ko-fi donations. Ko-fi has no API to read past payments, but it can post each new one to a webhook:
// a form field "data" holding JSON, with the verification token from Ko-fi > Settings > API > Webhooks.
// We check that token, keep one line per payment in DATA_DIR/kofi.jsonl, and build the stats from that file.
// Kept per payment: Ko-fi's ids, time, type, amount, currency, the name and message the donor typed, and
// whether they made it public. The donor's email is dropped unless KOFI_KEEP_EMAIL=1.
import { appendFile, readFile } from "node:fs/promises";
import { timingSafeEqual } from "node:crypto";

const TYPES = new Set(["Donation", "Subscription", "Commission", "Shop Order"]);
const str = (v, n) => String(v ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, n);

export function checkToken(given, expected) {
  if (!expected) return false;
  const a = Buffer.from(String(given || "")), b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Turns Ko-fi's payload into what we store. Throws on anything that doesn't look like a payment.
export function normalise(d, { keepEmail = false } = {}) {
  const amount = Math.round(Number(String(d.amount || "").replace(/,/g, "")) * 100);
  const currency = str(d.currency, 3).toLowerCase();
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e8 || !/^[a-z]{3}$/.test(currency)) throw new Error("bad amount");
  const at = new Date(d.timestamp || Date.now());
  const id = str(d.kofi_transaction_id || d.message_id, 100);
  if (!id) throw new Error("no id");
  return {
    id, messageId: str(d.message_id, 100), at: Number.isNaN(+at) ? new Date().toISOString() : at.toISOString(),
    type: TYPES.has(d.type) ? d.type : "Donation", amount, currency,
    name: str(d.from_name, 100), message: String(d.message ?? "").slice(0, 2000), public: !!d.is_public,
    tier: str(d.tier_name, 100), subscription: !!d.is_subscription_payment, firstSubscription: !!d.is_first_subscription_payment,
    ...(keepEmail && d.email ? { email: str(d.email, 254) } : {}),
  };
}

export class Kofi {
  constructor(file, { keepEmail = false } = {}) { this.file = file; this.keepEmail = keepEmail; this.cache = null; }

  async all() {
    if (this.cache) return this.cache;
    let lines = [];
    try { lines = (await readFile(this.file, "utf8")).split("\n"); } catch {}
    const seen = new Map();
    for (const l of lines) { if (!l.trim()) continue; try { const e = JSON.parse(l); seen.set(e.id, e); } catch {} }
    this.cache = [...seen.values()].sort((a, b) => (a.at < b.at ? 1 : -1));
    return this.cache;
  }

  // Ko-fi retries until it gets a 200, so the same payment can arrive twice: keep the first.
  async add(payload) {
    const e = normalise(payload, { keepEmail: this.keepEmail });
    const list = await this.all();
    if (list.some((x) => x.id === e.id)) return { duplicate: true, entry: e };
    await appendFile(this.file, JSON.stringify(e) + "\n", { mode: 0o600 });
    this.cache = [e, ...list].sort((a, b) => (a.at < b.at ? 1 : -1));
    return { duplicate: false, entry: e };
  }

  async stats({ days = 30 } = {}) {
    const list = await this.all();
    const since = Date.now() - days * 864e5;
    const inRange = list.filter((e) => Date.parse(e.at) >= since);
    const totals = {}; for (const e of inRange) totals[e.currency] = (totals[e.currency] || 0) + e.amount;
    const currency = Object.entries(totals).sort((a, b) => b[1] - a[1])[0]?.[0] || "gbp";
    const series = [];
    for (let i = days - 1; i >= 0; i--) {
      const date = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
      series.push({ date, amount: inRange.filter((e) => e.at.slice(0, 10) === date && e.currency === currency).reduce((n, e) => n + e.amount, 0) });
    }
    const allTotals = {}; for (const e of list) allTotals[e.currency] = (allTotals[e.currency] || 0) + e.amount;
    const supporters = new Set(list.map((e) => (e.name || "").toLowerCase()).filter(Boolean)).size;
    const monthly = list.filter((e) => e.subscription && Date.parse(e.at) >= Date.now() - 35 * 864e5);
    return { count: inRange.length, totals, currency, series, allTime: { count: list.length, totals: allTotals, supporters },
      monthlySupporters: new Set(monthly.map((e) => e.name.toLowerCase())).size, last: list[0]?.at || null };
  }
}
