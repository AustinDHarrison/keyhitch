// Hide My Email (optional, off by default, needs iCloud+).
//
// Apple has no public API for this. Keyhitch asks icloud.com the same way icloud.com's own page
// does, using the icloud.com sign-in already in this browser. It sends the site's name as the
// new address's label and nothing else, and never sees your Apple Account password. The session
// itself stays in Chrome's cookies: Keyhitch doesn't read, copy or store it.
const SETUP = "https://setup.icloud.com/setup/ws/1/validate";
const RULE_ID = 7301;
const APPLE_HOST = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.icloud\.com(:443)?$/i;

export class SignedOutError extends Error {
  constructor() { super("Sign in to icloud.com in this browser first"); this.name = "SignedOutError"; }
}

// icloud.com only answers requests that say they come from www.icloud.com. This rule sets that on
// Keyhitch's own requests to icloud.com, and on nobody else's.
async function allowOrigin() {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [RULE_ID],
    addRules: [{
      id: RULE_ID, priority: 1,
      action: { type: "modifyHeaders", requestHeaders: [
        { header: "Origin", operation: "set", value: "https://www.icloud.com" },
        { header: "Referer", operation: "set", value: "https://www.icloud.com/" },
      ] },
      condition: { requestDomains: ["icloud.com"], initiatorDomains: [chrome.runtime.id], resourceTypes: ["xmlhttprequest"] },
    }],
  });
}
export const removeOriginRule = () =>
  chrome.declarativeNetRequest?.updateSessionRules({ removeRuleIds: [RULE_ID] }).catch(() => {});

async function post(url, body) {
  const res = await fetch(url, { method: "POST", credentials: "include", cache: "no-store",
    headers: { "Content-Type": "text/plain" }, body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(15000) });
  if ([401, 403, 421, 450].includes(res.status)) throw new SignedOutError();
  if (!res.ok) throw new Error(`iCloud didn't answer (${res.status})`);
  return res.json();
}

/** Where this account's Hide My Email service lives. Throws SignedOutError when signed out. */
export async function connect() {
  await allowOrigin();
  const me = await post(SETUP);
  const base = me?.webservices?.premiummailsettings?.url;
  if (!base) throw new Error("This Apple Account has no Hide My Email. It comes with iCloud+.");
  if (!APPLE_HOST.test(base)) throw new Error("iCloud sent an unexpected address");
  return base.replace(/:443$/, "");
}

const fail = (r) => { throw new Error(r?.error?.errorMessage || "iCloud couldn't make an address"); };

/** A new address. It isn't yours until reserve(). */
export async function generate(base) {
  const r = await post(`${base}/v1/hme/generate`, { langCode: "en-us" });
  const hme = r?.result?.hme;
  return r?.success && /^[^\s@]+@[^\s@]+$/.test(hme ?? "") ? hme : fail(r);
}

export async function reserve(base, hme, label) {
  const r = await post(`${base}/v1/hme/reserve`, { hme, label, note: "Made with Keyhitch" });
  return r?.success ? hme : fail(r);
}
