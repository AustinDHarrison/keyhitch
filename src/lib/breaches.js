// Breach alerts: tells you when a site you use has been breached.
//
// Downloads Have I Been Pwned's whole public list of breaches and compares it with your sites on
// this computer, so the service never learns which sites you use. The list says a site was
// breached, not that your account was in it. (Data: haveibeenpwned.com, CC BY 4.0.)

import { sameOwner, splitHost } from "./lookalike.js";

export const BREACHES_KEY = "siteBreaches";      // { checkedAt, list: [{ name, title, domain, date, added }] }
export const DISMISSED_KEY = "dismissedBreaches"; // ["Name"]
export const LIST_EVERY_MS = 3 * 86400000;
const RECENT_MS = 365 * 86400000;
const URL_ALL = "https://haveibeenpwned.com/api/v3/breaches";

/** Recent, verified breaches of one site that included passwords. */
export function trim(all, now = Date.now()) {
  if (!Array.isArray(all)) throw new Error("Unexpected reply");
  return all.filter((b) => b?.Domain && b.IsVerified && !b.IsFabricated && !b.IsSpamList && !b.IsRetired && !b.IsMalware && !b.IsStealerLog &&
    b.DataClasses?.includes("Passwords") && now - Date.parse(b.AddedDate) < RECENT_MS)
    .map((b) => ({ name: String(b.Name), title: String(b.Title), domain: String(b.Domain).toLowerCase(), date: String(b.BreachDate), added: String(b.AddedDate) }));
}

export async function fetchBreaches(fetchImpl = fetch) {
  const res = await fetchImpl(URL_ALL, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
  if (!res.ok) throw new Error(`Breach list failed (${res.status})`);
  return trim(await res.json());
}

/** Breaches of the sites in `hosts`, newest first. */
export function affecting(list, hosts, dismissed = [], now = Date.now()) {
  const sites = [...new Set(hosts.filter((h) => splitHost(h)))];
  return list.filter((b) => !dismissed.includes(b.name) && now - Date.parse(b.added) < RECENT_MS && sites.some((h) => sameOwner(h, b.domain)))
    .sort((a, b) => Date.parse(b.added) - Date.parse(a.added));
}
