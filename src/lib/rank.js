// Which saved login Passbridge puts first for a site.
// Order: a pin for this site, then a username already typed on the page, then the login last
// used on this site, then a login saved for exactly this host. With several logins and none of
// these, there is no top login: the caller shows a plain list instead of guessing.

const norm = (s) => (s ?? "").trim().toLowerCase();
const hostsOf = (l) => (l.sites ?? []).map((s) => norm(s).replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, ""));

/**
 * @param {{username: string, sites?: string[]}[]} logins
 * @param {{hostname?: string, typed?: string, pinned?: string, lastUsed?: string}} ctx
 * @returns {{top: object|null, rest: object[], reason: string|null}}
 */
export function rankLogins(logins, { hostname, typed, pinned, lastUsed } = {}) {
  const list = [...logins];
  if (!list.length) return { top: null, rest: [], reason: null };
  const by = (name) => name && list.find((l) => norm(l.username) === norm(name));
  const host = norm(hostname).replace(/^www\./, "");
  let top = null, reason = null;
  if ((top = by(pinned))) reason = "pinned";
  else if ((top = by(typed))) reason = "typed";
  else if ((top = by(lastUsed))) reason = "last-used";
  else if (list.length === 1) { top = list[0]; reason = "only"; }
  else {
    const exact = list.filter((l) => hostsOf(l).includes(host));
    if (exact.length === 1) { top = exact[0]; reason = "exact-site"; }
  }
  return { top: top ?? null, rest: top ? list.filter((l) => l !== top) : list, reason };
}

export const PINS_KEY = "pb.pins";       // { [hostname]: username }
export const USED_KEY = "pb.lastUsed";   // { [hostname]: { username, at } } (no passwords)

/** Keep the last-used map small: newest 500 sites. */
export function recordUse(map, hostname, username, now = Date.now()) {
  const next = { ...map, [norm(hostname)]: { username, at: now } };
  const keys = Object.keys(next);
  if (keys.length > 500) keys.sort((a, b) => next[a].at - next[b].at).slice(0, keys.length - 500).forEach((k) => delete next[k]);
  return next;
}
