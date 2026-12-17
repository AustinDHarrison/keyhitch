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
    const row = el.closest("label");
    row?.classList.remove("saved-flash"); void row?.offsetWidth; row?.classList.add("saved-flash");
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
$("version").textContent = `Version ${chrome.runtime.getManifest().version}`;
for (const a of document.querySelectorAll("[data-open]")) {
  a.addEventListener("click", (e) => { e.preventDefault(); chrome.tabs.create({ url: a.dataset.open }); });
}
chrome.commands.getAll().then((cmds) => {
  const key = cmds.find((c) => c.name === "_execute_action")?.shortcut;
  $("shortcut").textContent = key ? key.replace(/\+/g, "") : "Not set";
}).catch(() => {});

// ---------- status ----------
function setStatus(el, tone, text) { el.dataset.tone = tone; el.querySelector(".txt").textContent = text; }
const STATE = { ready: ["ok", "Unlocked"], locked: ["warn", "Connected, locked"], "awaiting-pin": ["warn", "Waiting for the code"], offline: ["wait", "Connecting…"] };
async function refreshStatus() {
  const st = await rpc("status").catch((e) => ({ state: "error", error: e.message }));
  const [tone, text] = STATE[st.state] ?? ["bad", "Not connected"];
  setStatus($("connStatus"), tone, text);
  const note = $("connNote");
  note.replaceChildren();
  if (st.state === "error") {
    note.append("Passbridge can't reach your Mac's password helper. ");
    const a = document.createElement("a"); a.href = "../setup/setup.html#connect"; a.textContent = "Fix this in the setup guide";
    note.append(a);
  } else if (st.state === "ready") note.textContent = "Stays unlocked until Chrome quits.";
  else if (st.state === "locked") note.textContent = "Open Passbridge to pair with a code.";

  const r = await rpc("codeHelperStatus").catch(() => null);
  const helper = r?.ok ? (r.accessibility ? ["ok", "Ready"] : ["warn", "Needs Accessibility"]) :
    r?.error === "agent-not-running" ? ["warn", "Installed, not running"] : ["wait", "Not installed"];
  setStatus($("helperStatus"), ...helper);
  $("helperNote").textContent = r?.ok ? (r.accessibility ? "Fills the pairing code for you." : "Turn it on in System Settings › Privacy & Security › Accessibility.") :
    "Optional. Types the pairing code for you.";
  $("codeHelper").textContent = `Status: ${helper[1].toLowerCase()}.`;
  $("helperStatus").querySelector(".pip").parentElement.dataset.tone = helper[0] === "wait" ? "idle" : helper[0];
}
refreshStatus();
setInterval(() => { if (document.visibilityState === "visible" && current === "overview") refreshStatus(); }, 3000);

async function chromeStatus() {
  const r = await rpc("chromePasswordStatus").catch(() => null);
  const el = $("chromeStatus");
  if (!r?.available) { el.textContent = ""; return; }
  el.textContent = r.levelOfControl === "controlled_by_other_extensions" ? "Another extension controls this setting." :
    r.levelOfControl === "not_controllable" ? "Your organization controls this setting." :
    r.value ? "Chrome's prompt is on." : "Chrome's prompt is off.";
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
  $("neverWrap").hidden = !sites.length;
}
renderNever();

const emailsBox = $("myEmails");
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
emailsBox.value = ((await chrome.storage.sync.get({ myEmails: [] })).myEmails ?? []).join("\n");
emailsBox.addEventListener("change", () => {
  const list = [...new Set(emailsBox.value.split(/[\s,;]+/).map((e) => e.trim()).filter((e) => EMAIL_RE.test(e)))];
  emailsBox.value = list.join("\n");
  chrome.storage.sync.set({ myEmails: list });
});

async function renderLearned() {
  const { emails } = await rpc("learnedEmails").catch(() => ({ emails: [] }));
  $("learned").replaceChildren(...emails.map((email) =>
    chip(email, `Stop suggesting ${email}`, async () => { await rpc("forgetLearnedEmail", { email }); renderLearned(); })));
  $("learnedWrap").hidden = !emails.length;
}
renderLearned();

// ---------- sections ----------
const links = [...document.querySelectorAll(".nav [data-step]")];
const pages = Object.fromEntries([...document.querySelectorAll("section[data-page]")].map((p) => [p.dataset.page, p]));
let current = null;

function moveMarker() {
  const marker = document.querySelector(".marker");
  const link = links.find((a) => a.dataset.step === current);
  if (!link || getComputedStyle(marker).display === "none") return;
  const rail = document.querySelector(".rail").getBoundingClientRect();
  const r = link.getBoundingClientRect();
  marker.style.transform = `translateY(${r.top - rail.top}px)`;
  marker.style.height = `${r.height}px`;
  marker.style.opacity = "1";
}

function go(step, animate = true) {
  if (!pages[step]) step = "overview";
  if (step === current) return;
  const order = links.map((a) => a.dataset.step);
  const forward = order.indexOf(step) >= order.indexOf(current);
  const from = pages[current];
  const to = pages[step];
  current = step;
  if (location.hash.slice(1) !== step) history.replaceState(null, "", `#${step}`);
  links.forEach((a) => a.classList.toggle("on", a.dataset.step === step));
  moveMarker();
  if (step === "overview") refreshStatus();
  if (step === "uninstall") refreshMacUninstall();
  const show = () => {
    from?.classList.remove("on");
    to.classList.add("on");
    window.scrollTo({ top: 0 });
    if (animate && !reduceMotion) to.animate([{ opacity: 0, transform: `translateY(${forward ? 8 : -8}px)` }, { opacity: 1, transform: "none" }],
      { duration: 280, easing: "cubic-bezier(.2,.75,.25,1)" });
  };
  if (from && animate && !reduceMotion) from.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 110, easing: "ease-in" }).finished.then(show);
  else show();
}
for (const a of links) a.addEventListener("click", (e) => { e.preventDefault(); go(a.dataset.step); });
addEventListener("hashchange", () => go(location.hash.slice(1)));
addEventListener("resize", moveMarker);
go(location.hash.slice(1) || "overview", false);

// ---------- uninstall ----------
$("removeCmd").textContent =
  "launchctl bootout gui/$(id -u)/dev.passbridge.codehelper 2>/dev/null; rm -f ~/Library/LaunchAgents/dev.passbridge.codehelper.plist; " +
  "rm -rf ~/Applications/PassbridgeCodeHelper.app ~/Library/Application\\ Support/Passbridge; tccutil reset Accessibility dev.passbridge.codehelper; " +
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
  $("restoreNote").textContent = "Done. Chrome's prompt, password menu and address suggestions are back.";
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
  $("removeNote").textContent = r?.ok ? "Removed. You can also move the Passbridge Helper download to the Bin." : `Couldn't remove it (${r?.error ?? "no reply"}). Use the steps below.`;
  if (r?.ok) { $("removeMac").disabled = true; } else { $("macManual").hidden = false; }
});
$("removeExt").addEventListener("click", () => chrome.management.uninstallSelf({ showConfirmDialog: true }).catch(() => {}));
addEventListener("hashchange", () => { if (location.hash === "#uninstall") refreshMacUninstall(); });
if (location.hash === "#uninstall") refreshMacUninstall();
