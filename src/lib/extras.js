// Features around filling: per-site switch, right-click menu, fill shortcut, codes from QR codes,
// page reports, sign-in tips, "Sign in with" memory, browser sign-in pop-ups and Hide My Email.
// The background passes in what it owns; this file registers its own listeners and returns
// message handlers for it to add to its tables.
import { OFF_KEY, isOff, offSites, setOff, siteKey } from "./siteprefs.js";
import { PINS_KEY, USED_KEY, rankLogins } from "./rank.js";
import { PROVIDERS, PROVIDER_KEY, recordProvider } from "./signin.js";
import { noticeCurrent } from "./notice.js";
import * as hme from "./hme.js";

export const EXTRA_DEFAULTS = {
  quietList: false, passwordStyle: "apple", rememberProvider: true, browserSignIn: true, hideMyEmail: false,
};
const TIPS_SEEN_KEY = "signInSeen";      // { [site]: { c?: 1, p?: 1 } }: codes / a passkey used there
const TIPS_HIDDEN_KEY = "signInTipsHidden";
const HME_KEY = "hmeAddresses";          // addresses made here, so they're never suggested elsewhere
const RECENT_KEY = "recentGenerated";    // session storage: memory only, gone when Chrome quits

export function installExtras({ isPrivate, session, settings, handlers, inlineTargets, hostOf, activeTab, fillTab, siteOf, extOrigin }) {
  const own = (sender, page) => sender.url?.startsWith(`${extOrigin}src/${page}/`) &&
    (!sender.tab || (sender.frameId === 0 && sender.tab.url?.startsWith(extOrigin)));
  const only = (sender, ...pages) => { if (!pages.some((p) => own(sender, p))) throw new Error("Not allowed here"); };
  const dataFile = (name) => { let p; return () => (p ??= fetch(chrome.runtime.getURL(`src/data/${name}`)).then((r) => r.json()).catch((e) => { p = null; throw e; })); };
  const sharedSites = dataFile("shared-sites.json");
  const signInOptions = dataFile("sign-in-options.json");
  const say = async (tabId, text) => { // a word on the toolbar icon, for things started without the popup
    await chrome.action.setBadgeText({ tabId, text }).catch(() => {});
    setTimeout(() => chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {}), 2500);
  };
  const openPopup = async () => { try { await chrome.action.openPopup(); } catch { /* older Chrome: the badge says it's locked */ } };

  // ---------- fill with one shortcut ----------
  // Press once for the top login (same order as the popup), again within 20 s for the next one.
  let cycle = null; // { tabId, url, index, at }
  let filling = false;
  async function fillShortcut(tab) {
    tab ??= await activeTab();
    const site = tab?.url ? hostOf(tab.url) : null;
    if (filling || tab?.id === undefined) return;
    if (!site?.secure) return openPopup();
    filling = true;
    try {
      const st = await session.ensure();
      if (st.state !== "ready") return await openPopup();
      const logins = await session.loginNames(site.hostname);
      if (!logins.length) return await say(tab.id, "none");
      const pref = await chrome.storage.local.get([PINS_KEY, USED_KEY]);
      const again = cycle?.tabId === tab.id && cycle.url === tab.url && Date.now() - cycle.at < 20000;
      let list = again ? cycle.list : null;
      if (!list) {
        const r = rankLogins(logins, { hostname: site.hostname, pinned: pref[PINS_KEY]?.[site.hostname],
          lastUsed: pref[USED_KEY]?.[site.hostname]?.username });
        const seen = new Set();
        list = [...(r.top ? [r.top] : []), ...r.rest].filter((l) => !seen.has(l.username) && seen.add(l.username));
      }
      const index = again ? (cycle.index + 1) % list.length : 0;
      await handlers.fill({ tabId: tab.id, hostname: site.hostname, login: list[index] });
      cycle = { tabId: tab.id, url: tab.url, index, list, at: Date.now() };
    } catch (e) {
      console.info("[keyhitch] fill shortcut:", e.message);
      await openPopup();
    } finally { filling = false; }
  }
  chrome.commands?.onCommand.addListener((name, tab) => { if (name === "fill-login") fillShortcut(tab); });

  // ---------- right-click menu ----------
  const PAGES = ["https://*/*", "http://localhost/*", "http://127.0.0.1/*"];
  const MENU = [
    ["fill-login", "Fill a login", ["editable"]],
    ["fill-password", "Fill only the password", ["editable"]],
    ["fill-otp", "Fill a verification code", ["editable"]],
    ["fill-new", "Fill a new strong password", ["editable"]],
    ["qr", "Set up a verification code from this QR code", ["page", "frame", "image", "link"]],
    ["toggle", "Show or hide Keyhitch's list on this site", ["page", "editable"]],
    ["report", "Report a page that won't fill", ["page", "editable"]],
  ];
  const buildMenu = () => chrome.contextMenus?.removeAll(() => {
    for (const [id, title, contexts] of MENU) {
      chrome.contextMenus.create({ id, title, contexts, documentUrlPatterns: PAGES }, () => void chrome.runtime.lastError);
    }
  });
  chrome.runtime.onInstalled.addListener(buildMenu);
  chrome.runtime.onStartup.addListener(buildMenu);
  chrome.contextMenus?.onClicked.addListener(async (info, tab) => {
    if (tab?.id === undefined) return;
    const id = info.menuItemId;
    if (id === "qr") return startQr(tab, info.frameId ?? 0);
    if (id === "report") return openReport(tab);
    if (id === "toggle") {
      const host = hostOf(tab.url)?.hostname;
      if (!host) return;
      const off = !(await isOff(host));
      await setOff(host, off);
      return say(tab.id, off ? "off" : "on");
    }
    const kind = { "fill-login": "login", "fill-password": "password", "fill-otp": "otp", "fill-new": "new" }[id];
    if (!kind) return;
    const r = await chrome.tabs.sendMessage(tab.id, { type: "menu:open", kind }, { frameId: info.frameId ?? 0 }).catch(() => null);
    if (!r?.opened) openPopup();
  });

  // ---------- verification codes from a QR code ----------
  // The picture of the tab goes to our own page, is read there and dropped. It never leaves the Mac.
  const qrJobs = new Map(); // token -> { image, rect, at }
  async function startQr(tab, frameId = 0) {
    const rect = frameId === 0 ? await chrome.tabs.sendMessage(tab.id, { type: "qr:rect" }, { frameId: 0 }).catch(() => null) : null;
    let image = null, error = null;
    try { image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" }); }
    catch (e) { error = "Chrome wouldn't let Keyhitch look at this page."; console.info("[keyhitch] capture:", e.message); }
    const token = crypto.randomUUID();
    for (const [k, v] of qrJobs) if (Date.now() - v.at > 60000) qrJobs.delete(k);
    qrJobs.set(token, { image, rect, error, hostname: hostOf(tab.url)?.hostname ?? "", at: Date.now() });
    await openWindow(`src/qr/qr.html?t=${token}`, tab, 420, 400);
    return {};
  }
  const openWindow = async (path, tab, width, height) => {
    const w = tab?.windowId !== undefined ? await chrome.windows.get(tab.windowId).catch(() => null) : null;
    return chrome.windows.create({ url: chrome.runtime.getURL(path), type: "popup", width, height, focused: true,
      ...(w?.left !== undefined && { left: Math.round(w.left + (w.width - width) / 2), top: Math.round(w.top + 90) }) });
  };

  const openReport = (tab) => chrome.tabs.create({ url: chrome.runtime.getURL(`src/report/report.html?tab=${tab.id}`), index: tab.index + 1, openerTabId: tab.id });

  // ---------- browser sign-in pop-ups (HTTP authentication) ----------
  const authJobs = new Map(); // token -> { host, logins, done, windowId }
  const authTried = new Map(); // `${tabId} ${host}` -> time we last answered
  async function onAuth(details) {
    if (details.isProxy || details.tabId < 0) return {};
    const cfg = await settings();
    const site = hostOf(details.url);
    if (!cfg.browserSignIn || !(await noticeCurrent()) || !site?.secure || session.state !== "ready" || details.challenger?.host !== site.hostname) return {};
    if (await isOff(site.hostname)) return {};
    // Asked again right after we answered: the login was wrong. Leave it to Chrome's own box.
    const key = `${details.tabId} ${site.hostname}`;
    for (const [k, t] of authTried) if (Date.now() - t > 15000) authTried.delete(k);
    if (authTried.has(key)) return {};
    const logins = await session.loginNames(site.hostname).catch(() => []);
    if (!logins.length) return {};
    const token = crypto.randomUUID();
    const answer = await new Promise((resolve) => {
      const job = { host: site.hostname, logins, windowId: null, tabId: details.tabId, done: resolve };
      authJobs.set(token, job);
      setTimeout(() => resolve(null), 120000);
      chrome.tabs.get(details.tabId).then((tab) => openWindow(`src/auth/auth.html?t=${token}`, tab, 380, 340))
        .then((w) => { job.windowId = w.id; }, () => resolve(null));
    });
    const { windowId } = authJobs.get(token) ?? {};
    authJobs.delete(token);
    if (windowId != null) chrome.windows.remove(windowId).catch(() => {});
    if (!answer) return {};
    authTried.set(key, Date.now());
    return { authCredentials: answer };
  }
  chrome.webRequest?.onAuthRequired.addListener((details, done) => { onAuth(details).then(done, () => done({})); },
    { urls: PAGES, types: ["main_frame"] }, ["asyncBlocking"]);
  chrome.windows.onRemoved.addListener((id) => { for (const j of authJobs.values()) if (j.windowId === id) j.done(null); });

  // ---------- Hide My Email ----------
  const hmeOffers = new Map(); // inline token -> { base, address, hostname }
  const hmeOn = async () => (await settings()).hideMyEmail && (await noticeCurrent());
  chrome.storage.onChanged.addListener((c, area) => {
    if (area === "sync" && c.hideMyEmail?.newValue === false) { hme.removeOriginRule(); hmeOffers.clear(); }
    // Turning the sign-in memory off forgets it.
    if (area === "sync" && c.rememberProvider?.newValue === false) chrome.storage.local.remove(PROVIDER_KEY);
    if (area === "sync" && c.passwordHealth?.newValue === false) chrome.storage.local.remove([TIPS_SEEN_KEY, TIPS_HIDDEN_KEY]);
  });
  const target = (token) => { const t = inlineTargets.get(token); if (!t) throw new Error("Expired"); return t; };

  // ---------- sign-in tips ----------
  let seenQueue = Promise.resolve();
  function sawSignIn(hostname, what) {
    seenQueue = seenQueue.then(async () => {
      if (!hostname || !(await settings()).passwordHealth) return;
      const { [TIPS_SEEN_KEY]: seen = {} } = await chrome.storage.local.get(TIPS_SEEN_KEY);
      const site = siteOf(hostname);
      if (seen[site]?.[what]) return;
      await chrome.storage.local.set({ [TIPS_SEEN_KEY]: { ...seen, [site]: { ...seen[site], [what]: 1 } } });
    }).catch(() => {});
    return seenQueue;
  }
  /** Sites among these that offer a passkey or codes you don't seem to use yet. */
  async function tips(records) {
    const options = await signInOptions().catch(() => ({}));
    const { [TIPS_SEEN_KEY]: seen = {}, [TIPS_HIDDEN_KEY]: hidden = [] } = await chrome.storage.local.get([TIPS_SEEN_KEY, TIPS_HIDDEN_KEY]);
    const out = new Map();
    for (const r of records) {
      const site = r.site ?? siteOf(r.hostname);
      const o = options[r.hostname.replace(/^www\./, "")] ?? options[site];
      if (!o || out.has(site) || hidden.includes(site) || seen[site]?.p) continue;
      const passkey = !!o.p, code = !!o.c && !seen[site]?.c;
      if (passkey || code) out.set(site, { site, passkey, code, help: o.d ?? null });
    }
    return [...out.values()].sort((a, b) => b.passkey - a.passkey || a.site.localeCompare(b.site));
  }
  /** Names sites that share one set of accounts alike, so they don't count as reuse. */
  async function sameAccounts(records) {
    const groups = await sharedSites().catch(() => ({}));
    const first = new Map();
    return records.map((r) => {
      const g = groups[r.hostname.replace(/^www\./, "")] ?? groups[r.site ?? siteOf(r.hostname)];
      if (!g) return r;
      if (!first.has(g)) first.set(g, r.site ?? siteOf(r.hostname));
      return { ...r, site: first.get(g) };
    });
  }
  /** Do two sites share one set of accounts (Envato and ThemeForest)? */
  async function linked(a, b) {
    const groups = await sharedSites().catch(() => ({}));
    const of = (h) => groups[h.replace(/^www\./, "")] ?? groups[siteOf(h)];
    return !!of(a) && of(a) === of(b);
  }

  // ---------- recently made passwords ----------
  const recent = async () => (await chrome.storage.session.get(RECENT_KEY))[RECENT_KEY] ?? [];
  async function rememberGenerated(password, hostname, tabId) {
    if (await isPrivate(tabId)) return; // nothing is kept from Incognito windows
    const list = (await recent()).filter((r) => r.password !== password);
    await chrome.storage.session.set({ [RECENT_KEY]: [{ password, hostname: hostname ?? "", at: Date.now() }, ...list].slice(0, 5) });
  }
  async function forgetGenerated(password) { // saved, so no longer needed here
    const list = await recent();
    if (list.some((r) => r.password === password)) await chrome.storage.session.set({ [RECENT_KEY]: list.filter((r) => r.password !== password) });
  }

  const providerFor = async (hostname) => (await chrome.storage.local.get(PROVIDER_KEY))[PROVIDER_KEY]?.[siteKey(hostname)]?.provider ?? null;

  return {
    tips, sameAccounts, linked, sawSignIn, rememberGenerated, forgetGenerated, isOff,
    /** Extra fields for the inline list. */
    async inlineExtras(t) {
      const cfg = await settings();
      return { provider: cfg.rememberProvider ? await providerFor(t.hostname) : null, hideMyEmail: await hmeOn() && !(await isPrivate(t.tabId)), passwordStyle: cfg.passwordStyle };
    },
    async isPrivateAddress(email) {
      return ((await chrome.storage.local.get(HME_KEY))[HME_KEY] ?? []).includes(email);
    },

    handlers: {
      async siteInfo({ hostname }) { return { off: await isOff(hostname), provider: await providerFor(hostname) }; },
      async siteList() { return { sites: await offSites() }; },
      async siteToggle({ hostname, off }, sender) {
        only(sender, "popup", "options");
        await setOff(hostname, off === true);
        return { off: await isOff(hostname) };
      },
      async startQr(_m, sender) { only(sender, "popup"); return startQr(await activeTab()); },
      async startReport(_m, sender) { only(sender, "popup"); await openReport(await activeTab()); return {}; },
      async qrJob({ token }, sender) {
        only(sender, "qr");
        const job = qrJobs.get(token);
        qrJobs.delete(token); // read once
        if (!job) throw new Error("That picture is gone. Right-click the QR code again.");
        return job;
      },
      async reportPage({ tabId }, sender) {
        only(sender, "report");
        const tab = await chrome.tabs.get(tabId).catch(() => null);
        if (!tab) throw new Error("That tab was closed");
        const site = hostOf(tab.url);
        if (!site) throw new Error("Keyhitch doesn't run on that page");
        const frames = (await chrome.webNavigation.getAllFrames({ tabId })) ?? [];
        const found = await Promise.all(frames.slice(0, 20).map(async (f) => {
          const r = await chrome.tabs.sendMessage(tabId, { type: "report:describe" }, { frameId: f.frameId }).catch(() => null);
          return r?.fields?.length ? { frame: f.frameId === 0 ? "page" : hostOf(f.url)?.hostname ?? "embedded frame", ...r } : null;
        }));
        return { hostname: site.hostname, secure: site.secure, frames: found.filter(Boolean) };
      },
      async authJob({ token }, sender) {
        only(sender, "auth");
        const j = authJobs.get(token);
        if (!j) throw new Error("This sign-in has ended");
        const pref = await chrome.storage.local.get([PINS_KEY, USED_KEY]);
        const r = rankLogins(j.logins, { hostname: j.host, pinned: pref[PINS_KEY]?.[j.host], lastUsed: pref[USED_KEY]?.[j.host]?.username });
        return { host: j.host, logins: [...(r.top ? [r.top] : []), ...r.rest] };
      },
      async authUse({ token, login }, sender) {
        only(sender, "auth");
        const j = authJobs.get(token);
        if (!j) throw new Error("This sign-in has ended");
        if (login === null) { j.done(null); return {}; }
        const l = j.logins.find((x) => x.username === login?.username);
        if (!l) throw new Error("No such login");
        const { username, password } = await session.password(j.host, l, { tabId: j.tabId });
        j.done({ username, password });
        return {};
      },

      async generated({ password, hostname }) {
        if (typeof password !== "string" || !password || password.length > 128) return {};
        await rememberGenerated(password, hostname);
        return {};
      },
      // Only while unlocked, like every other password.
      async recentGenerated(_m, sender) {
        only(sender, "popup");
        return { list: session.state === "ready" ? await recent() : [] };
      },
      async tipHide({ site }, sender) {
        only(sender, "popup");
        const { [TIPS_HIDDEN_KEY]: hidden = [] } = await chrome.storage.local.get(TIPS_HIDDEN_KEY);
        await chrome.storage.local.set({ [TIPS_HIDDEN_KEY]: [...new Set([...hidden, String(site)])] });
        return handlers.healthSummary();
      },

      async inlineProvider({ token }) {
        const t = target(token);
        await chrome.tabs.sendMessage(t.tabId, { type: "inline:close" }, { frameId: t.frameId }).catch(() => {});
        const provider = await providerFor(t.hostname);
        if (provider) await chrome.tabs.sendMessage(t.tabId, { type: "signin:show", provider }).catch(() => {});
        return {};
      },
      async hmeCheck(_m, sender) {
        only(sender, "options");
        if (!(await noticeCurrent())) return { state: "notice" };
        try { await hme.connect(); return { state: "ok" }; }
        catch (e) { return { state: e instanceof hme.SignedOutError ? "signed-out" : "error", error: e.message }; }
      },
      // Two steps, so an address is only created once you've seen it and pressed Use.
      async inlineHmeOffer({ token }) {
        const t = target(token);
        if (!(await hmeOn())) throw new Error("Hide My Email is off");
        const base = hmeOffers.get(token)?.base ?? await hme.connect();
        const address = await hme.generate(base);
        hmeOffers.set(token, { base, address, hostname: t.hostname });
        if (hmeOffers.size > 50) hmeOffers.delete(hmeOffers.keys().next().value);
        return { address };
      },
      async inlineHmeUse({ token }) {
        const t = target(token), offer = hmeOffers.get(token);
        if (!offer || offer.hostname !== t.hostname || !(await hmeOn())) throw new Error("Expired");
        hmeOffers.delete(token);
        await hme.reserve(offer.base, offer.address, t.hostname);
        const { [HME_KEY]: made = [] } = await chrome.storage.local.get(HME_KEY);
        await chrome.storage.local.set({ [HME_KEY]: [offer.address.toLowerCase(), ...made].slice(0, 500) });
        await fillTab(t.tabId, t.hostname, { email: offer.address }, t.frameId);
        chrome.tabs.sendMessage(t.tabId, { type: "inline:close" }, { frameId: t.frameId }).catch(() => {});
        return { filled: true };
      },
    },

    contentHandlers: {
      // A "Sign in with ..." button was pressed. Embedded buttons (Google's) count for the page around them.
      async providerUsed({ provider }, sender) {
        const host = hostOf(sender.tab?.url ?? "")?.hostname;
        if (!host || !PROVIDERS.includes(provider) || sender.tab.incognito || !(await settings()).rememberProvider || !(await noticeCurrent())) return {};
        const { [PROVIDER_KEY]: map = {} } = await chrome.storage.local.get(PROVIDER_KEY);
        await chrome.storage.local.set({ [PROVIDER_KEY]: recordProvider(map, siteKey(host), provider) });
        return {};
      },
    },
  };
}
export { OFF_KEY };
