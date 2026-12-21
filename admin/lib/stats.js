// Numbers for the Overview: donations (Stripe), visits (Cloudflare Web Analytics), the GitHub repo and
// its release downloads, and whether keyhitch.com is up. Each source is optional and cached briefly,
// so a slow or missing one never blocks the rest.
import tls from "node:tls";
import os from "node:os";
import { statfs } from "node:fs/promises";

const cache = new Map();
async function cached(key, ms, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}
export const clearCache = () => cache.clear();
const safe = async (fn) => { try { return await fn(); } catch (e) { return { error: String(e?.message || e).slice(0, 200) }; } };
const dayKey = (d) => new Date(d).toISOString().slice(0, 10);
function lastDays(n) { const out = []; const t = Date.now(); for (let i = n - 1; i >= 0; i--) out.push(dayKey(t - i * 864e5)); return out; }

// ---- Stripe ----
export function stripeStats(stripe, { days = 30 } = {}) {
  if (!stripe) return { off: true };
  return cached(`stripe:${days}`, 60e3, () => safe(async () => {
    const since = Math.floor(Date.now() / 1000) - days * 86400;
    const charges = [];
    for await (const c of stripe.charges.list({ limit: 100, created: { gte: since } })) { charges.push(c); if (charges.length >= 1000) break; }
    const paid = charges.filter((c) => c.paid && c.status === "succeeded");
    const byCurrency = {};
    const series = Object.fromEntries(lastDays(days).map((d) => [d, 0]));
    for (const c of paid) {
      const net = c.amount - (c.amount_refunded || 0);
      byCurrency[c.currency] = (byCurrency[c.currency] || 0) + net;
      const k = dayKey(c.created * 1000); if (k in series) series[k] += net;
    }
    const balance = await stripe.balance.retrieve().catch(() => null);
    return {
      live: !!charges.find((c) => c.livemode) || (balance ? balance.livemode : false),
      count: paid.length, totals: byCurrency, currency: Object.keys(byCurrency)[0] || "gbp",
      series: Object.entries(series).map(([date, amount]) => ({ date, amount })),
      balance: balance ? { available: balance.available, pending: balance.pending } : null,
    };
  }));
}

export function stripeDonations(stripe, { limit = 50, starting_after } = {}) {
  if (!stripe) return { off: true, items: [] };
  return safe(async () => {
    const r = await stripe.charges.list({ limit, ...(starting_after ? { starting_after } : {}) });
    return { more: r.has_more, items: r.data.map((c) => ({ id: c.id, amount: c.amount, refunded: c.amount_refunded || 0, currency: c.currency,
      status: c.status, paid: c.paid, created: c.created * 1000, email: c.billing_details?.email || c.receipt_email || "",
      name: c.billing_details?.name || "", receipt: c.receipt_url || "", live: c.livemode })) };
  });
}

// ---- GitHub ----
export function githubStats(repo, token) {
  if (!repo) return { off: true };
  const h = { Accept: "application/vnd.github+json", "User-Agent": "keyhitch-admin", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const gh = async (path) => {
    const r = await fetch(`https://api.github.com/repos/${repo}${path}`, { headers: h, signal: AbortSignal.timeout(6000) });
    if (!r.ok) throw new Error(`GitHub ${r.status}`);
    return r.json();
  };
  return cached(`gh:${repo}`, 10 * 60e3, () => safe(async () => {
    const [info, releases, issues] = await Promise.all([gh(""), gh("/releases?per_page=20"), gh("/issues?state=open&per_page=10")]);
    const rel = releases.map((r) => ({ tag: r.tag_name, name: r.name || r.tag_name, date: r.published_at, draft: r.draft, prerelease: r.prerelease, url: r.html_url,
      assets: (r.assets || []).map((a) => ({ name: a.name, downloads: a.download_count, size: a.size })) }));
    return { stars: info.stargazers_count, forks: info.forks_count, watchers: info.subscribers_count, openIssues: info.open_issues_count,
      url: info.html_url, private: info.private,
      downloads: rel.reduce((n, r) => n + r.assets.reduce((m, a) => m + a.downloads, 0), 0),
      ...installCounts(rel),
      releases: rel,
      issues: issues.filter((i) => !i.pull_request).map((i) => ({ number: i.number, title: String(i.title).slice(0, 200), url: i.html_url, date: i.created_at, comments: i.comments })) };
  }));
}

// Turns release download counts into install estimates.
// - Mac helper: Keyhitch-Helper.dmg is only ever a fresh download. Keyhitch-Helper.zip is also what the Update
//   button fetches, and the updater always fetches the zip's .sha256 next to it, so zip minus sha256 is
//   roughly the people who downloaded the zip by hand (fresh installs before the .dmg existed).
// - Extension .zip (keyhitch-x.y.z.zip, passbridge-x.y.z.zip): people installing the unpacked copy by hand.
// The developer's own test downloads are in these numbers too.
export function installCounts(releases) {
  const sum = (re) => releases.reduce((n, r) => n + r.assets.filter((a) => re.test(a.name)).reduce((m, a) => m + a.downloads, 0), 0);
  const dmg = sum(/-Helper\.dmg$/i), zip = sum(/-Helper\.zip$/i), zipHash = sum(/-Helper\.zip\.sha256$/i);
  const extZip = sum(/^(keyhitch|passbridge)-[\d.]+\.zip$/i);
  return { helper: { dmg, zip, updates: Math.min(zip, zipHash), installs: dmg + Math.max(0, zip - zipHash) }, extensionZip: extZip };
}

// ---- Chrome Web Store ----
// There's no API for user counts. The public listing shows "N users" once the store decides to show it
// (not for very new or unlisted items), so we read it when it's there, and otherwise use the numbers
// typed in from the developer dashboard (Stats tab).
export function storeListing(itemId) {
  if (!itemId) return { off: true };
  return cached(`cws:${itemId}`, 6 * 3600e3, () => safe(async () => {
    const r = await fetch(`https://chromewebstore.google.com/detail/${itemId}?hl=en`, { signal: AbortSignal.timeout(8000),
      headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141 Safari/537.36", "Accept-Language": "en-GB" } });
    if (!r.ok) throw new Error(`store ${r.status}`);
    const html = await r.text();
    const users = /([\d,]+)\+?\s+users?\b/.exec(html.replace(/<[^>]+>/g, " "))?.[1];
    const version = /\\"version\\": \\"([\d.]+)\\"/.exec(html)?.[1] || "";
    return { users: users ? Number(users.replace(/,/g, "")) : null, version, url: `https://chromewebstore.google.com/detail/${itemId}` };
  }));
}

// ---- Cloudflare Web Analytics ----
const CF_QUERY = `query($a: String!, $t: String!, $s: Time!, $e: Time!) { viewer { accounts(filter: { accountTag: $a }) {
  days: rumPageloadEventsAdaptiveGroups(limit: 100, filter: { AND: [{ datetime_geq: $s, datetime_leq: $e }, { siteTag: $t }] }, orderBy: [date_ASC]) { count sum { visits } dimensions { date } }
  paths: rumPageloadEventsAdaptiveGroups(limit: 10, filter: { AND: [{ datetime_geq: $s, datetime_leq: $e }, { siteTag: $t }] }, orderBy: [count_DESC]) { count dimensions { requestPath } }
  refs: rumPageloadEventsAdaptiveGroups(limit: 10, filter: { AND: [{ datetime_geq: $s, datetime_leq: $e }, { siteTag: $t }, { refererHost_neq: "" }] }, orderBy: [count_DESC]) { count dimensions { refererHost } }
  countries: rumPageloadEventsAdaptiveGroups(limit: 10, filter: { AND: [{ datetime_geq: $s, datetime_leq: $e }, { siteTag: $t }] }, orderBy: [count_DESC]) { count dimensions { countryName } }
} } }`;

export function analyticsStats({ token, account, siteTag }, { days = 30 } = {}) {
  if (!token || !account || !siteTag) return { off: true };
  return cached(`cf:${days}`, 5 * 60e3, () => safe(async () => {
    const e = new Date(), s = new Date(Date.now() - days * 864e5);
    const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: CF_QUERY, variables: { a: account, t: siteTag, s: s.toISOString(), e: e.toISOString() } }) });
    const j = await r.json();
    if (j.errors?.length) throw new Error(j.errors[0].message);
    const acc = j.data?.viewer?.accounts?.[0] || {};
    const map = Object.fromEntries((acc.days || []).map((d) => [d.dimensions.date, { views: d.count, visits: d.sum?.visits || 0 }]));
    const series = lastDays(days).map((date) => ({ date, views: map[date]?.views || 0, visits: map[date]?.visits || 0 }));
    return { series, views: series.reduce((n, d) => n + d.views, 0), visits: series.reduce((n, d) => n + d.visits, 0),
      paths: (acc.paths || []).map((p) => ({ label: p.dimensions.requestPath, count: p.count })),
      referrers: (acc.refs || []).map((p) => ({ label: p.dimensions.refererHost, count: p.count })),
      countries: (acc.countries || []).map((p) => ({ label: p.dimensions.countryName, count: p.count })) };
  }));
}

// ---- Health ----
function certDays(host) {
  return new Promise((resolve) => {
    const sock = tls.connect({ host, port: 443, servername: host, timeout: 5000 }, () => {
      const c = sock.getPeerCertificate(); sock.end();
      resolve(c?.valid_to ? Math.floor((new Date(c.valid_to) - Date.now()) / 864e5) : null);
    });
    sock.on("error", () => resolve(null)); sock.on("timeout", () => { sock.destroy(); resolve(null); });
  });
}

export function healthStats({ siteUrl, hosts }) {
  return cached("health", 30e3, () => safe(async () => {
    const checks = await Promise.all(["/", "/api/config", "/donate", "/download/chrome"].map(async (path) => {
      const t = Date.now();
      try {
        const r = await fetch(siteUrl + path, { signal: AbortSignal.timeout(6000), redirect: "manual" });
        const out = { path, status: r.status, ms: Date.now() - t };
        if (path === "/api/config" && r.ok) { const j = await r.json(); out.donations = !!j.enabled; out.contact = !!j.contact; }
        return out;
      } catch (e) { return { path, status: 0, ms: Date.now() - t, error: e?.cause?.code || e?.name || "failed" }; }
    }));
    const certs = await Promise.all(hosts.map(async (h) => ({ host: h, days: await certDays(h) })));
    let disk = null;
    try { const f = await statfs("/"); disk = { free: f.bavail * f.bsize, total: f.blocks * f.bsize }; } catch {}
    return { checks, certs, server: { load: os.loadavg(), uptime: os.uptime(), memFree: os.freemem(), memTotal: os.totalmem(), disk,
      adminUptime: process.uptime(), node: process.version } };
  }));
}
