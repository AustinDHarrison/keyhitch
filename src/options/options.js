import { rpc } from "../ui/rpc.js";
import { startTour } from "./tour.js";

const DEFAULTS = {
  inlineSuggestions: true, lockOnScreenLock: false, autoLockMinutes: 0, autoCode: false,
  offerToSave: true, saveWithoutAsking: false, passkeys: true, replaceChromePasswords: true, hideChromeMenu: true, hideChromeAddresses: "login", clearClipboardSeconds: 60,
  offerEmails: true, learnEmails: true, passwordHealth: true, breachCheck: true, updateCheck: true,
  quietList: false, passwordStyle: "apple", rememberProvider: true, browserSignIn: true, hideMyEmail: false,
  lookalikeWarning: true, pasteWarning: true, formWarning: true, breachAlerts: true, phishingList: true,
};
const $ = (id) => document.getElementById(id);
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- settings ----------
const s = await chrome.storage.sync.get(DEFAULTS);
for (const [k, v] of Object.entries(s)) {
  const el = $(k);
  if (el.type === "checkbox") el.checked = v;
  else el.value = String(v === true ? "always" : v === false ? "off" : v);
  el.addEventListener("change", () => {
    chrome.storage.sync.set({ [k]: el.type === "checkbox" ? el.checked : (isNaN(Number(el.value)) ? el.value : Number(el.value)) });
    const row = el.closest(".row");
    row?.classList.remove("saved"); void row?.offsetWidth; row?.classList.add("saved");
  });
}
// Appearance (local to this browser; theme.js applies it on every Keyhitch page)
const THEME = "pb.theme";
const cur = (await chrome.storage.local.get(THEME))[THEME] ?? "system";
for (const r of document.querySelectorAll('input[name="theme"]')) {
  r.checked = r.value === cur;
  r.addEventListener("change", () => { chrome.storage.local.set({ [THEME]: r.value }); localStorage.setItem(THEME, r.value); });
}
$("extid").textContent = chrome.runtime.id;
$("version").textContent = `v${chrome.runtime.getManifest().version}`;
for (const a of document.querySelectorAll("[data-chrome]")) {
  a.addEventListener("click", (e) => { e.preventDefault(); chrome.tabs.create({ url: a.dataset.chrome }); });
}
// Drawers: "Never save on" and "Addresses" open a short list under their row.
for (const b of document.querySelectorAll("[data-open]")) {
  b.setAttribute("aria-expanded", "false");
  b.addEventListener("click", () => {
    const box = $(b.dataset.open);
    box.hidden = !box.hidden;
    b.setAttribute("aria-expanded", String(!box.hidden));
  });
}
chrome.commands.getAll().then((cmds) => {
  const key = cmds.find((c) => c.name === "_execute_action")?.shortcut;
  $("shortcut").textContent = key ? key.replace(/\+/g, "") : "Not set";
  $("fillShortcut").textContent = cmds.find((c) => c.name === "fill-login")?.shortcut?.replace(/\+/g, "") || "Not set";
}).catch(() => {});

// ---------- status: the setup chain, one line ----------
async function refreshStatus() {
  const st = await rpc("status").catch((e) => ({ state: "error", error: e.message }));
  const up = ["locked", "awaiting-pin", "ready"].includes(st.state);
  const node = (id, cls) => { const n = $(id); n.classList.toggle("ok", cls === "ok"); n.classList.toggle("bad", cls === "bad"); };
  node("nHelper", up ? "ok" : st.state === "error" ? "bad" : "");
  node("nKeychain", st.state === "ready" ? "ok" : "");
  $("w1").classList.toggle("ok", up);
  $("w2").classList.toggle("ok", st.state === "ready");

  const r = await rpc("codeHelperStatus").catch(() => null);
  const note = $("note");
  note.replaceChildren();
  const sq = document.createElement("span"); sq.className = "sq";
  const link = (text, href) => { const a = document.createElement("a"); a.textContent = text; a.href = href; return a; };
  if (st.state === "error") note.append(sq, "Can't reach your Mac. ", link("Open setup", "../setup/setup.html#connect"));
  else if (!up) note.append(sq, "Connecting…");
  else if (st.state !== "ready") note.append(sq, "Locked. Click the Keyhitch icon to enter a code.");
  else if (r?.ok && !r.accessibility) {
    note.append(sq, "Keyhitch Helper needs the Accessibility permission. ", link("Open System Settings", "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"));
  } else { sq.classList.add("ok"); note.append(sq, "Ready. Stays unlocked until Chrome quits."); }
}
refreshStatus();
setInterval(() => { if (document.visibilityState === "visible") refreshStatus(); }, 3000);

async function chromeStatus() {
  const r = await rpc("chromePasswordStatus").catch(() => null);
  const el = $("chromeStatus");
  if (!r?.available) { el.textContent = ""; return; }
  el.textContent = r.levelOfControl === "controlled_by_other_extensions" ? "Another extension controls this." :
    r.levelOfControl === "not_controllable" ? "Your organization controls this." : "";
}
chromeStatus();
chrome.storage.onChanged.addListener(() => setTimeout(chromeStatus, 300));

function chip(text, title, onRemove) {
  const c = document.createElement("span");
  c.className = "chip";
  c.textContent = text;
  const x = document.createElement("button");
  x.innerHTML = '<svg width="10" height="10" viewBox="0 0 10 10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="m2 2 6 6M8 2 2 8"/></svg>';
  x.title = title;
  x.onclick = onRemove;
  c.append(x);
  return c;
}

async function renderNever() {
  const { sites } = await rpc("neverSaveList").catch(() => ({ sites: [] }));
  $("never").replaceChildren(...sites.map((host) =>
    chip(host, `Allow saving on ${host} again`, async () => { await rpc("neverSaveRemove", { hostname: host }); renderNever(); })));
  $("neverVal").textContent = sites.length ? `${sites.length} site${sites.length === 1 ? "" : "s"}` : "None";
}
renderNever();

async function renderOff() {
  const { sites } = await rpc("siteList").catch(() => ({ sites: [] }));
  $("offList").replaceChildren(...sites.map((host) =>
    chip(host, `Show the list on ${host} again`, async () => { await rpc("siteToggle", { hostname: host, off: false }); renderOff(); })));
  $("offVal").textContent = sites.length ? `${sites.length} site${sites.length === 1 ? "" : "s"}` : "None";
}
renderOff();

// Hide My Email only stays on if iCloud answers.
const hmeNote = $("hmeNote"), hmeText = hmeNote.textContent;
$("hideMyEmail").addEventListener("change", async (e) => {
  if (!e.target.checked) { hmeNote.textContent = hmeText; return; }
  hmeNote.textContent = "Asking iCloud…";
  const r = await rpc("hmeCheck").catch((err) => ({ state: "error", error: err.message }));
  if (r.state === "ok") { hmeNote.textContent = "Ready. Look for it on sign-up forms."; return; }
  e.target.checked = false;
  chrome.storage.sync.set({ hideMyEmail: false });
  const link = (text, href) => { const a = document.createElement("a"); a.textContent = text; a.href = href; a.target = "_blank"; return a; };
  if (r.state === "signed-out") hmeNote.replaceChildren("You're signed out of iCloud here. ", link("Sign in to icloud.com", "https://www.icloud.com/"), ", then turn this on again.");
  else if (r.state === "notice") hmeNote.replaceChildren("Read and accept the ", link("updated privacy notice", chrome.runtime.getURL("src/legal/legal.html?updated=1")), " first.");
  else hmeNote.textContent = `Couldn't turn it on. ${r.error ?? ""}`;
});

async function renderAllowed() {
  const { sites } = await rpc("allowedSites").catch(() => ({ sites: [] }));
  $("allowed").replaceChildren(...sites.map((site) =>
    chip(site, `Warn about ${site} again`, async () => { await rpc("allowedSiteRemove", { site }); renderAllowed(); })));
  $("allowedVal").textContent = sites.length ? `${sites.length} site${sites.length === 1 ? "" : "s"}` : "None";
}
renderAllowed();

const emailsBox = $("myEmails");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
emailsBox.value = ((await chrome.storage.sync.get({ myEmails: [] })).myEmails ?? []).join("\n");
const countEmails = () => { $("emailVal").textContent = String(emailsBox.value.split("\n").filter(Boolean).length); };
countEmails();
emailsBox.addEventListener("change", () => {
  const list = [...new Set(emailsBox.value.split(/[\s,;]+/).map((e) => e.trim()).filter((e) => EMAIL_RE.test(e)))];
  emailsBox.value = list.join("\n");
  chrome.storage.sync.set({ myEmails: list });
  countEmails();
});

async function renderLearned() {
  const { emails } = await rpc("learnedEmails").catch(() => ({ emails: [] }));
  $("learned").replaceChildren(...emails.map((email) =>
    chip(email, `Stop suggesting ${email}`, async () => { await rpc("forgetLearnedEmail", { email }); renderLearned(); })));
  $("learnedWrap").hidden = !emails.length;
}
renderLearned();

// ---------- updates ----------
const ago = (t) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const button = (text, onClick, cls = "btn") => { const b = document.createElement("button"); b.type = "button"; b.className = cls; b.textContent = text; b.onclick = onClick; return b; };
const linkTo = (text, href) => { const a = document.createElement("a"); a.className = "btn"; a.textContent = text; a.href = href; a.target = "_blank"; a.rel = "noopener"; return a; };
let helperBusy = false;

function renderUpdates(u) {
  const { ext, helper } = u;
  $("extVer").textContent = `v${ext.version}`;
  $("helperVer").textContent = helper.version ? `v${helper.version}` : "";
  const extText = {
    current: "Up to date.",
    available: `Version ${ext.latest} is out. This copy was loaded by hand, so get it from GitHub (or git pull), then reload it in chrome://extensions.`,
    waiting: `Version ${ext.latest} is out. Chrome installs it once the Web Store has it, usually within a day.`,
    downloaded: `Version ${ext.downloaded} is ready. Restart Keyhitch to finish. You'll enter a new pairing code.`,
    unknown: u.checkedAt ? "Couldn't tell. Check again later." : ext.store ? "Chrome keeps this copy up to date." : "Not checked yet.",
  }[ext.state];
  $("extState").textContent = extText;
  $("extAct").replaceChildren(
    ext.state === "downloaded" ? button("Restart", async () => { await rpc("restartForUpdate"); }) :
    ext.state === "available" && u.page ? linkTo("Get it", u.page) : "");

  if (!helperBusy) {
    const hText = {
      current: "Up to date.",
      available: `Version ${helper.latest} is out. Updating restarts the helper${helper.keepsAccess ? "" : ", and macOS asks for Accessibility again"}.`,
      old: `Version ${helper.latest} is out. This copy can't update itself: download the new app and open it once.`,
      pending: `Version ${helper.latest} is out. The Mac app is still being built, so check back in a few minutes.`,
      missing: "Not installed. It's optional: it enters the pairing code for you.",
      unknown: "Not checked yet.",
    }[helper.state];
    $("helperState").textContent = hText;
    $("helperAct").replaceChildren(
      helper.state === "available" ? button("Update", updateHelper) :
      helper.state === "old" ? linkTo("Download", "https://github.com/AustinDHarrison/keyhitch/releases/latest/download/Keyhitch-Helper.dmg") :
      helper.state === "missing" ? linkTo("Set up", chrome.runtime.getURL("src/setup/setup.html#connect")) : "");
  }
  $("checkedAt").textContent = u.error ? `Couldn't check: ${u.error}` : u.checkedAt ? `Checked ${ago(u.checkedAt)}` : "Not checked yet";
  $("updDot").hidden = !["available", "downloaded"].includes(ext.state) && !["available", "old"].includes(helper.state);
}

async function refreshUpdates(check = false) {
  const u = await rpc("updateStatus", { check }).catch((e) => ({ error: e.message }));
  if (u?.ext) renderUpdates(u); else $("checkedAt").textContent = `Couldn't check: ${u?.error ?? "no reply"}`;
}

async function updateHelper() {
  helperBusy = true;
  $("helperAct").replaceChildren();
  $("helperState").textContent = "Downloading and checking the new version…";
  const r = await rpc("updateHelper").catch((e) => ({ error: e.message }));
  if (r?.ok) {
    $("helperState").textContent = r.accessKept ? `Updated to ${r.version}.` : `Updated to ${r.version}. Turn Keyhitch Helper back on when macOS asks about Accessibility.`;
    $("helperAct").replaceChildren(r.accessKept ? "" : linkTo("Open Accessibility", "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"));
    setTimeout(() => { helperBusy = false; refreshUpdates(); }, 8000);
  } else {
    helperBusy = false;
    const why = { "old-helper": "This copy can't update itself. Download the new app instead.", "no-helper": "Keyhitch Helper isn't running." }[r?.error] ?? r?.error ?? "No reply";
    $("helperState").textContent = `Couldn't update. ${why}`;
    $("helperAct").replaceChildren(button("Try again", updateHelper));
  }
}

$("checkNow").addEventListener("click", async () => {
  const b = $("checkNow");
  b.disabled = true; b.textContent = "Checking…";
  await refreshUpdates(true);
  b.disabled = false; b.textContent = "Check now";
});
refreshUpdates();

// ---------- index ----------
const index = [...document.querySelectorAll(".index [data-go]")];
const groups = index.map((a) => $(a.dataset.go));
let pinnedUntil = 0; // after a click, keep that item marked while the page scrolls to it
const mark = (id, force = false) => {
  if (!force && Date.now() < pinnedUntil) return;
  index.forEach((a) => a.classList.toggle("on", a.dataset.go === id));
};
for (const a of index) {
  a.addEventListener("click", (e) => {
    e.preventDefault();
    const g = $(a.dataset.go);
    g.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    history.replaceState(null, "", `#${a.dataset.go}`);
    mark(a.dataset.go, true);
    pinnedUntil = Date.now() + 900;
    if (a.dataset.go === "uninstall") refreshMacUninstall();
  });
}
// The index follows whatever group is nearest the top as you scroll.
const seen = new Map();
const io = new IntersectionObserver((entries) => {
  for (const e of entries) seen.set(e.target.id, e.isIntersecting ? e.boundingClientRect.top : Infinity);
  const visible = [...seen].filter(([, y]) => y !== Infinity).sort((x, y) => x[1] - y[1]);
  const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
  if (atEnd) mark(groups.at(-1).id); else if (visible[0]) mark(visible[0][0]);
}, { rootMargin: "0px 0px -55% 0px" });
groups.forEach((g) => io.observe(g));
const start = location.hash.slice(1);
if ($(start)?.classList.contains("grp")) { $(start).scrollIntoView(); mark(start); } else mark("filling");

// ---------- tour ----------
$("tourLink").addEventListener("click", (e) => { e.preventDefault(); startTour(); });
if (start === "tour") requestAnimationFrame(() => startTour());

// ---------- uninstall ----------
$("removeCmd").textContent =
  // Also removes a helper installed under the old Passbridge name.
  "for l in dev.keyhitch.codehelper dev.passbridge.codehelper; do launchctl bootout gui/$(id -u)/$l 2>/dev/null; rm -f ~/Library/LaunchAgents/$l.plist; tccutil reset Accessibility $l; done; " +
  "rm -rf ~/Applications/Keyhitch\\ Helper.app /Applications/Keyhitch\\ Helper.app ~/Applications/Passbridge\\ Helper.app ~/Applications/PassbridgeCodeHelper.app ~/Library/Application\\ Support/Keyhitch ~/Library/Application\\ Support/Passbridge; " +
  "find ~/Library/Application\\ Support -maxdepth 4 \\( -path '*/NativeMessagingHosts/dev.keyhitch.*.json' -o -path '*/NativeMessagingHosts/dev.passbridge.*.json' \\) -print -delete";
for (const btn of document.querySelectorAll(".cmd .copy")) {
  btn.addEventListener("click", async () => {
    await navigator.clipboard.writeText(btn.parentElement.querySelector("pre").textContent);
    btn.textContent = "Copied"; btn.classList.add("ok");
    setTimeout(() => { btn.textContent = "Copy"; btn.classList.remove("ok"); }, 1600);
  });
}
$("restoreChrome").addEventListener("click", async () => {
  await rpc("restoreChromeSettings");
  $("restoreNote").textContent = "Done";
  for (const k of ["replaceChromePasswords", "hideChromeMenu"]) $(k).checked = false;
  $("hideChromeAddresses").value = "off";
});
async function refreshMacUninstall() {
  const r = await rpc("codeHelperStatus").catch(() => null);
  $("macAuto").hidden = !r?.ok;
  $("macManual").hidden = !!r?.ok;
}
$("removeMac").addEventListener("click", async () => {
  if (!confirm("Remove Keyhitch Helper from this Mac? Keyhitch will stop working after Chrome restarts.")) return;
  const r = await rpc("uninstallMacHelper").catch((e) => ({ error: e.message }));
  $("removeNote").textContent = r?.ok ? "Removed" : `Couldn't remove it (${r?.error ?? "no reply"})`;
  if (r?.ok) { $("removeMac").disabled = true; } else { $("macManual").hidden = false; }
});
$("removeExt").addEventListener("click", () => chrome.management.uninstallSelf({ showConfirmDialog: true }).catch(() => {}));
refreshMacUninstall();
