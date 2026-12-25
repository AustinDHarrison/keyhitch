// Update manager: knows which version of the extension and of Keyhitch Helper is installed,
// asks GitHub which version is the newest release, and says what to do about it.
//
// The only request is one anonymous GET of the public release list on GitHub, made at most
// every 12 hours (if "Check for updates" is on and the privacy notice is current) or when you
// press Check now. It sends nothing about you; GitHub sees your IP address, as with any download.
//
// How each part updates:
//   Chrome Web Store copy: Chrome installs updates itself. Check now also asks Chrome to look,
//     and a downloaded update waits for Keyhitch to restart (a restart means a new pairing code).
//   Developer copy (loaded unpacked): links to the release, since Chrome can't update it.
//   Keyhitch Helper: the Mac app downloads its new version from the same GitHub release when
//     you press Update, checks it and replaces itself (see mac/Sources/CodeAgent/Updater.swift).

export const REPO = "AustinDHarrison/keyhitch";
export const LATEST_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
export const RELEASES_URL = `https://github.com/${REPO}/releases/latest`;
export const UPDATES_KEY = "updates";
export const CHECK_EVERY_MS = 12 * 60 * 60 * 1000;
export const HELPER_ASSET = "Keyhitch-Helper.zip";

/** "v1.2.3" / "1.2" -> [1, 2, 3]; anything else -> null. */
export function parseVersion(v) {
  const m = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?$/.exec(String(v ?? "").trim());
  return m ? m.slice(1).map((n) => Number(n ?? 0)) : null;
}

/** True when version a is newer than b. Unreadable versions are never newer. */
export function newer(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x) return false;
  if (!y) return true;
  for (let i = 0; i < 4; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** The parts of GitHub's "latest release" reply that matter here. */
export function parseRelease(json) {
  if (!json || json.draft || json.prerelease) return null;
  const version = parseVersion(json.tag_name) ? String(json.tag_name).replace(/^v/, "") : null;
  if (!version) return null;
  const assets = Array.isArray(json.assets) ? json.assets.map((a) => a?.name) : [];
  const page = typeof json.html_url === "string" && json.html_url.startsWith(`https://github.com/${REPO}/releases/`)
    ? json.html_url : RELEASES_URL;
  return {
    version,
    page,
    published: typeof json.published_at === "string" ? json.published_at : null,
    helper: assets.includes(HELPER_ASSET),
  };
}

export async function fetchLatest(fetchImpl = fetch) {
  const res = await fetchImpl(LATEST_URL, {
    cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer",
    headers: { Accept: "application/vnd.github+json" },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404) return null; // no release yet
  if (!res.ok) throw new Error(res.status === 403 || res.status === 429 ? "GitHub is busy. Try again later." : `GitHub answered ${res.status}`);
  return parseRelease(await res.json());
}

/**
 * What to show for each part, from what's installed and the newest release.
 *   ext:    { version, store, latest, state: "current"|"available"|"downloaded"|"waiting"|"unknown" }
 *   helper: { version, latest, keepsAccess, state: "current"|"available"|"old"|"missing"|"pending"|"unknown" }
 * keepsAccess: the helper is signed with a certificate, so an update leaves Accessibility on.
 * "waiting": GitHub has it, the Web Store doesn't yet (it is still in review).
 * "old": the helper is older than the update manager, so it can't update itself: download it.
 * "pending": the release has no Mac app yet (it is built a few minutes after the tag).
 */
export function summarize({ extVersion, store, downloaded, latest, helper }) {
  const L = latest?.version ?? null;
  let ext = "unknown";
  if (downloaded && newer(downloaded, extVersion)) ext = "downloaded";
  else if (L) ext = !newer(L, extVersion) ? "current" : store ? "waiting" : "available";

  let h = "unknown";
  if (!helper) h = "missing";
  else if (!helper.version) h = L ? "old" : "unknown";
  else if (L) h = !newer(L, helper.version) ? "current" : latest.helper ? (helper.canUpdate ? "available" : "old") : "pending";

  return {
    ext: { version: extVersion, store, latest: L, downloaded: downloaded ?? null, state: ext },
    helper: { version: helper?.version ?? null, latest: L, state: h, keepsAccess: helper?.keepsAccess === true },
  };
}
