// Setup: three steps (welcome, connect, pair), then done. One task per screen.
// Live checks never move the page: they turn the status line green and unlock the main button,
// and the person presses it. The Mac is only asked for a pairing code when they press Get code.
import { rpc } from "../ui/rpc.js";
import { pinView } from "../ui/pin.js";
import { NOTICE_KEY, NOTICE_VERSION, acceptedVersion, acceptNotice } from "../lib/notice.js";

const DEV_ID = "nafclhgdbmcmhnmhkdmmcilioojcbpjm";
// The Mac app built by .github/workflows/mac-app.yml and attached to each release.
const HELPER_DOWNLOAD = "https://github.com/AustinDHarrison/keyhitch/releases/latest/download/Keyhitch-Helper.dmg";
const STORE_ID = "cpadhoekiamjneflelmcdoieicpdelcf";
const DOWNLOADED = "pb.helperDownloaded";
const BROWSERS = ["Google/Chrome", "Google/Chrome Beta", "Google/Chrome Canary", "Chromium",
  "BraveSoftware/Brave-Browser", "Microsoft Edge", "Arc/User Data", "Dia/User Data", "Vivaldi"];
// Give people time to open the helper before showing a problem.
const PATIENCE_MS = 20000;

const $ = (id) => document.getElementById(id);

let accepted = (await acceptedVersion()) >= NOTICE_VERSION;
let downloaded = !!(await chrome.storage.local.get(DOWNLOADED))[DOWNLOADED];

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
  printf '{"name":"dev.keyhitch.helper","description":"Apple password helper, registered for Keyhitch","path":"%s","type":"stdio","allowed_origins":[${origins}]}\\n' "$H" > "$d/NativeMessagingHosts/dev.keyhitch.helper.json"
  echo "Connected: $b"; n=$((n+1))
done
[ $n -gt 0 ] && echo "Done. Go back to Chrome." || echo "No Chrome-based browser found in ~/Library/Application Support.")`;
const removeCmd = `find ~/Library/Application\\ Support -maxdepth 4 \\( -path '*/NativeMessagingHosts/dev.keyhitch.helper.json' -o -path '*/NativeMessagingHosts/dev.passbridge.helper.json' \\) -print -delete`;
$("cmdConnect").querySelector("pre").textContent = connectCmd;
$("cmdRemove").querySelector("pre").textContent = removeCmd;
$("dlHelper").href = HELPER_DOWNLOAD;
$("dlHelper").addEventListener("click", () => {
  downloaded = true;
  chrome.storage.local.set({ [DOWNLOADED]: true });
  render();
});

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

// ---------- facts about this copy ----------
const manifest = chrome.runtime.getManifest();
$("version").textContent = `Version ${manifest.version}`;
$("extId").textContent = chrome.runtime.id;
$("copyKind").textContent = manifest.update_url
  ? "This is the Chrome Web Store copy."
  : chrome.runtime.id === DEV_ID ? "This is the developer copy, loaded from a folder."
  : `This is an unpacked copy with its own ID (${chrome.runtime.id}). The Terminal command includes it.`;

chrome.commands.getAll().then((cmds) => {
  const key = cmds.find((c) => c.name === "_execute_action")?.shortcut;
  if (key) $("shortcut").textContent = key.replace(/\+/g, "");
  else $("shortcut").replaceWith(document.createTextNode("a shortcut you set at chrome://extensions/shortcuts"));
}).catch(() => {});

// A Mac-style clock for the menu bar picture.
const now = new Date();
$("clock").textContent = now.toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(/,/g, "");

// ---------- live status ----------
let status = { state: "offline" };
let current = null;
let connectSince = Date.now();
let asked = false; // pressed Get code on this visit
let pin = null;
const connected = () => ["locked", "awaiting-pin", "ready"].includes(status.state);
const paired = () => status.state === "ready";

const STEPS = ["welcome", "connect", "pair"];
const LEGACY = { terms: "welcome", start: "welcome", autocode: "pair", defaults: "done", finish: "done", pin: "done" };
const isDone = { welcome: () => accepted, connect: connected, pair: paired };
const firstOpen = () => STEPS.find((k) => !isDone[k]()) ?? "done";
// The next step after this one that still needs doing.
const after = (step) => STEPS.slice(STEPS.indexOf(step) + 1).find((k) => !isDone[k]()) ?? "done";
const reachable = (step) => step === "help" || step === "welcome" || (accepted && (step !== "done" || connected()));

const tasks = Object.fromEntries([...document.querySelectorAll("[data-task]")].map((s) => [s.dataset.task, s]));
const pics = Object.fromEntries([...document.querySelectorAll("[data-pic]")].map((s) => [s.dataset.pic, s]));

// ---------- the status line ----------
function setStatus(tone, text, { detail = "", resend = false } = {}) {
  const el = $("status");
  el.dataset.tone = tone ?? "";
  const sig = $("sig");
  const want = tone === "ok" ? "tick" : tone ? `pip ${tone === "wait" ? "live" : ""}` : "";
  if (sig.dataset.kind !== want) {
    sig.dataset.kind = want;
    sig.replaceChildren();
    if (tone === "ok") sig.append(Object.assign(document.createElement("span"), { className: "tickmark" }));
    else if (tone) sig.append(Object.assign(document.createElement("span"), { className: `pip ${tone === "wait" ? "live" : ""}` }));
  }
  $("statusTxt").textContent = text ?? "";
  $("resend").hidden = !resend;
  const d = $("statusDetail");
  if (typeof detail === "string") d.textContent = detail; else d.replaceChildren(...detail);
}

// One sentence on what is wrong, and the raw error for troubleshooting.
function problem(error = "") {
  const raw = (error.match(/\(([^()]+)\)\.?\s/)?.[1] ?? error).trim();
  const code = document.createElement("code"); code.textContent = raw || "unknown error";
  let say = "Keyhitch can't reach your Mac's password helper. ";
  if (/not found|forbidden/i.test(raw)) say = platform === "mac"
    ? "Chrome isn't allowed to start the helper yet. Open Keyhitch Helper, or open it again if you already did. "
    : "Chrome isn't allowed to start the helper yet. Run the installer, or run it again. ";
  else if (/exited|timed out/i.test(raw)) say = "Apple's helper stopped answering. Check iCloud Keychain is on, then quit and reopen Chrome. ";
  else if (/protocol/i.test(raw)) say = "This version of macOS pairs in a way Keyhitch doesn't support yet. ";
  return [document.createTextNode(say), code];
}

// ---------- render ----------
function render() {
  const step = current;
  document.body.classList.toggle("in-help", step === "help");
  $("stage").hidden = step === "help";
  $("help").hidden = step !== "help";
  if (step === "help") return;

  const i = STEPS.indexOf(step);
  const done = step === "done";
  $("stepLabel").textContent = done ? "Setup complete" : `Step ${i + 1} of 3 · ${["Welcome", "Connect", "Pair"][i]}`;
  document.querySelectorAll(".segs i").forEach((seg, k) => {
    seg.className = done || k < i ? "done" : k === i ? "now" : "";
  });

  // the main button
  const primary = $("primary");
  primary.hidden = done;
  $("tourBtn").hidden = !done;
  $("closeBtn").hidden = !done;
  $("backBtn").hidden = done || i <= 0;
  primary.textContent = "Continue";
  primary.disabled = false;

  if (step === "welcome") {
    primary.disabled = !$("accept").checked;
    setStatus(null, "");
  }

  if (step === "connect") {
    primary.disabled = !connected();
    const early = Date.now() - connectSince < PATIENCE_MS;
    if (connected()) setStatus("ok", "Connected to your Mac");
    else if (status.state === "error" && !early) setStatus("bad", "Not connected yet. Still checking every 2 seconds.", { detail: problem(status.error) });
    else setStatus("wait", platform === "mac" ? "Waiting for Keyhitch Helper" : "Waiting for the installer");
  }

  if (step === "pair") {
    if (paired()) {
      setStatus("ok", "Paired. Keyhitch can use your passwords.");
      $("banner").classList.add("on");
    } else if (!connected()) {
      primary.disabled = true;
      setStatus("bad", "Not connected to your Mac.", { detail: "Go back to Connect." });
    } else if (!asked) {
      primary.textContent = "Get code";
      setStatus(null, "");
    } else {
      primary.disabled = true;
      setStatus("wait", "Code sent to your Mac", { resend: true });
    }
    $("banner").classList.toggle("on", asked || paired());
    $("pairPicLbl").textContent = asked || paired() ? "On your Mac now" : "Where the code will appear";
  }

  if (done) {
    const w = $("doneWarn");
    w.hidden = paired();
    w.textContent = connected() ? "Keyhitch will ask for a code the first time you open it." : "Keyhitch isn't connected to your Mac yet.";
    setStatus(paired() ? "ok" : null, paired() ? "Connected and unlocked" : "");
  }

  // connect picture
  const ok = connected();
  $("chain").classList.toggle("ok", ok);
  $("chain").classList.toggle("wait", !ok);
  for (const k of ["helper", "apple"]) document.querySelector(`[data-tile="${k}"]`).classList.toggle("ok", ok);
  $("stHelper").textContent = ok ? "connected" : "not open yet";
  $("stApple").textContent = ok ? "reachable" : "waiting";
  $("tdDownload").classList.toggle("done", downloaded || ok);
  $("tdDownloadNote").textContent = downloaded || ok ? "Open it, then drag Keyhitch Helper to Applications." : "A small Mac app, from the Keyhitch releases on GitHub.";
  $("tdOpen").classList.toggle("done", ok);
  $("tdLink").classList.toggle("done", ok);
  $("tdLinkNote").textContent = ok ? "Connected. You can close Keyhitch Helper's window." : "One click. It registers Apple's password helper for Chrome, Edge and Brave.";
  $("tdWin")?.classList.toggle("done", ok);
}

function go(step, { focus = true } = {}) {
  step = LEGACY[step] ?? step;
  if (!tasks[step] && step !== "help") step = firstOpen();
  if (!reachable(step)) step = firstOpen();
  if (step === current) return render();
  current = step;
  if (location.hash.slice(1) !== step) history.replaceState(null, "", `#${step}`);
  for (const [k, el] of Object.entries(tasks)) el.classList.toggle("on", k === step);
  for (const [k, el] of Object.entries(pics)) el.classList.toggle("on", k === step);
  window.scrollTo({ top: 0 });
  if (focus) tasks[step]?.querySelector("h1")?.focus({ preventScroll: true });
  if (step === "connect") connectSince = Date.now();
  if (step === "done" && paired()) chrome.storage.local.set({ setupDone: true });
  render();
}

// ---------- actions ----------
const accept = $("accept");
accept.checked = accepted;
accept.addEventListener("change", () => {
  if (!accept.checked && accepted) { accepted = false; chrome.storage.local.remove(NOTICE_KEY); }
  render();
});
$("setBefore").addEventListener("click", (e) => {
  if (!accept.checked) { e.preventDefault(); accept.focus(); return; }
  accepted = true; acceptNotice();
});

function askForCode(force = false) {
  asked = true;
  if (!pin) {
    pin = pinView({ onUnlocked: () => { status = { ...status, state: "ready" }; render(); } });
    $("codeSlot").replaceChildren(pin.root);
  }
  if (force) rpc("requestPin", { force: true }).catch(() => {}).finally(() => pin.root.querySelector(".pin-box")?.focus());
  else pin.start(status.state === "awaiting-pin");
  render();
}

$("primary").addEventListener("click", () => {
  if (current === "welcome") { accepted = true; acceptNotice(); go(after("welcome")); return; }
  if (current === "pair" && !asked && !paired() && connected()) { askForCode(); return; }
  go(after(current));
});
$("resend").addEventListener("click", () => askForCode(true));
$("backBtn").addEventListener("click", () => go(STEPS[Math.max(0, STEPS.indexOf(current) - 1)]));
$("closeBtn").addEventListener("click", async () => {
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id !== undefined) chrome.tabs.remove(tab.id); else window.close();
});
let beforeHelp = null;
$("helpLink").addEventListener("click", (e) => { e.preventDefault(); beforeHelp = current; go("help"); });
$("helpBack").addEventListener("click", (e) => { e.preventDefault(); go(beforeHelp ?? firstOpen()); });
for (const h1 of document.querySelectorAll(".task h1")) h1.tabIndex = -1;
addEventListener("hashchange", () => go(location.hash.slice(1)));

// ---------- polling: updates the page in place, never changes the step ----------
async function poll() {
  if (document.visibilityState === "visible") {
    try { status = await rpc("status"); } catch (e) { status = { state: "error", error: e.message }; }
    render();
  }
  setTimeout(poll, 2000);
}
chrome.runtime.onMessage.addListener((m) => {
  if (m?.type !== "state") return;
  status = { ...status, state: m.state, error: m.error };
  render();
});

try { status = await rpc("status"); } catch (e) { status = { state: "error", error: e.message }; }
go(location.hash.slice(1) || firstOpen(), { focus: false });
setTimeout(poll, 2000);
