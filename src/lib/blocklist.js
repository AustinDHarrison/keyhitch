// Known phishing sites: a list downloaded whole and checked on this computer, so nobody learns
// which sites you visit.
//
// A daily job (.github/workflows/phishing-list.yml) takes the public Phishing.Database list, drops
// popular sites and publishes our copy as a GitHub release file. The copy holds only the first
// 5 bytes of the SHA-256 of each address, sorted: small, and with half a million entries the
// chance of a wrong match is about 1 in 2 million.

import { splitHost } from "./lookalike.js";

const BASE = "https://github.com/AustinDHarrison/keyhitch/releases/download/phishing-list/";
export const INFO_URL = `${BASE}phishing-list.json`, LIST_URL = `${BASE}phishing-list.bin`;
export const LIST_KEY = "phishingList"; // { checkedAt, sha256, count, builtAt }
export const CHECK_EVERY_MS = 20 * 3600000;
export const WIDTH = 5;
const MAX_BYTES = 12e6, CACHE = "phishing-list";

const sha256 = async (data) => new Uint8Array(await crypto.subtle.digest("SHA-256", data));
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const keyFor = async (host) => (await sha256(new TextEncoder().encode(host))).subarray(0, WIDTH);

/** Is this 5-byte key in the sorted list? */
export function has(list, key) {
  let lo = 0, hi = list.length / WIDTH - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    let d = 0;
    for (let i = 0; i < WIDTH && !d; i++) d = list[mid * WIDTH + i] - key[i];
    if (!d) return true;
    if (d < 0) lo = mid + 1; else hi = mid - 1;
  }
  return false;
}

export const isIp = (host) => /^(\d{1,3}\.){3}\d{1,3}$/.test(host);

/** The host and its parents, down to the site itself: a.b.example.com, b.example.com, example.com. */
export function candidates(hostname) {
  if (isIp(hostname)) return [hostname];
  const s = splitHost(hostname);
  if (!s) return [];
  const out = [];
  for (let i = 0; i <= s.sub.length; i++) out.push([...s.sub.slice(i), s.site].join("."));
  return out.slice(-6);
}

export async function listed(list, hostname) {
  for (const h of candidates(hostname)) if (has(list, await keyFor(h))) return true;
  return false;
}

/** Downloads our copy if it changed. Returns { info, bytes } or, when it's the one we have, { info }. */
export async function download(haveSha, fetchImpl = fetch) {
  const opts = { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" };
  const get = async (url) => { const r = await fetchImpl(url, opts); if (!r.ok) throw new Error(`Phishing list failed (${r.status})`); return r; };
  const j = await (await get(INFO_URL)).json();
  if (!/^[0-9a-f]{64}$/.test(j?.sha256) || !Number.isInteger(j.count) || j.width !== WIDTH) throw new Error("Unexpected reply");
  const info = { sha256: j.sha256, count: j.count, builtAt: String(j.builtAt) };
  if (info.sha256 === haveSha) return { info };
  const bytes = new Uint8Array(await (await get(LIST_URL)).arrayBuffer());
  if (bytes.length > MAX_BYTES || bytes.length !== info.count * WIDTH || hex(await sha256(bytes)) !== info.sha256) throw new Error("The phishing list didn't arrive whole");
  return { info, bytes };
}

/** Keeps the list in Chrome's cache storage and in memory while in use. */
export function createBlocklist({ enabled, onChange = () => {} }) {
  let mem = null;
  const load = () => (mem ??= (async () => {
    const r = await (await caches.open(CACHE)).match(LIST_URL);
    return r ? new Uint8Array(await r.arrayBuffer()) : null;
  })().catch(() => null));
  return {
    async refresh() {
      if (!(await enabled())) return;
      const { [LIST_KEY]: have } = await chrome.storage.local.get(LIST_KEY);
      if (Date.now() - (have?.checkedAt ?? 0) < CHECK_EVERY_MS) return;
      const { info, bytes } = await download((await load()) ? have?.sha256 : null);
      if (!(await enabled())) return; // turned off while it was downloading
      if (bytes) { await (await caches.open(CACHE)).put(LIST_URL, new Response(bytes)); mem = Promise.resolve(bytes); }
      await chrome.storage.local.set({ [LIST_KEY]: { ...info, checkedAt: Date.now() } });
      if (bytes) onChange();
    },
    async clear() { mem = null; await caches.delete(CACHE); await chrome.storage.local.remove(LIST_KEY); onChange(); },
    async has(hostname) {
      if (!(await enabled())) return false;
      const list = await load();
      return !!list && listed(list, hostname);
    },
  };
}
