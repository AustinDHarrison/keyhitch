import { rpc } from "../ui/rpc.js";

const DEFAULTS = {
  inlineSuggestions: true, lockOnScreenLock: false, autoLockMinutes: 0, autoCode: false,
  offerToSave: true, saveWithoutAsking: false, passkeys: true, replaceChromePasswords: true, hideChromeMenu: true, hideChromeAddresses: "login", clearClipboardSeconds: 60,
  offerEmails: true, learnEmails: true, passwordHealth: true, breachCheck: true,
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
// Appearance (local to this browser; theme.js applies it on every Passbridge page)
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
  else if (st.state !== "ready") note.append(sq, "Locked. Click the Passbridge icon to enter a code.");
  else if (r?.ok && !r.accessibility) {
    note.append(sq, "Passbridge Helper needs the Accessibility permission. ", link("Open System Settings", "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"));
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

// ---------- uninstall ----------
$("removeCmd").textContent =
  "launchctl bootout gui/$(id -u)/dev.passbridge.codehelper 2>/dev/null; rm -f ~/Library/LaunchAgents/dev.passbridge.codehelper.plist; " +
  "rm -rf ~/Applications/Passbridge\\ Helper.app ~/Applications/PassbridgeCodeHelper.app ~/Library/Application\\ Support/Passbridge; tccutil reset Accessibility dev.passbridge.codehelper; " +
  "find ~/Library/Application\\ Support -maxdepth 4 -path '*/NativeMessagingHosts/dev.passbridge.*.json' -print -delete";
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
  if (!confirm("Remove Passbridge Helper from this Mac? Passbridge will stop working after Chrome restarts.")) return;
  const r = await rpc("uninstallMacHelper").catch((e) => ({ error: e.message }));
  $("removeNote").textContent = r?.ok ? "Removed" : `Couldn't remove it (${r?.error ?? "no reply"})`;
  if (r?.ok) { $("removeMac").disabled = true; } else { $("macManual").hidden = false; }
});
$("removeExt").addEventListener("click", () => chrome.management.uninstallSelf({ showConfirmDialog: true }).catch(() => {}));
refreshMacUninstall();
