// Setup guide: connect the helper, pair, optional Code Helper, defaults, pinning, install help.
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

// The welcome page asks people to accept the privacy notice and disclaimer first.
const { noticeAccepted } = await chrome.storage.local.get("noticeAccepted");
if (noticeAccepted?.version !== 1) location.replace(chrome.runtime.getURL("src/welcome/welcome.html"));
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

// ---------- facts about this copy ----------
const manifest = chrome.runtime.getManifest();
$("version").textContent = `Version ${manifest.version}`;
$("extId").textContent = chrome.runtime.id;
$("copyKind").textContent = manifest.update_url
  ? "This is the Chrome Web Store copy."
  : chrome.runtime.id === DEV_ID ? "This is the developer copy, loaded from a folder."
  : `This is an unpacked copy with its own ID (${chrome.runtime.id}). The command in step 2 includes it.`;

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

// ---------- navigation ----------
const links = [...document.querySelectorAll(".rail [data-step]")];
const visibleSteps = () => links.filter((a) => a.dataset.step !== "help" && !a.closest("li").hidden).map((a) => a.dataset.step);
const pages = Object.fromEntries([...document.querySelectorAll("section[data-page]")].map((s) => [s.dataset.page, s]));
const { setupSeen = [] } = await chrome.storage.local.get("setupSeen");
const seen = new Set(setupSeen);
let current = null;

function moveMarker() {
  const marker = document.querySelector(".marker");
  const link = links.find((a) => a.dataset.step === current);
  if (!link) { marker.style.opacity = "0"; return; }
  if (getComputedStyle(marker).display === "none") return;
  const rail = document.querySelector(".rail").getBoundingClientRect();
  const r = link.getBoundingClientRect();
  marker.style.transform = `translateY(${r.top - rail.top}px)`;
  marker.style.height = `${r.height}px`;
  marker.style.opacity = "1";
}

function go(step, { animate = true } = {}) {
  if (!pages[step]) step = "start";
  if (step === current) return;
  const order = visibleSteps();
  const prevIdx = order.indexOf(current);
  const nextIdx = order.indexOf(step);
  const forward = nextIdx === -1 || prevIdx === -1 || nextIdx >= prevIdx;
  if (current && order.includes(current) && nextIdx > prevIdx) markSeen(current);

  const from = pages[current];
  const to = pages[step];
  current = step;
  if (location.hash.slice(1) !== step) history.replaceState(null, "", `#${step}`);

  links.forEach((a) => a.classList.toggle("on", a.dataset.step === step));
  moveMarker();
  updatePager();
  onEnter(step);

  const show = () => {
    from?.classList.remove("on");
    to.classList.add("on");
    document.querySelector("main").scrollTo?.({ top: 0 });
    window.scrollTo({ top: 0 });
    if (animate && !reduceMotion) {
      to.animate([{ opacity: 0, transform: `translateY(${forward ? 10 : -10}px)` }, { opacity: 1, transform: "none" }],
        { duration: 320, easing: "cubic-bezier(.2,.75,.25,1)" });
    }
    const h1 = to.querySelector("h1");
    if (h1) { h1.tabIndex = -1; h1.focus({ preventScroll: true }); }
  };
  if (from && animate && !reduceMotion) {
    from.animate([{ opacity: 1 }, { opacity: 0, transform: `translateY(${forward ? -6 : 6}px)` }],
      { duration: 140, easing: "ease-in" }).finished.then(show);
  } else show();
}

function updatePager() {
  const order = visibleSteps();
  const i = order.indexOf(current);
  const pager = $("pager");
  pager.hidden = current === "done";
  $("back").hidden = i <= 0 && current !== "help";
  $("back").textContent = current === "help" ? "Back to setup" : "Back";
  $("next").hidden = current === "help";
  $("next").textContent = i === order.length - 1 ? "Finish" : current === "start" ? "Get started" : "Continue";
  $("skip").hidden = current !== "autocode";
}

let lastStep = "start";
$("back").addEventListener("click", () => {
  if (current === "help") return go(lastStep);
  const order = visibleSteps();
  go(order[Math.max(0, order.indexOf(current) - 1)]);
});
const advance = () => {
  const order = visibleSteps();
  const i = order.indexOf(current);
  if (i === order.length - 1) { markSeen(current); chrome.storage.local.set({ setupDone: true }); go("done"); }
  else go(order[i + 1]);
};
$("next").addEventListener("click", advance);
$("skip").addEventListener("click", advance);
for (const a of document.querySelectorAll('a[href^="#"]:not([data-open])')) {
  a.addEventListener("click", (e) => {
    const step = a.getAttribute("href").slice(1);
    if (!pages[step]) return;
    e.preventDefault();
    if (step === "help" && current !== "help") lastStep = current === "done" ? "pin" : current;
    go(step);
  });
}
addEventListener("hashchange", () => go(location.hash.slice(1)));
addEventListener("resize", moveMarker);
$("closeTab").addEventListener("click", async () => {
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id !== undefined) chrome.tabs.remove(tab.id); else window.close();
});

function markSeen(step) {
  if (seen.has(step)) return;
  seen.add(step);
  chrome.storage.local.set({ setupSeen: [...seen] });
  refreshMarks();
}

// ---------- live status ----------
let status = { state: "offline" };
let helper = null; // Code Helper ping result

function setStatus(el, tone, text) {
  if (el.dataset.tone === tone && el.querySelector(".txt").textContent === text) return;
  el.dataset.tone = tone;
  el.querySelector(".txt").textContent = text;
}

const connected = () => ["locked", "awaiting-pin", "ready"].includes(status.state);

function refreshMarks() {
  const done = {
    start: seen.has("start"),
    connect: connected(),
    pair: status.state === "ready",
    autocode: !!(helper?.ok && helper.accessibility && $("autoCode-box")?.checked) || seen.has("autocode"),
    defaults: seen.has("defaults"),
    pin: seen.has("pin"),
  };
  for (const a of links) a.classList.toggle("done", !!done[a.dataset.step] && a.dataset.step !== current);
}

function explain(error = "") {
  const raw = (error.match(/\(([^()]+)\)\.?\s/)?.[1] ?? error).trim();
  const box = $("connTrouble");
  box.replaceChildren();
  const add = (tag, text) => { const el = document.createElement(tag); el.textContent = text; box.append(el); return el; };
  if (/not found|forbidden/i.test(raw)) {
    add("b", "Chrome isn't allowed to start the helper for Passbridge yet.");
    add("p", platform === "mac" ? "Open Passbridge Helper (or run the Terminal command), then wait a moment. If you already did, do it again: older installs may not include this copy of Passbridge." :
      "Run the installer above. If you already did, run it again from the latest source.");
  } else if (/exited|timed out/i.test(raw)) {
    add("b", "The helper started but stopped answering.");
    add("p", "Check that iCloud Keychain is on (System Settings › your name › iCloud › Passwords). Then quit and reopen Chrome.");
  } else if (/protocol/i.test(raw)) {
    add("b", "This version of macOS uses a pairing method Passbridge doesn't support yet.");
  } else {
    add("b", "Passbridge can't reach the helper.");
  }
  const p = add("p", "Chrome said: ");
  const c = document.createElement("code"); c.textContent = raw || "unknown error"; p.append(c);
  box.hidden = false;
}

let pairShown = null;
let connectSince = Date.now();
function renderConnect() {
  const el = $("connStatus");
  if (connected()) {
    setStatus(el, "ok", status.host === "com.apple.passwordmanager" ? "Connected through Apple's own registration" : "Connected to your Mac's password helper");
    $("connTrouble").hidden = true;
  } else if (status.state === "error") {
    // Give people time to run the command before showing red and troubleshooting.
    const early = /not found|forbidden/i.test(status.error ?? "") && Date.now() - connectSince < 20000;
    setStatus(el, early ? "wait" : "bad", early ? "Waiting for Passbridge Helper · checking every 2 seconds" : "Not connected yet · checking every 2 seconds");
    if (early) $("connTrouble").hidden = true; else explain(status.error);
  } else setStatus(el, "wait", "Connecting…");
}

function renderPair() {
  const el = $("pairStatus");
  const box = $("pairBox");
  const mode = status.state === "ready" ? "ready" : connected() ? "pair" : "blocked";
  if (mode === "ready") setStatus(el, "ok", "Paired. Passbridge is unlocked.");
  else if (mode === "pair") setStatus(el, "warn", status.state === "awaiting-pin" ? "Waiting for the code" : "Ready to pair");
  else setStatus(el, status.state === "error" ? "bad" : "wait", status.state === "error" ? "Not connected. Finish step 2 first." : "Connecting…");
  if (mode === pairShown || (pairShown === "pin" && mode === "pair")) return;
  pairShown = mode;
  box.replaceChildren();
  if (mode === "pair") {
    const b = document.createElement("button");
    b.className = "btn primary"; b.type = "button"; b.textContent = "Show me a code";
    b.addEventListener("click", () => {
      pairShown = "pin";
      const v = pinView({ onUnlocked: () => { status = { ...status, state: "ready" }; renderAll(); } });
      box.replaceChildren(v.root);
      if (!reduceMotion) v.root.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 280, easing: "cubic-bezier(.2,.75,.25,1)" });
      v.start(status.state === "awaiting-pin");
    });
    const hint = document.createElement("p");
    hint.className = "muted";
    hint.textContent = platform === "mac" ? "Your Mac will show the code in a dialog or notification." : "iCloud for Windows will show the code.";
    hint.style.marginTop = "12px";
    box.append(b, hint);
  } else if (mode === "ready") {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "You won't need a code again until Chrome quits or your Mac restarts.";
    box.append(p);
  }
}

function renderHelper() {
  const el = $("helperStatus");
  if (!helper) return setStatus(el, "wait", "Checking…");
  if (helper.ok && helper.accessibility) setStatus(el, "ok", "Code Helper is installed and allowed");
  else if (helper.ok) setStatus(el, "warn", "Installed. Turn on Accessibility for it (step 3 below).");
  else if (helper.error === "agent-not-running") setStatus(el, "warn", "Installed but not running. Run ./mac/install.sh again.");
  else setStatus(el, "wait", "Not installed · checking every 2 seconds");
}

function renderDone() {
  const w = $("doneWarn");
  w.hidden = status.state === "ready";
  w.textContent = connected() ? "Passbridge will ask for a code the first time you open it." :
    "Passbridge isn't connected to your Mac yet. Go back to step 2 when you're ready.";
}

function renderAll() { renderConnect(); renderPair(); renderHelper(); renderDone(); refreshMarks(); }

async function poll() {
  if (document.visibilityState === "visible") {
    try { status = await rpc("status"); } catch (e) { status = { state: "error", error: e.message }; }
    if (current === "autocode") helper = await rpc("codeHelperStatus").catch((e) => ({ error: e.message }));
    renderAll();
  }
  setTimeout(poll, 2000);
}
chrome.runtime.onMessage.addListener((m) => {
  if (m?.type === "state") { status = { ...status, state: m.state, error: m.error }; renderAll(); }
});
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") renderAll(); });

function onEnter(step) {
  if (step === "connect") connectSince = Date.now();
  if (step === "autocode" && !helper) rpc("codeHelperStatus").then((r) => { helper = r; renderAll(); }).catch(() => {});
  refreshMarks();
}

// Code Helper "done" check reads the switch on that page.
document.querySelector('[data-setting="autoCode"]').id = "autoCode-box";

go(location.hash.slice(1) || "start", { animate: false });
requestAnimationFrame(() => document.body.classList.add("ready"));
poll();
