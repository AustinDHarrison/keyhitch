// Phishing warnings: lookalike addresses, passwords pasted into the wrong site, and sign-in forms
// that send the password to another site.
// The rules are in lookalike.js; this file decides when to warn and remembers what you allowed.
// Everything is worked out on this computer. No address or password is sent anywhere, and
// nothing about a page is stored unless you say the site is fine.

import { fingerprint } from "./health.js";
import { lookalike, pastedFrom, sameOwner, splitHost } from "./lookalike.js";
import { noticeCurrent } from "./notice.js";
import { PINS_KEY, USED_KEY } from "./rank.js";

export const ALLOWED_KEY = "allowedSites"; // sites you said are fine: ["example.com"]
const MAX_TOKENS = 200;
const siteName = (host) => splitHost(host)?.site ?? host;

/**
 * @param {object} deps
 * @param {() => Promise<object>} deps.settings
 * @param {(url: string) => {hostname: string, secure: boolean}|null} deps.hostOf
 * @param {() => Promise<object[]>} deps.records password check records
 * @param {() => Promise<Uint8Array>} deps.healthKey
 * @param {(hostname: string) => Promise<boolean>} deps.hasLogins false when locked
 * @param {(hostname: string) => Promise<boolean>} [deps.isListed] on the known-phishing list (lib/blocklist.js)?
 * @param {(a: string, b: string) => Promise<boolean>} [deps.linked] do two sites share accounts?
 */
export function createGuard({ settings, hostOf, records, healthKey, hasLogins, linked = async () => false, isListed = async () => false }) {
  const warnings = new Map(); // token -> { kind, tabId, frameId, host, like }
  const byTab = new Map();    // tabId -> token of the lookalike warning showing there
  const verdicts = new Map(); // host -> Promise<result|null>, until something it depends on changes

  const privateAllowed = new Set(); // sites you allowed in an Incognito window: memory only

  const allowed = async () => (await chrome.storage.local.get(ALLOWED_KEY))[ALLOWED_KEY] ?? [];
  const setAllowed = async (list) => { await chrome.storage.local.set({ [ALLOWED_KEY]: list }); verdicts.clear(); };
  const isAllowed = async (host, priv) => (priv && privateAllowed.has(siteName(host))) || (await allowed()).includes(siteName(host));
  const allow = async (host, priv) => {
    const site = siteName(host), list = await allowed();
    if (priv) { privateAllowed.add(site); return; }
    if (!list.includes(site)) await setAllowed([...list, site]);
  };

  async function judge(host) {
    if (!(await noticeCurrent())) return null;
    if ((await allowed()).includes(siteName(host))) return null;
    const r = await chrome.storage.local.get([USED_KEY, PINS_KEY]);
    const known = [...Object.keys(r[USED_KEY] ?? {}), ...Object.keys(r[PINS_KEY] ?? {}), ...(await records()).map((x) => x.hostname)];
    // Sites you already use win over the list: it can be wrong or out of date.
    const hit = !known.some((k) => siteName(k) === siteName(host)) && (await isListed(host)) ? { kind: "listed" }
      : (await settings()).lookalikeWarning ? lookalike(host, known) : null;
    // A login already saved for this exact site means you know it.
    return hit && !(await hasLogins(host).catch(() => false)) ? hit : null;
  }
  const verdict = (host) => {
    if (verdicts.size > 500) verdicts.clear();
    if (!verdicts.has(host)) verdicts.set(host, judge(host).catch(() => null));
    return verdicts.get(host);
  };

  function warn(w) {
    const token = crypto.randomUUID();
    warnings.set(token, w);
    if (warnings.size > MAX_TOKENS) warnings.delete(warnings.keys().next().value);
    return token;
  }
  const toTop = (tabId, msg) => chrome.tabs.sendMessage(tabId, msg, { frameId: 0 }).catch(() => {});

  // Only the tab the page is open in: a page can take our bar out of its own DOM, but not this.
  const badge = (tabId, on) => {
    chrome.action.setBadgeText({ tabId, text: on ? "!" : null }).catch(() => {});
    if (on) chrome.action.setBadgeBackgroundColor({ tabId, color: "#BF2D2D" }).catch(() => {});
  };
  function clearTab(tabId) {
    const token = byTab.get(tabId);
    if (!token) return;
    byTab.delete(tabId);
    warnings.delete(token);
    badge(tabId, false);
  }

  const get = (token) => {
    const w = warnings.get(token);
    if (!w) throw new Error("Expired");
    return w;
  };

  return {
    clearTab,
    reset: () => verdicts.clear(),
    isLookalike: async (host, priv) => !!(await verdict(host)) && !(await isAllowed(host, priv)),

    /** For content scripts. */
    content: {
      // A page with a sign-in form. Judged by the tab's address, the one you can see.
      async guardPage(_msg, sender) {
        const tabId = sender.tab?.id, top = hostOf(sender.tab?.url ?? ""), own = hostOf(sender.url);
        if (tabId === undefined || !top || !own) return { paste: false };
        const priv = sender.tab.incognito;
        const hit = (await isAllowed(top.hostname, priv)) ? null : await verdict(top.hostname);
        const shown = warnings.get(byTab.get(tabId));
        if (hit && shown?.host !== top.hostname) {
          clearTab(tabId);
          const token = warn({ kind: hit.kind ?? "lookalike", tabId, priv, host: top.hostname, like: hit.like });
          byTab.set(tabId, token);
          badge(tabId, true);
          toTop(tabId, { type: "guard:show", token });
        }
        // Hold pastes only where a warning is possible: a site none of your checked passwords belong to.
        const cfg = await settings();
        if (!(await noticeCurrent())) return { paste: false, forms: false };
        const forms = cfg.formWarning;
        if (!cfg.pasteWarning || !cfg.passwordHealth) return { paste: false, forms };
        const all = await records();
        const site = siteName(own.hostname);
        return { forms, paste: all.length > 0 && !all.some((r) => siteName(r.hostname) === site) && !(await isAllowed(own.hostname, priv)) };
      },
      // A sign-in form about to send a password to another address. Only the address comes here.
      async guardForm({ to }, sender) {
        const own = hostOf(sender.url), dest = hostOf(to), tabId = sender.tab?.id;
        if (!own || !dest || tabId === undefined || sameOwner(own.hostname, dest.hostname)) return { warn: false };
        const priv = sender.tab.incognito;
        if (await isAllowed(own.hostname, priv)) return { warn: false };
        const token = warn({ kind: "form", tabId, priv, frameId: sender.frameId, host: own.hostname, like: dest.hostname });
        toTop(tabId, { type: "guard:show", token });
        return { warn: true };
      },
      async guardPaste({ text }, sender) {
        const own = hostOf(sender.url), tabId = sender.tab?.id;
        if (!own || tabId === undefined || typeof text !== "string" || !text || text.length > 1024) return { warn: false };
        const like = pastedFrom(await records(), await fingerprint(await healthKey(), text), own.hostname);
        if (!like || await linked(like, own.hostname)) return { warn: false };
        const token = warn({ kind: "paste", tabId, priv: sender.tab.incognito, frameId: sender.frameId, host: own.hostname, like });
        toTop(tabId, { type: "guard:show", token });
        return { warn: true };
      },
    },

    /** For the warning bar, the popup and Settings (extension pages only). */
    pages: {
      async guardContext({ token }) { const { kind, host, like } = get(token); return { kind, host, like }; },
      async guardUi({ token, height }) { toTop(get(token).tabId, { type: "guard:resize", height }); return {}; },
      async guardAct({ token, action }) {
        const w = get(token);
        if (w.kind === "lookalike" || w.kind === "listed") {
          if (action === "allow") await allow(w.host, w.priv);
          else if (action === "go") await chrome.tabs.update(w.tabId, { url: w.like ? `https://${w.like}/` : "chrome://newtab/" });
          clearTab(w.tabId);
          toTop(w.tabId, { type: "guard:close", token });
        } else {
          if (action === "allow") await allow(w.host, w.priv);
          warnings.delete(token);
          chrome.tabs.sendMessage(w.tabId, { type: `guard:${w.kind}`, go: action === "allow" }, { frameId: w.frameId }).catch(() => {});
          toTop(w.tabId, { type: "guard:close", token });
        }
        return {};
      },
      async guardStatus({ tabId }) {
        const token = byTab.get(tabId), w = warnings.get(token);
        return w ? { token, kind: w.kind, host: w.host, like: w.like } : {};
      },
      async allowedSites() { return { sites: await allowed() }; },
      async allowedSiteRemove({ site }) { await setAllowed((await allowed()).filter((s) => s !== site)); return {}; },
    },
  };
}
