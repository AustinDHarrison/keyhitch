// Version of the privacy notice and disclaimer (src/legal/legal.html and keyhitch.com/privacy).
//
// Bump NOTICE_VERSION and add a CHANGES entry whenever Keyhitch starts handling data in a new
// way. On update, the background opens the notice for anyone who accepted an older version, and
// the change is listed at the top until they accept it. A new data-handling feature must not
// switch itself on until noticeCurrent() is true, so the notice comes before the change.

export const NOTICE_VERSION = 3;

/** What changed in each version, in plain words. Shown above the notice after an update. */
export const CHANGES = {
  2: [
    "Keyhitch now checks GitHub for a newer version about twice a day. It asks only for the newest version number and sends nothing about you; GitHub sees your IP address, as with any website. You can turn this off in Settings › Updates.",
    "When you press Update, Keyhitch Helper downloads its new version from GitHub, checks it and installs it. It contacts nothing else.",
  ],
  3: [
    "Keyhitch can now warn you about phishing. On pages with a sign-in form, it compares the address with a built-in list of well-known sites and the sites you use with Keyhitch. This happens on your computer, and no address is sent anywhere.",
    "About once a day Keyhitch downloads our list of known phishing sites from GitHub and checks sign-in pages against it on your computer. The request is the same for everyone and says nothing about the sites you visit; GitHub sees your IP address. Turn it off in Settings › Security, which also deletes the list.",
    "When you paste a password on a site Keyhitch doesn't know, it checks whether that password belongs to another of your sites before the page gets it. It uses the fingerprints it already keeps for password checks, and doesn't store what you pasted.",
    "If you say a site is fine, Keyhitch remembers that site in this Chrome profile. You can turn these warnings off in Settings › Security.",
    "When a sign-in form would send your password to a different site, Keyhitch holds it and asks you first. It compares the two addresses on your computer.",
    "Every few days Keyhitch downloads Have I Been Pwned's public list of breaches (haveibeenpwned.com) and looks for sites you use in it, on your computer. The request is the same for everyone and names none of your sites, but that service sees your IP address, as with any website. Turn it off in Settings › Password checks.",
    "Keyhitch can remember which “Sign in with” button (Google, Apple and so on) you last pressed on each site, so you don't make a second account. It keeps the site and the button's name in this browser only. Turn it off in Settings › Filling, which also deletes the list.",
    "Hide My Email is new and off until you turn it on. It uses this browser's icloud.com sign-in to ask iCloud for a private address, and sends iCloud the site's name as the address's label.",
    "Reading a QR code to set up verification codes takes one picture of the tab, only when you ask. The picture stays on your computer and isn't kept.",
    "Reporting a page that won't fill shows you the whole report first. Nothing is sent unless you send it.",
    "In Incognito windows, Keyhitch no longer remembers email addresses, last-used logins, password checks, “Sign in with” buttons or sites you allowed.",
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
