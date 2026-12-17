// Version of the privacy notice and disclaimer (src/legal/legal.html and usepassbridge.com/privacy).
//
// Bump NOTICE_VERSION and add a CHANGES entry whenever Passbridge starts handling data in a new
// way. On update, the background opens the notice for anyone who accepted an older version, and
// the change is listed at the top until they accept it. A new data-handling feature must not
// switch itself on until noticeCurrent() is true, so the notice comes before the change.

export const NOTICE_VERSION = 2;

/** What changed in each version, in plain words. Shown above the notice after an update. */
export const CHANGES = {
  2: [
    "Passbridge now checks GitHub for a newer version about twice a day. It asks only for the newest version number and sends nothing about you; GitHub sees your IP address, as with any website. You can turn this off in Settings › Updates.",
    "When you press Update, Passbridge Helper downloads its new version from GitHub, checks it and installs it. It contacts nothing else.",
  ],
};

export const NOTICE_KEY = "noticeAccepted";

export async function acceptedVersion() {
  const { [NOTICE_KEY]: n } = await chrome.storage.local.get(NOTICE_KEY);
  return Number(n?.version) || 0;
}

export async function noticeCurrent() {
  return (await acceptedVersion()) >= NOTICE_VERSION;
}

export async function acceptNotice() {
  await chrome.storage.local.set({ [NOTICE_KEY]: { version: NOTICE_VERSION, at: new Date().toISOString() } });
}

/** Change summaries newer than `since`, oldest first. */
export function changesSince(since) {
  return Object.keys(CHANGES).map(Number).filter((v) => v > since && v <= NOTICE_VERSION)
    .sort((a, b) => a - b).flatMap((v) => CHANGES[v]);
}
