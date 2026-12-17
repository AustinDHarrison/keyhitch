// Setup, "Circuit": one page. The chain at the top mirrors the live connection; the task under it
// is whichever step isn't done yet, and the page moves on by itself when a live check passes.
import { rpc } from "../ui/rpc.js";
import { pinView } from "../ui/pin.js";

const DEV_ID = "nafclhgdbmcmhnmhkdmmcilioojcbpjm";
// The Mac app built by .github/workflows/mac-app.yml and attached to each release.
const HELPER_DOWNLOAD = "https://github.com/AustinDHarrison/passbridge-chrome/releases/latest/download/Passbridge-Helper.zip";
const STORE_ID = "cpadhoekiamjneflelmcdoieicpdelcf";
const DEFAULTS = { replaceChromePasswords: true, offerToSave: true, inlineSuggestions: true, hideChromeMenu: true,
  lockOnScreenLock: false, autoCode: false };
const BROWSERS = ["Google/Chrome", "Google/Chrome Beta", "Google/Chrome Canary", "Chromium",
  "BraveSoftware/Brave-Browser", "Microsoft Edge", "Arc/User Data", "Vivaldi"];

const $ = (id) => document.getElementById(id);

// The first step asks people to accept the privacy notice and disclaimer (stored with its version).
const NOTICE_VERSION = 1;
const { noticeAccepted } = await chrome.storage.local.get("noticeAccepted");
let accepted = noticeAccepted?.version === NOTICE_VERSION;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- platform ----------
const { os } = await chrome.runtime.getPlatformInfo().catch(() => ({ os: "mac" }));
const platform = os === "win" ? "win" : "mac";
for (const el of document.querySelectorAll("[data-os]")) el.hidden = el.dataset.os !== platform;

// ---------- the Terminal commands ----------
const ids = [...new Set([chrome.runtime.id, DEV_ID, STORE_ID])];
const origins = ids.map((id) => `"chrome-extension://${id}/"`).join(",");
const APPLE_MANIFESTS = ["/Library/Google/Chrome/NativeMessagingHosts", "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts",
  "/Library/Application Support/Chromium/NativeMessagingHosts", "/Library/Microsoft/Edge/NativeMessagingHosts"].map((d) => `"${d}/com.apple.passwordmanager.json"`);
const HELPER_APP = "/System/Library/CoreServices/PasswordManagerBrowserExtensionHelper.app/Contents/MacOS/PasswordManagerBrowserExtensionHelper";
const connectCmd = `(H=
for m in ${APPLE_MANIFESTS.join(" ")}; do
  [ -z "$H" ] && [ -f "$m" ] && H=$(sed -n 's/.*"path"[^"]*"\\([^"]*\\)".*/\\1/p' "$m" | head -n 1)
  case "$H" in /*|"") ;; *) H="$(dirname "$m")/$H" ;; esac
done
for p in "$H" "/System/Cryptexes/App${HELPER_APP}" "${HELPER_APP}"; do [ -n "$p" ] && [ -x "$p" ] && { H=$p; break; }; done
[ -x "$H" ] || { echo "Couldn't find Apple's password helper. Is this macOS 14 or later? Try turning on iCloud Keychain in System Settings."; exit 1; }
echo "Found Apple's helper: $H"
n=0
for b in ${BROWSERS.map((b) => `"${b}"`).join(" ")}; do
  d="$HOME/Library/Application Support/$b"; [ -d "$d" ] || continue
  mkdir -p "$d/NativeMessagingHosts"
  printf '{"name":"dev.passbridge.helper","description":"Apple password helper, registered for Passbridge","path":"%s","type":"stdio","allowed_origins":[${origins}]}\\n' "$H" > "$d/NativeMessagingHosts/dev.passbridge.helper.json"
  echo "Connected: $b"; n=$((n+1))
done
[ $n -gt 0 ] && echo "Done. Go back to Chrome." || echo "No Chrome-based browser found in ~/Library/Application Support.")`;
const removeCmd = `find ~/Library/Application\\ Support -maxdepth 4 -path '*/NativeMessagingHosts/dev.passbridge.helper.json' -print -delete`;
$("cmdConnect").querySelector("pre").textContent = connectCmd;
for (const a of [$("dlHelper"), ...document.querySelectorAll(".dl-link")]) a.href = HELPER_DOWNLOAD;
$("cmdRemove").querySelector("pre").textContent = removeCmd;

for (const btn of document.querySelectorAll(".cmd .copy")) {
  btn.addEventListener("click", async () => {
    await navigator.clipboard.writeText(btn.parentElement.querySelector("pre").textContent);
    btn.textContent = "Copied";
    btn.classList.add("ok");
    clearTimeout(btn._t);
    btn._t = setTimeout(() => { btn.textContent = "Copy"; btn.classList.remove("ok"); }, 1600);
  });
}

// chrome:// links can't be plain anchors.
for (const a of document.querySelectorAll("[data-open]")) {
  a.addEventListener("click", (e) => { e.preventDefault(); chrome.tabs.create({ url: a.dataset.open }); });
}
$("openOptions").addEventListener("click", (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); });
$("showCmd")?.addEventListener("click", () => { $("term").hidden = !$("term").hidden; });

// ---------- facts about this copy ----------
const manifest = chrome.runtime.getManifest();
$("version").textContent = `Version ${manifest.version}`;
$("extId").textContent = chrome.runtime.id;
$("copyKind").textContent = manifest.update_url
  ? "This is the Chrome Web Store copy."
  : chrome.runtime.id === DEV_ID ? "This is the developer copy, loaded from a folder."
  : `This is an unpacked copy with its own ID (${chrome.runtime.id}). The Connect command includes it.`;

chrome.commands.getAll().then((cmds) => {
  const key = cmds.find((c) => c.name === "_execute_action")?.shortcut;
  const label = key ? key.replace(/\+/g, "") : null;
  for (const el of [$("shortcut"), ...document.querySelectorAll(".shortcut-copy")]) {
    if (label) el.textContent = label;
    else el.replaceWith(document.createTextNode("a shortcut you set at chrome://extensions/shortcuts"));
  }
}).catch(() => {});

// ---------- settings switches ----------
const stored = await chrome.storage.sync.get(DEFAULTS);
for (const box of document.querySelectorAll("[data-setting]")) {
  const k = box.dataset.setting;
  box.checked = !!stored[k];
  box.addEventListener("change", () => chrome.storage.sync.set({ [k]: box.checked }));
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  for (const box of document.querySelectorAll("[data-setting]")) {
    if (box.dataset.setting in changes) box.checked = !!changes[box.dataset.setting].newValue;
  }
});

// ---------- terms ----------
const accept = $("accept");
accept.checked = accepted;
const syncAccept = () => { $("acceptGo").disabled = !accept.checked; $("setBefore").toggleAttribute("aria-disabled", !accept.checked); };
accept.addEventListener("change", () => {
  syncAccept();
  if (!accept.checked) { accepted = false; chrome.storage.local.remove("noticeAccepted"); renderAll(); }
});
const saveAccept = () => {
  accepted = true;
  chrome.storage.local.set({ noticeAccepted: { version: NOTICE_VERSION, at: new Date().toISOString() } });
};
$("acceptGo").addEventListener("click", () => { saveAccept(); renderAll(); go(nextStep()); });
$("setBefore").addEventListener("click", (e) => { if (!accept.checked) e.preventDefault(); else saveAccept(); });
syncAccept();

// ---------- live status ----------
let status = { state: "offline" };
let helper = null; // Code Helper ping result
let connectSince = Date.now();
const connected = () => ["locked", "awaiting-pin", "ready"].includes(status.state);
const paired = () => status.state === "ready";

const STEPS = ["terms", "connect", "pair", "finish"];
const LEGACY = { start: "terms", autocode: "pair", defaults: "finish", pin: "finish", done: "finish" };
// The first step that isn't done yet.
const nextStep = () => !accepted ? "terms" : !connected() ? "connect" : !paired() ? "pair" : "finish";
const reachable = (step) => step === "help" || STEPS.indexOf(step) <= STEPS.indexOf(nextStep());

function setLive(el, tone, text) {
  if (el.dataset.tone === tone && el.querySelector(".txt").textContent === text) return;
  el.dataset.tone = tone;
  el.querySelector(".txt").textContent = text;
}

function explain(error = "") {
  const raw = (error.match(/\(([^()]+)\)\.?\s/)?.[1] ?? error).trim();
  const box = $("connTrouble");
  box.replaceChildren();
  const add = (tag, text) => { const el = document.createElement(tag); el.textContent = text; box.append(el); return el; };
  if (/not found|forbidden/i.test(raw)) {
    add("b", "Chrome isn't allowed to start the helper for Passbridge yet.");
    add("p", platform === "mac" ? "Open Passbridge Helper and wait a few seconds. If you already did, open it again: an older version may not include this copy of Passbridge." :
      "Run the installer. If you already did, run it again from the latest source.");
  } else if (/exited|timed out/i.test(raw)) {
    add("b", "Apple's helper started but stopped answering.");
    add("p", "Check that iCloud Keychain is on (System Settings › your name › iCloud › Passwords). Then quit and reopen Chrome.");
  } else if (/protocol/i.test(raw)) {
    add("b", "This version of macOS uses a pairing method Passbridge doesn't support yet.");
  } else {
    add("b", "Passbridge can't reach your Mac's password helper.");
  }
  const p = add("p", "Details for troubleshooting: ");
  const c = document.createElement("code"); c.textContent = raw || "unknown error"; p.append(c);
  box.hidden = false;
}

// The chain: each node is done, the current task, or still to come.
function renderChain() {
  const early = /not found|forbidden/i.test(status.error ?? "") && Date.now() - connectSince < 20000;
  const node = (k, state, text) => {
    const n = document.querySelector(`[data-node="${k}"]`);
    n.classList.toggle("ok", state === "ok"); n.classList.toggle("now", state === "now"); n.classList.toggle("bad", state === "bad");
    if (text) n.querySelector(".st").textContent = text;
  };
  const wire = (k, state) => {
    const w = document.querySelector(`[data-wire="${k}"]`);
    w.classList.toggle("ok", state === "ok"); w.classList.toggle("now", state === "now");
  };
  node("chrome", "ok");
  node("terms", accepted ? "ok" : current === "terms" ? "now" : "", accepted ? "terms accepted" : "accept the terms");
  wire("terms", accepted ? "ok" : "");
  const cState = connected() ? "ok" : status.state === "error" && !early && accepted ? "bad" : nextStep() === "connect" ? "now" : "";
  node("connect", cState, connected() ? "connected" : cState === "bad" ? "not connected" : nextStep() === "connect" ? "waiting for the helper…" : "not connected");
  wire("connect", connected() ? "ok" : nextStep() === "connect" ? "now" : "");
  node("pair", paired() ? "ok" : nextStep() === "pair" ? "now" : "",
    paired() ? "unlocked" : status.state === "awaiting-pin" ? "waiting for the code…" : "pair with a code");
  wire("pair", paired() ? "ok" : nextStep() === "pair" ? "now" : "");
}

function renderConnect() {
  const el = $("connStatus");
  if (connected()) {
    setLive(el, "ok", status.host === "com.apple.passwordmanager" ? "Connected. Moving on to pairing…" : "Connected. Moving on to pairing…");
    $("connTrouble").hidden = true;
  } else if (status.state === "error") {
    // Give people time to open the app before showing red and troubleshooting.
    const early = /not found|forbidden/i.test(status.error ?? "") && Date.now() - connectSince < 20000;
    setLive(el, early ? "wait" : "bad", early ? "Waiting for Passbridge Helper. This page moves on when it connects." : "Not connected yet. Still checking every 2 seconds.");
    if (early) $("connTrouble").hidden = true; else explain(status.error);
  } else setLive(el, "wait", "Connecting…");
}

let pairShown = null;
function renderPair() {
  const el = $("pairStatus");
  const box = $("pairBox");
  const mode = paired() ? "ready" : connected() ? "pair" : "blocked";
  if (mode === "ready") setLive(el, "ok", "Paired. Passbridge can now use your passwords.");
  else if (mode === "pair") setLive(el, "wait", status.state === "awaiting-pin" ? "Waiting for you to enter the code" : "Asking your Mac for a code…");
  else setLive(el, status.state === "error" ? "bad" : "wait", status.state === "error" ? "Not connected yet. Go back to Connect." : "Connecting…");
  if (mode === pairShown || (pairShown === "pin" && mode === "pair")) return;
  pairShown = mode;
  box.replaceChildren();
  if (mode === "pair") {
    // On this page the code boxes are the action, so ask for a code straight away.
    pairShown = "pin";
    const v = pinView({ onUnlocked: () => { status = { ...status, state: "ready" }; renderAll(); } });
    box.replaceChildren(v.root);
    if (current === "pair") v.start(status.state === "awaiting-pin");
    else box._start = () => v.start(status.state === "awaiting-pin");
  }
}

function renderHelper() {
  const el = $("helperStatus");
  if (!el) return;
  if (!helper) return setLive(el, "wait", "Checking…");
  if (helper.ok && helper.accessibility) setLive(el, "ok", "Code Helper is ready");
  else if (helper.ok) setLive(el, "warn", "Installed. It needs the Accessibility permission.");
  else if (helper.error === "agent-not-running") setLive(el, "warn", "Installed but not running. Open Passbridge Helper again.");
  else setLive(el, "wait", "Not installed. It comes with Passbridge Helper.");
}

function renderFinish() {
  $("finishEyebrow").textContent = paired() ? "Connected and unlocked" : "Almost";
  const w = $("doneWarn");
  w.hidden = paired();
  w.textContent = connected() ? "Passbridge will ask for a code the first time you open it." :
    "Passbridge isn't connected to your Mac yet. Go back to Connect when you're ready.";
}

function renderLedger() {
  for (const a of document.querySelectorAll(".ledger [data-step]")) {
    const k = a.dataset.step;
    const i = STEPS.indexOf(k);
    a.classList.toggle("on", k === current);
    a.classList.toggle("done", i >= 0 && i < STEPS.indexOf(nextStep()) && k !== current);
  }
  const i = STEPS.indexOf(current);
  $("stepLabel").textContent = current === "help" ? "Install help" : `Setup · step ${i + 1} of ${STEPS.length}`;
}

function renderAll() { renderChain(); renderConnect(); renderPair(); renderHelper(); renderFinish(); renderLedger(); }

// ---------- moving between tasks ----------
const tasks = Object.fromEntries([...document.querySelectorAll("[data-task]")].map((s) => [s.dataset.task, s]));
let current = null;
let lastStep = "terms";

function go(step, { animate = true } = {}) {
  step = LEGACY[step] ?? step;
  if (!tasks[step] || !reachable(step)) step = nextStep();
  if (step === current) return;
  if (step === "help" && current) lastStep = current;
  tasks[current]?.classList.remove("on", "enter");
  current = step;
  if (location.hash.slice(1) !== step) history.replaceState(null, "", `#${step}`);
  const t = tasks[step];
  t.classList.add("on");
  if (animate && !reduceMotion) { t.classList.remove("enter"); void t.offsetWidth; t.classList.add("enter"); }
  window.scrollTo({ top: 0 });
  t.querySelector("h1")?.focus({ preventScroll: true });
  if (step === "connect") connectSince = Date.now();
  if (step === "pair") { $("pairBox")._start?.(); $("pairBox")._start = null; rpc("codeHelperStatus").then((r) => { helper = r; renderAll(); }).catch(() => {}); }
  if (step === "finish" && paired()) chrome.storage.local.set({ setupDone: true });
  renderAll();
}

for (const h1 of document.querySelectorAll(".task h1")) h1.tabIndex = -1;
for (const a of document.querySelectorAll('a[href^="#"]:not([data-open])')) {
  a.addEventListener("click", (e) => {
    const step = a.getAttribute("href").slice(1);
    if (!tasks[step] && !LEGACY[step]) return;
    e.preventDefault();
    go(step);
  });
}
addEventListener("hashchange", () => go(location.hash.slice(1)));
$("closeTab").addEventListener("click", async () => {
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id !== undefined) chrome.tabs.remove(tab.id); else window.close();
});

// When a live check passes on the step you're looking at, show the tick, then move on.
let advanceTimer = null;
function autoAdvance(before) {
  const after = nextStep();
  if (after === before || current !== before || advanceTimer) return;
  advanceTimer = setTimeout(() => { advanceTimer = null; if (current === before) go(nextStep()); }, 900);
}

async function poll() {
  if (document.visibilityState === "visible") {
    const before = nextStep();
    try { status = await rpc("status"); } catch (e) { status = { state: "error", error: e.message }; }
    if (current === "pair") helper = await rpc("codeHelperStatus").catch((e) => ({ error: e.message }));
    renderAll();
    autoAdvance(before);
  }
  setTimeout(poll, 2000);
}
chrome.runtime.onMessage.addListener((m) => {
  if (m?.type !== "state") return;
  const before = nextStep();
  status = { ...status, state: m.state, error: m.error };
  renderAll();
  autoAdvance(before);
});
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") renderAll(); });

$("version").textContent = `v${manifest.version}`;
go(location.hash.slice(1) || nextStep(), { animate: false });
poll();
