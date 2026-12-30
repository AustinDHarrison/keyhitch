// Service worker. Owns the single helper session and brokers every request.

import { SessionManager } from "./lib/session.js";
import { breachCount, fingerprint, strength, summarize } from "./lib/health.js";
import { USED_KEY, recordUse } from "./lib/rank.js";
import { NOTICE_VERSION, acceptedVersion, noticeCurrent } from "./lib/notice.js";
import { CHECK_EVERY_MS, UPDATES_KEY, fetchLatest, summarize as summarizeUpdates } from "./lib/updates.js";
import { SessionInvalidError } from "./lib/protocol.js";
import { EXTRA_DEFAULTS, installExtras } from "./lib/extras.js";
import { createGuard } from "./lib/guard.js";
import { createBlocklist } from "./lib/blocklist.js";
import { BREACHES_KEY, DISMISSED_KEY, LIST_EVERY_MS, affecting, fetchBreaches } from "./lib/breaches.js";

const session = new SessionManager();
const DEFAULTS = {
  inlineSuggestions: true, lockOnScreenLock: false, autoLockMinutes: 0, autoCode: false,
  offerToSave: true, saveWithoutAsking: false, passkeys: true, replaceChromePasswords: true, hideChromeMenu: true, hideChromeAddresses: "login", clearClipboardSeconds: 60,
  offerEmails: true, myEmails: [], learnEmails: true, passwordHealth: true, breachCheck: true, updateCheck: true,
  ...EXTRA_DEFAULTS,
  lookalikeWarning: true, pasteWarning: true, formWarning: true, breachAlerts: true, phishingList: true,
};
const CODE_HOST = "dev.keyhitch.code";
const OLD_CODE_HOST = "dev.passbridge.code"; // the helper's host name before the rename to Keyhitch

// Talks to the Code Helper, falling back to a helper installed before the rename.
async function codeHost(msg) {
  try { return await chrome.runtime.sendNativeMessage(CODE_HOST, msg); }
  catch (e) {
    try { return await chrome.runtime.sendNativeMessage(OLD_CODE_HOST, msg); }
    catch { throw e; }
  }
}
const EXT_ORIGIN = `chrome-extension://${chrome.runtime.id}/`;
const inlineTargets = new Map(); // token -> { tabId, frameId, hostname }
let lastUsed = Date.now();

const settings = async () => ({ ...DEFAULTS, ...(await chrome.storage.sync.get(DEFAULTS)) });

// ---------- lifecycle ----------

// Open the helper port as soon as the browser starts. This doesn't show a code; it just
// means the session is ready to pair, and once paired it stays up for the browser's life.
chrome.runtime.onStartup.addListener(() => session.ensure());
chrome.runtime.onInstalled.addListener(({ reason }) => {
  session.ensure();
  applyChromePasswordSetting();
  if (reason === "install") chrome.tabs.create({ url: chrome.runtime.getURL("src/setup/setup.html") });
  if (reason === "update") showNoticeIfChanged();
});

// After an update that changes the privacy notice, show it to anyone who accepted an older
// version. People who never finished setup see the current notice there instead.
async function showNoticeIfChanged() {
  const seen = await acceptedVersion();
  if (seen > 0 && seen < NOTICE_VERSION) chrome.tabs.create({ url: chrome.runtime.getURL(`src/legal/legal.html?updated=${seen}`) });
}

// Turning password health off deletes what it stored, as the privacy notice promises.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.passwordHealth?.newValue === false) chrome.storage.local.remove([HEALTH_KEY, HEALTH_SECRET]);
});

// Turn Chrome's own "Save password?" prompt off while Keyhitch handles saving. Chrome gives
// the setting back automatically if Keyhitch is turned off or removed.
// Chrome's address autofill is what offers your email on login fields.
//   "off": leave Chrome alone; "always": turn it off; "login" (default): turn it off only while
//   the tab you're looking at has a login form, so shopping and delivery forms keep it.
const loginTabs = new Set(); // tab ids whose page reported a login form
let addressPrefOff = null;

async function setPref(pref, off) {
  if (!pref) return;
  if (off) await pref.set({ value: false }).catch(() => {});
  else await pref.clear({}).catch(() => {});
}

async function applyAddressSetting() {
  const { hideChromeAddresses: mode } = await settings();
  let off = mode === "always" || mode === true;
  if (mode === "login") {
    const tab = await activeTab().catch(() => null);
    off = tab?.id !== undefined && loginTabs.has(tab.id);
  }
  if (off === addressPrefOff) return false;
  addressPrefOff = off;
  await setPref(chrome.privacy?.services?.autofillAddressEnabled, off);
  return true;
}

async function applyChromePasswordSetting() {
  const { replaceChromePasswords } = await settings();
  await setPref(chrome.privacy?.services?.passwordSavingEnabled, replaceChromePasswords);
  addressPrefOff = null;
  await applyAddressSetting();
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && ("replaceChromePasswords" in changes || "hideChromeAddresses" in changes)) applyChromePasswordSetting();
});
chrome.runtime.onStartup.addListener(applyChromePasswordSetting);
chrome.tabs.onActivated.addListener(() => applyAddressSetting());
chrome.windows.onFocusChanged.addListener(() => applyAddressSetting());
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === "loading" && info.url !== undefined) { loginTabs.delete(tabId); applyAddressSetting(); }
});
chrome.tabs.onRemoved.addListener((tabId) => { loginTabs.delete(tabId); applyAddressSetting(); });

session.addEventListener("state", ({ detail: { state } }) => {
  const badge = { ready: "", locked: "•", "awaiting-pin": "•", offline: "", error: "!" }[state] ?? "";
  chrome.action.setBadgeText({ text: badge });
  chrome.action.setBadgeBackgroundColor({ color: state === "error" ? "#ff453a" : "#ff9f0a" });
  chrome.action.setTitle({ title: `Keyhitch: ${labelFor(state)}` });
  broadcast({ type: "state", ...session.status() });
});

const labelFor = (s) => ({
  ready: "Unlocked", locked: "Locked (code needed)", "awaiting-pin": "Waiting for code",
  offline: "Not connected", error: "Helper unavailable",
}[s] ?? s);

function broadcast(msg) {
  chrome.runtime.sendMessage(msg).catch(() => {}); // popup / inline frames, if open
}

// Optional locks the user can turn on in Settings. Both are off by default.
chrome.idle.onStateChanged.addListener(async (state) => {
  if (state === "locked" && (await settings()).lockOnScreenLock) session.lock();
});
chrome.alarms.create("autolock", { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener(async ({ name }) => {
  if (name !== "autolock") return;
  const { autoLockMinutes } = await settings();
  if (autoLockMinutes > 0 && session.state === "ready" && Date.now() - lastUsed > autoLockMinutes * 60000) {
    session.lock();
  }
});

// ---------- updates (src/lib/updates.js) ----------

// A daily-ish look at GitHub for a newer release. Off until the privacy notice that mentions it
// has been accepted, and whenever "Check for updates" is off.
chrome.alarms.get("updateCheck").then((a) => {
  if (!a) chrome.alarms.create("updateCheck", { delayInMinutes: 2, periodInMinutes: 60 });
});
chrome.alarms.onAlarm.addListener(async ({ name }) => {
  if (name !== "updateCheck") return;
  if (!(await settings()).updateCheck || !(await noticeCurrent())) return;
  const { [UPDATES_KEY]: u } = await chrome.storage.local.get(UPDATES_KEY);
  if (Date.now() - (u?.checkedAt ?? 0) < CHECK_EVERY_MS) return;
  checkLatest().catch((e) => console.info("[keyhitch] update check failed:", e.message));
});

async function checkLatest() {
  const latest = await fetchLatest();
  await chrome.storage.local.set({ [UPDATES_KEY]: { checkedAt: Date.now(), latest } });
  return latest;
}

const installType = () => chrome.management.getSelf().then((m) => m.installType).catch(() => "unknown");

// A Web Store update that Chrome has downloaded. While a helper session is open the service
// worker never goes idle, so Chrome can't swap it in by itself: restart now if nothing is lost
// (not paired), otherwise Settings offers "Restart to update".
chrome.runtime.onUpdateAvailable.addListener(({ version }) => {
  chrome.storage.session.set({ updateDownloaded: version });
  if (!["ready", "awaiting-pin"].includes(session.state)) chrome.runtime.reload();
});

async function helperInfo() {
  try {
    const r = await codeHost({ op: "ping" });
    if (r?.error === "agent-not-running" || !r) return null;
    return { version: typeof r.version === "string" ? r.version : null, canUpdate: r.canUpdate === true, keepsAccess: r.keepsAccess === true };
  } catch { return null; }
}

async function updateStatus({ check } = {}) {
  const type = await installType();
  const store = type === "normal";
  let error = null;
  let { [UPDATES_KEY]: u } = await chrome.storage.local.get(UPDATES_KEY);
  if (check) {
    try { u = { checkedAt: Date.now(), latest: await checkLatest() }; } catch (e) { error = e.message; }
    if (store) {
      const r = await chrome.runtime.requestUpdateCheck().catch(() => null);
      if (r?.status === "update_available" && r.version) await chrome.storage.session.set({ updateDownloaded: r.version });
    }
  }
  const { updateDownloaded } = await chrome.storage.session.get("updateDownloaded");
  const helper = await helperInfo();
  return {
    ...summarizeUpdates({ extVersion: chrome.runtime.getManifest().version, store, downloaded: updateDownloaded, latest: u?.latest, helper }),
    installType: type,
    page: u?.latest?.page ?? null,
    checkedAt: u?.checkedAt ?? null,
    error,
  };
}

// ---------- helpers ----------

function hostOf(url) {
  try {
    const u = new URL(url);
    const secure = u.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
    return u.protocol.startsWith("http") ? { hostname: u.hostname, secure } : null;
  } catch { return null; }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

// Send credentials only to frames whose own hostname matches the credential's site.
async function fillTab(tabId, hostname, payload, onlyFrameId) {
  let frames = await chrome.webNavigation.getAllFrames({ tabId });
  frames = frames.filter((f) => hostOf(f.url)?.hostname === hostname && hostOf(f.url).secure &&
    (onlyFrameId === undefined || f.frameId === onlyFrameId));
  if (!frames.length) throw new Error(`No ${hostname} page in this tab to fill`);
  let answered = false;
  const results = await Promise.all(frames.map((f) =>
    chrome.tabs.sendMessage(tabId, { type: "fill", hostname, ...payload }, { frameId: f.frameId })
      .then((r) => { answered = true; return r; }, () => ({ filled: false }))));
  // Tabs opened before Keyhitch was installed or updated don't have its script yet.
  if (!answered) throw new Error("Reload this page, then try again");
  if (!results.some((r) => r?.filled)) {
    throw new Error(payload.code ? "Couldn't find a code field on this page" :
      payload.newPassword ? "Couldn't find a new-password field on this page" :
      payload.email ? "Couldn't find an email field on this page" : "Couldn't find a login form on this page");
  }
  return { filled: true };
}

// Optional: the Keyhitch Code Helper Mac app reads the code from the notification and
// hands it only to this extension (see mac/README.md). Runs in the background so it still
// works if the popup closes when the notification appears. Typing the code by hand still
// works at the same time; whichever arrives first wins.
let autoCodeRunning = false;
async function autoFillCode() {
  let res;
  autoCodeRunning = true;
  try { res = await codeHost({ op: "waitForCode", timeoutMs: 30000 }); }
  catch (e) { return broadcast({ type: "autoCode", error: "Keyhitch Helper isn't installed" }); }
  finally { autoCodeRunning = false; }
  if (session.state !== "awaiting-pin") return;
  if (!res?.code) return broadcast({ type: "autoCode", error: codeHelperError(res?.error) });
  try { await session.submitPin(res.code); }
  catch (e) { broadcast({ type: "autoCode", error: e.message }); }
}

const codeHelperError = (e) => ({
  "agent-not-running": "Keyhitch Helper isn't running",
  "accessibility-not-granted": "Keyhitch Helper needs Accessibility access",
  unauthorized: "Keyhitch Helper refused the request",
  timeout: "Didn't see a code. Type it in.",
}[e] ?? `Keyhitch Helper: ${e ?? "no reply"}`);

// ---------- saving new and changed passwords ----------
//
// The content script reports a submitted login. The password stays here, in memory, for at
// most 2 minutes; the prompt frame only ever sees the username and site.

const pendingSaves = new Map(); // token -> { tabId, hostname, username, password, previous, at }
const saveTokenTab = new Map(); // token -> tabId, so a prompt can still close itself after saving
const NEVER_KEY = "neverSave";

async function neverList() { return (await chrome.storage.local.get(NEVER_KEY))[NEVER_KEY] ?? []; }

function prunePending() {
  for (const [k, v] of pendingSaves) if (Date.now() - v.at > 120000) pendingSaves.delete(k);
}

// Logins Keyhitch just filled, as hashes, so submitting them doesn't trigger a save prompt
// (or a Touch ID check to compare passwords).
const recentFills = new Map(); // hash -> time
async function fillHash(hostname, username, password) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${hostname}\n${username}\n${password}`));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}
// Email addresses Keyhitch offers on sign-up and email fields: the ones you type into
// Settings, plus (if allowed) usernames that look like emails from logins you fill or save.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LEARNED_KEY = "learnedEmails";
async function learnEmail(username) {
  const email = String(username ?? "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || !(await settings()).learnEmails) return;
  if (await extras.isPrivateAddress(email)) return; // a Hide My Email address belongs to one site
  const { [LEARNED_KEY]: list = [] } = await chrome.storage.local.get(LEARNED_KEY);
  const next = [{ email, at: Date.now() }, ...list.filter((e) => e.email !== email)].slice(0, 20);
  await chrome.storage.local.set({ [LEARNED_KEY]: next });
}
async function myEmails() {
  const cfg = await settings();
  if (!cfg.offerEmails) return [];
  const own = (cfg.myEmails ?? []).map((e) => String(e).trim()).filter((e) => EMAIL_RE.test(e));
  const learned = cfg.learnEmails ? ((await chrome.storage.local.get(LEARNED_KEY))[LEARNED_KEY] ?? []).map((e) => e.email) : [];
  const seen = new Set();
  return [...own, ...learned].filter((e) => !seen.has(e.toLowerCase()) && seen.add(e.toLowerCase())).slice(0, 8);
}

// ---------- password health ----------
// Checked whenever a password passes through Keyhitch (fill, copy, save) or when you press
// "Check this site". Records hold no passwords; see lib/health.js.
const HEALTH_KEY = "health", HEALTH_SECRET = "healthKey";
const TWO_PART_TLDS = /\.(co|com|org|net|ac|gov|ltd|me)\.[a-z]{2}$/;
const siteOf = (hostname) => {
  const parts = hostname.replace(/^www\./, "").split(".");
  return parts.slice(TWO_PART_TLDS.test(hostname) ? -3 : -2).join(".");
};
async function healthKey() {
  const { [HEALTH_SECRET]: b64 } = await chrome.storage.local.get(HEALTH_SECRET);
  if (b64) return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const key = crypto.getRandomValues(new Uint8Array(32));
  await chrome.storage.local.set({ [HEALTH_SECRET]: btoa(String.fromCharCode(...key)) });
  return key;
}
let healthQueue = Promise.resolve();
// "www.example.com", "example.com" and "login.example.com" with one username are one login here,
// so a new password replaces the old record instead of leaving its warning behind.
const bare = (host) => host.replace(/^www\./, "");
const sameLogin = (r, host, username) => {
  const a = bare(r.hostname ?? "");
  return r.username === username && (a === host || a.endsWith(`.${host}`) || host.endsWith(`.${a}`));
};
const savedHost = (site, fallback) => (site && hostOf(/^https?:/.test(site) ? site : `https://${site}`)?.hostname) || fallback;
function checkHealth(hostname, username, password) {
  healthQueue = healthQueue.then(async () => {
    const cfg = await settings();
    if (!cfg.passwordHealth || !hostname || typeof password !== "string" || !password) return;
    const { weak, reasons } = strength(password);
    const fp = await fingerprint(await healthKey(), password);
    let breached = null;
    if (cfg.breachCheck) { try { breached = await breachCount(password); } catch { /* offline: try next time */ } }
    const { [HEALTH_KEY]: all = {} } = await chrome.storage.local.get(HEALTH_KEY);
    hostname = bare(hostname);
    const id = `${hostname}|${username ?? ""}`;
    const old = Object.keys(all).filter((k) => sameLogin(all[k], hostname, username ?? ""));
    const prev = old.map((k) => all[k]).find((r) => r.fp === fp);
    for (const k of old) delete all[k];
    all[id] = { hostname, site: siteOf(hostname), username: username ?? "", weak, reasons, fp,
      breached: breached ?? (prev?.breached ?? null), checkedAt: Date.now() };
    const ids = Object.keys(all);
    if (ids.length > 3000) ids.sort((a, b) => all[a].checkedAt - all[b].checkedAt).slice(0, ids.length - 3000).forEach((k) => delete all[k]);
    await chrome.storage.local.set({ [HEALTH_KEY]: all });
  }).catch(() => {});
  return healthQueue;
}
async function healthSummary() {
  const { [HEALTH_KEY]: all = {} } = await chrome.storage.local.get(HEALTH_KEY);
  const saved = Object.values(all);
  const enabled = (await settings()).passwordHealth;
  const records = await extras.sameAccounts(saved);
  // Reuse is judged by site (accounts.google.com and google.com count as one).
  const issues = summarize(records.map((r) => ({ ...r, hostname: r.site ?? r.hostname, host: r.hostname })))
    .map((r) => ({ ...r, hostname: r.host }));
  return { issues, tips: enabled ? await extras.tips(saved) : [], checked: records.length, enabled, breaches: await siteBreaches(saved) };
}

// Sites you use that were breached lately (lib/breaches.js). The list is downloaded whole, so no
// site name leaves this computer. Off until the notice that mentions it has been accepted.
async function siteBreaches(records) {
  if (!(await settings()).breachAlerts) return [];
  const r = await chrome.storage.local.get([BREACHES_KEY, DISMISSED_KEY, USED_KEY]);
  return affecting(r[BREACHES_KEY]?.list ?? [], [...Object.keys(r[USED_KEY] ?? {}), ...records.map((x) => x.hostname)], r[DISMISSED_KEY]);
}
async function refreshBreachList() {
  if (!(await settings()).breachAlerts || !(await noticeCurrent())) return;
  const { [BREACHES_KEY]: b } = await chrome.storage.local.get(BREACHES_KEY);
  if (Date.now() - (b?.checkedAt ?? 0) < LIST_EVERY_MS) return;
  await chrome.storage.local.set({ [BREACHES_KEY]: { checkedAt: Date.now(), list: await fetchBreaches() } });
}
chrome.alarms.get("breachList").then((a) => { if (!a) chrome.alarms.create("breachList", { delayInMinutes: 3, periodInMinutes: 180 }); });
chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === "breachList") refreshBreachList().catch((e) => console.info("[keyhitch] breach list failed:", e.message));
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.breachAlerts?.newValue === false) chrome.storage.local.remove([BREACHES_KEY, DISMISSED_KEY]);
});

// Incognito windows leave nothing behind: no email, last-used login, password check or list entry.
const isPrivate = async (tabId) => (tabId === undefined ? await activeTab().catch(() => null) : await chrome.tabs.get(tabId).catch(() => null))?.incognito === true;

// Which login was last used on each site, so the popup can put it first (site and username only).
let usedQueue = Promise.resolve();
function rememberUse(hostname, username) {
  if (!hostname || username == null) return usedQueue;
  usedQueue = usedQueue.then(async () => {
    const { [USED_KEY]: map = {} } = await chrome.storage.local.get(USED_KEY);
    await chrome.storage.local.set({ [USED_KEY]: recordUse(map, hostname, username) });
  }).catch(() => {});
  return usedQueue;
}

async function rememberFill(hostname, creds, site, tabId) {
  if (!(await isPrivate(tabId))) {
    learnEmail(creds.username).catch(() => {});
    rememberUse(hostname, creds.username);
    checkHealth(savedHost(site, hostname), creds.username, creds.password);
  }
  for (const [k, t] of recentFills) if (Date.now() - t > 30 * 60000) recentFills.delete(k);
  recentFills.set(await fillHash(hostname, creds.username, creds.password), Date.now());
}

async function classify(hostname, username, password) {
  if (recentFills.has(await fillHash(hostname, username, password))) return { kind: "same" };
  const logins = await session.loginNames(hostname);
  const same = (a, b) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
  let existing = logins.find((l) => l.username === username) ?? logins.find((l) => same(l.username, username));
  // Change-password forms rarely name the account: take the only login, or the one last used here.
  // `guessed` makes sure the prompt is shown, so you can see which one it is.
  const guessed = !existing && !username;
  if (guessed) {
    const used = (await chrome.storage.local.get(USED_KEY))[USED_KEY]?.[hostname]?.username;
    existing = logins.length === 1 ? logins[0] : used ? logins.find((l) => same(l.username, used)) : undefined;
  }
  if (!existing) return { kind: "new", previous: null };
  const current = await session.password(hostname, existing);
  if (current.password === password) return { kind: "same" };
  return { kind: "update", previous: current, username: existing.username, site: existing.sites?.[0], guessed };
}

async function showSavePrompt(tabId, token) {
  await chrome.tabs.sendMessage(tabId, { type: "save:show", token }, { frameId: 0 }).catch(() => {});
}

const stage1 = new Map(); // `${tabId} ${hostname}` -> { username, at }

async function onCapture({ username, password }, sender) {
  const site = hostOf(sender.url);
  const tabId = sender.tab?.id;
  if (!site?.secure || tabId === undefined || !password) return {};
  const cfg = await settings();
  if (!cfg.offerToSave || (await neverList()).includes(site.hostname)) return {};
  username = String(username ?? "").trim();
  password = String(password);
  const s1 = stage1.get(`${tabId} ${site.hostname}`);
  if (!username && s1 && Date.now() - s1.at < 10 * 60000) username = s1.username;

  prunePending();
  for (const [k, v] of pendingSaves) if (v.tabId === tabId) pendingSaves.delete(k);
  const entry = { tabId, hostname: site.hostname, username, password, previous: null, kind: "new", at: Date.now() };

  if (session.state === "ready") {
    let sure = false; // knows whether this is a new or an existing login
    try {
      const c = await classify(site.hostname, username, password);
      if (c.kind === "same") return {};
      Object.assign(entry, c);
      sure = !!entry.username && !c.guessed;
    } catch { /* fall through and ask */ }
    if (cfg.saveWithoutAsking && sure) {
      try {
        await session.savePassword(entry.hostname, entry, entry.previous);
        await rememberFill(entry.hostname, entry, entry.site, tabId);
        await extras.forgetGenerated(entry.password);
        const token = crypto.randomUUID();
        pendingSaves.set(token, { ...entry, password: null, done: true });
        await showSavePrompt(tabId, token);
        return {};
      } catch { /* ask instead */ }
    }
  } else entry.kind = "locked";

  const token = crypto.randomUUID();
  pendingSaves.set(token, entry);
  await showSavePrompt(tabId, token);
  return {};
}

// ---------- clearing copied passwords and codes ----------

const CLIP_KEY = "clipPending";
async function sha256hex(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}
async function ensureOffscreen() {
  if (await chrome.offscreen.hasDocument?.()) return;
  try {
    await chrome.offscreen.createDocument({
      url: "src/offscreen/clipboard.html", reasons: ["CLIPBOARD"],
      justification: "Copy a password or code, and clear it from the clipboard later",
    });
  } catch (e) { if (!/single offscreen/i.test(e.message)) throw e; }
}
// Backup copy path: the popup can't write to the clipboard once it has lost focus (for example
// while macOS asked for Touch ID), but the offscreen page can.
async function offscreenCopy(text) {
  await ensureOffscreen();
  const r = await chrome.runtime.sendMessage({ type: "offscreen:copy", text });
  if (!r?.copied) throw new Error("Couldn't copy to the clipboard");
}
chrome.alarms.onAlarm.addListener(async ({ name }) => {
  if (name !== "clearClipboard") return;
  const { [CLIP_KEY]: pending } = await chrome.storage.session.get(CLIP_KEY);
  if (!pending) return;
  await chrome.storage.session.remove(CLIP_KEY);
  try {
    await ensureOffscreen();
    await chrome.runtime.sendMessage({ type: "offscreen:clearClipboard", hash: pending.hash });
  } catch (e) {
    console.info("[keyhitch] clipboard clear failed:", e.message);
  } finally {
    chrome.offscreen.closeDocument().catch(() => {});
  }
});

// Context for verification-code requests: Apple's helper only includes codes when the request
// names the real tab and the page's URL, like Apple's own extension does.
async function codeCtx(hostname, tabId, frameId = 0) {
  const ctx = { tabId: tabId ?? -1, frameId };
  const url = tabId !== undefined ? (await chrome.tabs.get(tabId).catch(() => null))?.url : null;
  if (url && hostOf(url)?.hostname === hostname) ctx.frameURLs = [url];
  return ctx;
}

// ---------- phishing warnings (src/lib/guard.js) ----------

// The downloaded list of known phishing sites (src/lib/blocklist.js). Off until the notice that mentions it is accepted.
const blocklist = createBlocklist({
  enabled: async () => (await settings()).phishingList && (await noticeCurrent()),
  onChange: () => guard.reset(),
});
chrome.alarms.get("phishingList").then((a) => { if (!a) chrome.alarms.create("phishingList", { delayInMinutes: 1, periodInMinutes: 120 }); });
chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === "phishingList") blocklist.refresh().catch((e) => console.info("[keyhitch] phishing list failed:", e.message));
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.phishingList) (changes.phishingList.newValue === false ? blocklist.clear() : blocklist.refresh()).catch(() => {});
});

const guard = createGuard({
  isListed: (hostname) => blocklist.has(hostname),
  settings, hostOf, healthKey, linked: (a, b) => extras.linked(a, b),
  records: async () => Object.values((await chrome.storage.local.get(HEALTH_KEY))[HEALTH_KEY] ?? {}),
  hasLogins: async (hostname) => session.state === "ready" && (await session.loginNames(hostname)).length > 0,
});
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.status === "loading") guard.clearTab(tabId); });
chrome.tabs.onRemoved.addListener((tabId) => guard.clearTab(tabId));
chrome.storage.onChanged.addListener(() => guard.reset());
session.addEventListener("state", () => guard.reset());

// ---------- message API ----------

// The Settings page itself, as its own tab: never a Keyhitch frame embedded in a web page.
const fromSettingsPage = (sender) => sender.url?.startsWith(`${EXT_ORIGIN}src/options/`) &&
  (!sender.tab || (sender.frameId === 0 && sender.tab.url?.startsWith(EXT_ORIGIN)));
const fromExtensionPage = (sender) => sender.id === chrome.runtime.id && sender.url?.startsWith(EXT_ORIGIN);

const handlers = {
  ...guard.pages,
  // Extension pages (popup, inline frame, options)
  async status() { return session.ensure(); },
  async requestPin({ force }) {
    const autoCode = (await settings()).autoCode;
    // Start watching before the dialog appears, so the helper app sees the code as new.
    if (autoCode && !autoCodeRunning && (force || session.state !== "awaiting-pin")) autoFillCode();
    await session.requestPin({ force: !!force });
    return { ...session.status(), autoCode };
  },
  async codeHelperStatus() {
    try { return await codeHost({ op: "ping" }); }
    catch (e) { return { error: e.message }; }
  },
  async submitPin({ pin }) { await session.submitPin(String(pin)); return session.status(); },
  async lock() { await session.lock(); return session.status(); },

  async currentSite() {
    const tab = await activeTab();
    const site = tab?.url ? hostOf(tab.url) : null;
    return { tabId: tab?.id, ...(site ?? { hostname: null, secure: false }) };
  },
  async logins({ hostname }) {
    await session.ensure();
    lastUsed = Date.now();
    return { logins: await session.loginNames(hostname) };
  },
  // Separate from logins so a slow or unsupported code lookup never holds up the list.
  async codes({ hostname, tabId, token }) {
    await session.ensure();
    const t = token ? inlineTargets.get(token) : null;
    if (token && !t) throw new Error("Expired");
    const ctx = await codeCtx(t?.hostname ?? hostname, t?.tabId ?? tabId, t?.frameId);
    try {
      const codes = await session.oneTimeCodeAccounts(t?.hostname ?? hostname, ctx);
      if (codes.length && !(await isPrivate(ctx.tabId))) extras.sawSignIn(t?.hostname ?? hostname, "c");
      return { codes: codes.map(({ code, ...rest }) => rest) }; // codes themselves only on request
    } catch (e) {
      console.info("[keyhitch] code lookup failed:", e.message);
      return { codes: [], error: e.message };
    }
  },
  async otpCode({ hostname, username, tabId }) {
    lastUsed = Date.now();
    // Same request shape as the list (real tab and page URL): without them the helper lists
    // the accounts but leaves their codes out.
    const { code } = await session.oneTimeCode(hostname, username, await codeCtx(hostname, tabId));
    return { code }; // only ever returned to our own pages
  },
  // All of a site's codes at once (popup "reveal"); only ever returned to our own popup.
  async otpCodesAll({ hostname, tabId }) {
    lastUsed = Date.now();
    const { codes } = await session.oneTimeCodesAll(hostname, await codeCtx(hostname, tabId));
    return { codes: codes.map(({ username, domain, code }) => ({ username, domain, code })) };
  },
  // `code`: one the popup already revealed this window (so no second Touch ID).
  async fillCode({ tabId, hostname, username, code: revealedCode }) {
    lastUsed = Date.now();
    const site = hostOf((await chrome.tabs.get(tabId)).url);
    if (site?.hostname !== hostname) throw new Error("The page changed. Reopen and try again.");
    if (!site.secure) throw new Error("Not filling on an insecure (http) page");
    const { code } = typeof revealedCode === "string" && /^\d{4,10}$/.test(revealedCode) ? { code: revealedCode }
      : await session.oneTimeCode(hostname, username, await codeCtx(hostname, tabId));
    return fillTab(tabId, hostname, { code });
  },
  async fill({ tabId, hostname, login }) {
    lastUsed = Date.now();
    const tab = await chrome.tabs.get(tabId);
    const site = hostOf(tab.url);
    if (site?.hostname !== hostname) throw new Error("The page changed. Reopen and try again.");
    if (!site.secure) throw new Error("Not filling on an insecure (http) page");
    const creds = await session.password(hostname, login, { tabId });
    await rememberFill(hostname, creds, login.sites?.[0], tabId);
    return fillTab(tabId, hostname, creds);
  },
  async copy({ hostname, login, field }) {
    lastUsed = Date.now();
    if (field === "username") return { text: login.username };
    const { password } = await session.password(hostname, login);
    if (!(await isPrivate())) {
      checkHealth(savedHost(login.sites?.[0], hostname), login.username, password);
      rememberUse(hostname, login.username);
    }
    return { text: password }; // only ever returned to our own popup
  },

  async healthSummary() { return healthSummary(); },
  // Fetches each saved password for one site and checks it.
  async healthCheckSite({ hostname }) {
    if (typeof hostname !== "string" || !hostname) throw new Error("No site");
    if (await isPrivate()) throw new Error("Password checks aren't kept in Incognito windows");
    await session.ensure();
    lastUsed = Date.now();
    const logins = await session.loginNames(hostname);
    for (const l of logins) {
      try {
        const { username, password } = await session.password(hostname, l);
        await checkHealth(savedHost(l.sites?.[0], hostname), username, password);
      } catch (e) { if (e instanceof SessionInvalidError || session.state !== "ready") throw e; }
    }
    return { checkedNow: logins.length, ...(await healthSummary()) };
  },
  async healthForget({ hostname, username }) {
    const { [HEALTH_KEY]: all = {} } = await chrome.storage.local.get(HEALTH_KEY);
    delete all[`${hostname}|${username ?? ""}`];
    await chrome.storage.local.set({ [HEALTH_KEY]: all });
    return healthSummary();
  },
  async breachDismiss({ name }) {
    const { [DISMISSED_KEY]: list = [] } = await chrome.storage.local.get(DISMISSED_KEY);
    await chrome.storage.local.set({ [DISMISSED_KEY]: [...new Set([...list, String(name)])] });
    return healthSummary();
  },
  async healthClear() {
    await chrome.storage.local.remove([HEALTH_KEY, HEALTH_SECRET]);
    return {};
  },

  async offscreenCopy({ text }) {
    if (typeof text !== "string" || !text || text.length > 4096) throw new Error("Nothing to copy");
    await offscreenCopy(text);
    return { copied: true };
  },
  async clipboardCopied({ text }) {
    const secs = Number((await settings()).clearClipboardSeconds) || 0;
    if (!secs || typeof text !== "string" || !text) return { clearAfter: 0 };
    await chrome.storage.session.set({ [CLIP_KEY]: { hash: await sha256hex(text) } });
    await chrome.alarms.create("clearClipboard", { when: Date.now() + secs * 1000 });
    return { clearAfter: secs };
  },

  // Save prompt frame
  async saveContext({ token }) {
    prunePending();
    const p = pendingSaves.get(token);
    if (!p) throw new Error("Expired");
    if (p.kind === "locked" && session.state === "ready") {
      try { const c = await classify(p.hostname, p.username, p.password); Object.assign(p, c); }
      catch { p.kind = "new"; }
      if (p.kind === "same") { pendingSaves.delete(token); return { kind: "same", hostname: p.hostname }; }
    }
    saveTokenTab.set(token, p.tabId);
    if (saveTokenTab.size > 100) saveTokenTab.delete(saveTokenTab.keys().next().value);
    if (p.done) pendingSaves.delete(token); // show "Saved" once
    const kind = p.done ? "saved" : session.state !== "ready" ? "locked" : p.kind;
    return { kind, hostname: p.hostname, username: p.username, state: session.state };
  },
  async saveConfirm({ token, username }) {
    const p = pendingSaves.get(token);
    if (!p?.password) throw new Error("Expired");
    const name = typeof username === "string" ? username.trim() : p.username;
    const res = await session.savePassword(p.hostname, { username: name, password: p.password },
      name === p.username ? p.previous : null);
    await rememberFill(p.hostname, { username: name, password: p.password }, p.site, p.tabId);
    await extras.forgetGenerated(p.password);
    pendingSaves.delete(token);
    return res;
  },
  async saveDismiss({ token, never }) {
    const p = pendingSaves.get(token);
    pendingSaves.delete(token);
    if (never && p && !(await isPrivate(p.tabId))) {
      const list = await neverList();
      if (!list.includes(p.hostname)) await chrome.storage.local.set({ [NEVER_KEY]: [...list, p.hostname] });
    }
    const tabId = p?.tabId ?? saveTokenTab.get(token);
    if (tabId !== undefined) chrome.tabs.sendMessage(tabId, { type: "save:close" }, { frameId: 0 }).catch(() => {});
    return {};
  },
  async saveUi({ token, action, height }) {
    const tabId = pendingSaves.get(token)?.tabId ?? saveTokenTab.get(token);
    if (tabId !== undefined) chrome.tabs.sendMessage(tabId, { type: `save:${action}`, height }, { frameId: 0 }).catch(() => {});
    return {};
  },
  async neverSaveList() { return { sites: await neverList() }; },
  async neverSaveRemove({ hostname }) {
    await chrome.storage.local.set({ [NEVER_KEY]: (await neverList()).filter((h) => h !== hostname) });
    return {};
  },
  // Uninstall (Settings page only: never from a frame inside a web page).
  async uninstallMacHelper(_msg, sender) {
    if (!fromSettingsPage(sender)) throw new Error("Not allowed here");
    try { return await codeHost({ op: "uninstall" }); }
    catch (e) { return { error: e.message }; }
  },
  // "Edit in Passwords" in the popup. Apple's app has no link to one entry, so the Mac helper
  // opens it and types the site into its search. Popup only.
  async openInPasswords({ hostname }, sender) {
    if (sender.tab || !sender.url?.startsWith(`${EXT_ORIGIN}src/popup/`)) throw new Error("Not allowed here");
    const query = /^[a-z0-9.-]{1,253}$/i.test(hostname ?? "") ? hostname.toLowerCase() : undefined;
    let res;
    try { res = await codeHost({ op: "openPasswords", query }); }
    catch { return { error: "no-helper" }; }
    if (res?.error === "unknown op") return { error: "old-helper" };
    if (res?.error === "agent-not-running") return { error: "no-helper" };
    return res ?? { error: "no-helper" };
  },
  // Updates (Settings page only).
  async updateStatus({ check }, sender) {
    if (!fromSettingsPage(sender)) throw new Error("Not allowed here");
    return updateStatus({ check: check === true });
  },
  async updateHelper(_msg, sender) {
    if (!fromSettingsPage(sender)) throw new Error("Not allowed here");
    let res;
    try { res = await codeHost({ op: "update" }); }
    catch { return { error: "no-helper" }; }
    if (res?.error === "unknown op") return { error: "old-helper" };
    if (res?.error === "agent-not-running") return { error: "no-helper" };
    return res ?? { error: "no-helper" };
  },
  async restartForUpdate(_msg, sender) {
    if (!fromSettingsPage(sender)) throw new Error("Not allowed here");
    setTimeout(() => chrome.runtime.reload(), 150);
    return { ok: true };
  },
  async restoreChromeSettings(_msg, sender) {
    if (!fromSettingsPage(sender)) throw new Error("Not allowed here");
    await chrome.storage.sync.set({ replaceChromePasswords: false, hideChromeMenu: false, hideChromeAddresses: "off" });
    await applyChromePasswordSetting();
    return { ok: true };
  },

  async chromePasswordStatus() {
    const pref = chrome.privacy?.services?.passwordSavingEnabled;
    if (!pref) return { available: false };
    const d = await pref.get({});
    return { available: true, value: d.value, levelOfControl: d.levelOfControl };
  },

  // Inline suggestion frame (extension page) acting for a content-script target
  async inlineContext({ token }) {
    const t = inlineTargets.get(token);
    if (!t) throw new Error("Expired");
    return { hostname: t.hostname, ...(await extras.inlineExtras(t)), ...(await session.ensure()) };
  },
  async inlineFill({ token, login }) {
    const t = inlineTargets.get(token);
    if (!t) throw new Error("Expired");
    lastUsed = Date.now();
    const creds = await session.password(t.hostname, login, { tabId: t.tabId, frameId: t.frameId });
    await rememberFill(t.hostname, creds, login.sites?.[0], t.tabId);
    await fillTab(t.tabId, t.hostname, creds, t.frameId);
    chrome.tabs.sendMessage(t.tabId, { type: "inline:close" }, { frameId: t.frameId }).catch(() => {});
    return { filled: true };
  },
  // Generated password into the field the chooser is attached to.
  async inlinePasskey({ token }) {
    const t = inlineTargets.get(token);
    if (!t) throw new Error("Expired");
    await chrome.tabs.sendMessage(t.tabId, { type: "passkey:use" }, { frameId: t.frameId });
    if (!(await isPrivate(t.tabId))) extras.sawSignIn(t.hostname, "p");
    return {};
  },
  async inlineEmails({ token }) {
    if (!inlineTargets.has(token)) throw new Error("Expired");
    return { emails: await myEmails() };
  },
  async inlineFillEmail({ token, email }) {
    const t = inlineTargets.get(token);
    if (!t) throw new Error("Expired");
    // Only addresses from your own list, so a page can't get the frame to type arbitrary text.
    if (!(await myEmails()).includes(email)) throw new Error("Not one of your email addresses");
    await fillTab(t.tabId, t.hostname, { email }, t.frameId);
    chrome.tabs.sendMessage(t.tabId, { type: "inline:close" }, { frameId: t.frameId }).catch(() => {});
    return { filled: true };
  },
  async forgetLearnedEmail({ email }) {
    const { [LEARNED_KEY]: list = [] } = await chrome.storage.local.get(LEARNED_KEY);
    await chrome.storage.local.set({ [LEARNED_KEY]: list.filter((e) => e.email !== email) });
    return {};
  },
  async learnedEmails() {
    return { emails: ((await chrome.storage.local.get(LEARNED_KEY))[LEARNED_KEY] ?? []).map((e) => e.email) };
  },
  async inlineFillNew({ token, password }) {
    const t = inlineTargets.get(token);
    if (!t) throw new Error("Expired");
    if (typeof password !== "string" || password.length < 8) throw new Error("Bad password");
    await extras.rememberGenerated(password, t.hostname, t.tabId);
    await fillTab(t.tabId, t.hostname, { newPassword: password }, t.frameId);
    chrome.tabs.sendMessage(t.tabId, { type: "inline:close" }, { frameId: t.frameId }).catch(() => {});
    return { filled: true };
  },
  async fillNew({ tabId, hostname, password }) {
    const site = hostOf((await chrome.tabs.get(tabId)).url);
    if (site?.hostname !== hostname) throw new Error("The page changed. Reopen and try again.");
    if (!site.secure) throw new Error("Not filling on an insecure (http) page");
    await extras.rememberGenerated(password, hostname, tabId);
    return fillTab(tabId, hostname, { newPassword: password });
  },
  async inlineFillCode({ token, username }) {
    const t = inlineTargets.get(token);
    if (!t) throw new Error("Expired");
    lastUsed = Date.now();
    const { code } = await session.oneTimeCode(t.hostname, username, await codeCtx(t.hostname, t.tabId, t.frameId));
    await fillTab(t.tabId, t.hostname, { code }, t.frameId);
    chrome.tabs.sendMessage(t.tabId, { type: "inline:close" }, { frameId: t.frameId }).catch(() => {});
    return { filled: true };
  },
  async inlineUi({ token, action, height }) {
    const t = inlineTargets.get(token);
    if (!t) return {};
    chrome.tabs.sendMessage(t.tabId, { type: `inline:${action}`, height }, { frameId: t.frameId }).catch(() => {});
    return {};
  },
};

// Content scripts may only ask to open the inline UI for their own frame.
const contentHandlers = {
  ...guard.content,
  // `asked`: opened from the right-click menu, which works even where the list is off.
  async inlineOpen({ token: old, asked }, sender) {
    const site = hostOf(sender.url);
    if (!asked && !(await settings()).inlineSuggestions) return { enabled: false };
    if (!asked && await extras.isOff(site?.hostname, hostOf(sender.tab?.url ?? "")?.hostname)) return { enabled: false, off: true };
    if (!site?.secure || sender.tab?.id === undefined) return { enabled: false };
    // Don't offer your email or a new password on a page Keyhitch is warning about.
    if (await guard.isLookalike(hostOf(sender.tab.url)?.hostname ?? site.hostname, sender.tab.incognito)) return { enabled: false };
    // Keep the frame's token if we still know it; a restart or many open tabs can have dropped it.
    const t = inlineTargets.get(old);
    const known = t && t.tabId === sender.tab.id && t.frameId === sender.frameId && t.hostname === site.hostname;
    const token = known ? old : crypto.randomUUID();
    inlineTargets.delete(token); // back to the end of the line
    inlineTargets.set(token, { tabId: sender.tab.id, frameId: sender.frameId, hostname: site.hostname });
    if (inlineTargets.size > 200) inlineTargets.delete(inlineTargets.keys().next().value);
    return { enabled: true, token };
  },
  capture: onCapture,
  async loginPage({ has }, sender) {
    const tabId = sender.tab?.id;
    if (tabId === undefined) return {};
    if (has) loginTabs.add(tabId); else if (sender.frameId === 0) loginTabs.delete(tabId);
    return { changed: await applyAddressSetting() };
  },
  // Username-only step of a multi-step login (e.g. email first, password on the next page).
  async stage1({ username }, sender) {
    const site = hostOf(sender.url);
    if (site?.secure && sender.tab?.id !== undefined && username) {
      for (const [k, v] of stage1) if (Date.now() - v.at > 10 * 60000) stage1.delete(k);
      stage1.set(`${sender.tab.id} ${site.hostname}`, { username: String(username).trim(), at: Date.now() });
    }
    return {};
  },
  // A pending prompt for this tab (e.g. after the login page navigated away).
  async savePending(_msg, sender) {
    prunePending();
    if (sender.frameId !== 0) return {};
    for (const [token, p] of pendingSaves) if (p.tabId === sender.tab?.id) return { token };
    return {};
  },
  // Arrow keys / Enter typed in the page field, forwarded to the chooser frame.
  async inlineKey({ token, key }, sender) {
    const t = inlineTargets.get(token);
    if (!t || t.tabId !== sender.tab?.id || t.frameId !== sender.frameId) return {};
    if (!["ArrowDown", "ArrowUp", "Enter"].includes(key)) return {};
    broadcast({ type: "inline:key", token, key });
    return {};
  },
  // The content script's own check that nothing in its page hides or covers the chooser.
  async inlineClear({ token, clear }, sender) {
    const t = inlineTargets.get(token);
    if (!t || t.tabId !== sender.tab?.id || t.frameId !== sender.frameId) return {};
    broadcast({ type: "inline:clear", token, clear: clear === true });
    return {};
  },
};

const extras = installExtras({ isPrivate, session, settings, handlers, inlineTargets, hostOf, activeTab, fillTab, siteOf, extOrigin: EXT_ORIGIN });
Object.assign(handlers, extras.handlers);
Object.assign(contentHandlers, extras.contentHandlers);

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const table = fromExtensionPage(sender) ? handlers : sender.tab ? contentHandlers : null;
  const fn = table?.[msg?.type];
  if (!fn) return false;
  Promise.resolve(fn(msg, sender))
    .then((data) => reply({ ok: true, data }))
    .catch((e) => reply({ ok: false, error: e.message, state: session.state }));
  return true;
});

session.ensure();
