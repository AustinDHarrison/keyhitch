import { groupCode, h, rpc, siteIcon, totpRemaining } from "../ui/rpc.js";
import { icon } from "../ui/icons.js";
import { pinView } from "../ui/pin.js";
import { makePassword } from "../lib/passwords.js";
import { PINS_KEY, USED_KEY, rankLogins } from "../lib/rank.js";
import { showGuardNotice } from "../guard/popup-notice.js";
import { breachRows, breachLabel } from "./breaches.js";

const $ = (id) => document.getElementById(id);
const main = $("main");
const slot = $("headSlot");
let site = { hostname: null };
let data = { logins: [], codes: [] };
let browsing = null; // a hostname the user looked up, if not the current tab's
let sel = 0;
// Revealed codes: one Touch ID fetches every code for the site. They're good for the 30 s window
// they were fetched in; after that the code shows struck through with a refresh button.
const revealed = new Map(); // username -> code
let revealedWindow = -1;
let revealedAt = 0;
const fresh = () => (Date.now() - revealedAt < 350 ? "fresh" : "");
const windowNow = () => Math.floor(Date.now() / 30000);
const codesExpired = () => revealed.size > 0 && windowNow() !== revealedWindow;

$("lock").append(icon("lock", 16));
$("gen").append(icon("wand", 16));
$("more").append(icon("more", 16));
$("settings").append(icon("gear", 16));

let health = { issues: [], tips: [], checked: 0 };
const issueFor = (hostname, username) => health.issues.find((i) => i.username === username &&
  (i.hostname === hostname || i.hostname.endsWith(`.${hostname}`) || hostname.endsWith(`.${i.hostname}`)));
const ISSUE_LABEL = { breached: "Leaked", reused: "Reused", weak: "Weak" };
async function refreshHealth() {
  health = await rpc("healthSummary").catch(() => health);
  const n = health.issues.length;
  $("health").hidden = health.enabled === false && !health.breaches?.length;
  $("health").classList.toggle("alert", n > 0 || health.breaches?.length > 0);
  // Say what the problem is, not just how many: "1 reused password", "2 weak passwords", "3 passwords to change".
  const kinds = new Set(health.issues.map((i) => (i.breached > 0 ? "leaked" : i.reusedOn?.length ? "reused" : "weak")));
  const kind = kinds.size === 1 ? [...kinds][0] : null;
  $("health").textContent = !n || health.breaches?.length ? breachLabel(health.breaches) : kind ? `${n} ${kind} password${n === 1 ? "" : "s"}` : `${n} passwords to change`;
  $("health").title = n ? "See which passwords to change, and open each site's change-password page" : "Weak, reused and leaked password checks";
}

function toast(text, ok = true) {
  const t = $("toast");
  t.textContent = text;
  t.classList.toggle("bad", !ok);
  t.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove("show"), 1600);
}

const stateLabel = { ready: "Connected", locked: "Locked", "awaiting-pin": "Enter the code", offline: "Connecting", error: "Not connected" };
function setState(state) {
  $("lock").hidden = state !== "ready";
  $("state").className = `state ${state}`;
  $("state").textContent = stateLabel[state] ?? state;
}

function setChip(hostname) {
  const chip = $("chip");
  chip.hidden = !hostname;
  chip.textContent = hostname ?? "";
  const insecure = hostname && hostname === site.hostname && !site.secure;
  chip.classList.toggle("warn", !!insecure);
  chip.title = insecure ? "This page isn't secure (http), so Keyhitch won't fill it. You can still copy." : "The website you're on";
}
const setTitle = (text) => slot.replaceChildren(h("span", { class: "title" }, text));

async function boot() {
  site = await rpc("currentSite");
  setChip(site.hostname);
  showGuardNotice($("guard"), site.tabId);
  const status = await rpc("status");
  setState(status.state);
  if (status.state === "error") return showError(status.error);
  if (status.state === "ready") return showList();
  return showPin(status.state === "awaiting-pin");
}

// Chrome's own error text means little to most people; say what it means and keep the original as detail.
function plainError(text = "") {
  if (/not found|forbidden/i.test(text)) return "Keyhitch isn't connected to your Mac's password helper yet. Setup takes about a minute.";
  if (/exited|timed out/i.test(text)) return "Your Mac's password helper stopped answering. Check that iCloud Keychain is on, then quit and reopen Chrome.";
  return "Keyhitch can't reach your Mac's password helper right now.";
}

function showError(text) {
  setTitle("Can't reach your Mac");
  main.replaceChildren(h("div", { class: "pane" },
    h("p", { style: "margin:0" }, plainError(text)),
    text ? h("p", { class: "note", style: "margin-top:6px" }, `Details: ${text}`) : null,
    h("div", { class: "err-acts" },
      h("button", { class: "btn primary", onclick: () => { chrome.tabs.create({ url: chrome.runtime.getURL("src/setup/setup.html#connect") }); window.close(); } }, "Open setup"),
      h("button", { class: "btn", onclick: () => location.reload() }, "Try again"))));
}

function showPin(alreadyRequested) {
  lastView = () => showPin(true);
  setTitle("Pair with your Mac");
  const v = pinView({ onUnlocked: () => { setState("ready"); showList(); } });
  main.replaceChildren(v.root);
  v.start(alreadyRequested);
}

// A small SVG ring for the 30 s code window. Redrawn once a second with the rest of the view,
// so nothing animates a non-composited property.
function ring(left, size = 26) {
  const r = 12, c = 2 * Math.PI * r;
  const span = h("span", { class: `ring ${left <= 5 ? "low" : ""}`, title: `${left}s left` });
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 30 30" aria-hidden="true"><circle class="track" cx="15" cy="15" r="${r}" fill="none" stroke-width="3"/><circle class="bar" cx="15" cy="15" r="${r}" fill="none" stroke-width="3" stroke-dasharray="${c.toFixed(2)}" stroke-dashoffset="${(c * (1 - left / 30)).toFixed(2)}"/></svg>`;
  return span;
}

async function prefs() {
  const r = await chrome.storage.local.get([PINS_KEY, USED_KEY]);
  return { pins: r[PINS_KEY] ?? {}, used: r[USED_KEY] ?? {} };
}

async function showList() {
  lastView = showList;
  const input = h("input", { type: "search", spellcheck: "false", "aria-label": "Search logins",
    placeholder: site.hostname ? "Search, or type another site" : "Type a site, e.g. github.com" });
  slot.replaceChildren(input);
  const heroBox = h("div");
  const list = h("div", { class: "list", role: "listbox" });
  main.replaceChildren(heroBox, list);
  let pref = await prefs();

  const host = () => browsing ?? site.hostname;
  const canFill = () => !browsing && site.secure && site.tabId !== undefined;

  const load = async (hostname) => {
    browsing = hostname === site.hostname ? null : hostname;
    setChip(hostname);
    revealed.clear();
    revealedWindow = -1;
    heroBox.replaceChildren();
    list.replaceChildren(h("div", { class: "skeleton" }), h("div", { class: "skeleton" }));
    try { data = hostname ? { ...(await rpc("logins", { hostname })), codes: [] } : { logins: [], codes: [] }; }
    catch (e) {
      if (e.state === "locked") return showPin(false);
      list.replaceChildren(h("div", { class: "empty" }, e.message)); return;
    }
    render();
    refreshHealth().then(render);
    if (!hostname) return;
    const forHost = hostname;
    rpc("codes", { hostname, tabId: browsing ? undefined : site.tabId }).then(({ codes }) => {
      if ((browsing ?? site.hostname) !== forHost || !codes.length) return;
      data.codes = codes;
      render();
    }).catch(() => {});
  };

  const section = (title, n) => h("div", { class: "section eyebrow" }, h("span", {}, title), h("span", {}, n == null ? "↑↓" : String(n)));
  const sameUser = (a, b) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
  const codeFor = (l) => data.codes.find((c) => sameUser(c.username, l.username));
  const issueOf = (l) => issueFor(l.sites[0] ?? host() ?? "", l.username) ?? issueFor(host() ?? "", l.username);
  const issueTag = (l) => { const i = issueOf(l); return i ? h("span", { class: `tag ${i.issues[0] === "breached" ? "danger" : "warn"}` }, ISSUE_LABEL[i.issues[0]]) : null; };

  const togglePin = async (l) => {
    const pins = { ...pref.pins };
    const key = host();
    if (sameUser(pins[key], l.username)) { delete pins[key]; toast(`No default login for ${key}`); }
    else { pins[key] = l.username; toast(`${l.username || "This login"} is the default on ${key}`); }
    await chrome.storage.local.set({ [PINS_KEY]: pins });
    pref = await prefs();
    render();
  };

  // The code area inside the top login.
  const heroCode = (c) => {
    const code = revealed.get(c.username);
    if (!code) return h("div", { class: "hero-code" },
      h("span", { class: "code hidden" }, "••• •••"),
      h("button", { class: "btn reveal", title: "Show the verification code (asks for Touch ID)", onclick: () => revealAll() }, "Show code", h("kbd", {}, "⌘⇧O")));
    if (codesExpired()) return h("div", { class: "hero-code" },
      h("span", { class: "code expired" }, groupCode(code)),
      h("button", { class: "btn reveal", title: "Get a new verification code (asks for Touch ID)", onclick: () => revealAll() }, icon("refresh", 14), "New code"));
    const left = totpRemaining();
    return h("div", { class: `hero-code ${fresh()}` }, ring(left), h("span", { class: "code" }, groupCode(code)), h("span", { class: "secs" }, `${left}s`));
  };

  const heroView = (l) => {
    const c = codeFor(l);
    const pinned = sameUser(pref.pins[host()], l.username);
    const fillable = canFill();
    const el = h("section", { class: "hero", "aria-label": "Top login" },
      h("div", { class: "hero-head" },
        h("span", { class: "eyebrow" }, fillable ? "Ready to fill" : "Copy only on this page"),
        issueTag(l),
        h("button", { class: `icon-btn ${pinned ? "on" : ""}`, title: pinned ? "Default for this site. Press to unpin." : "Make this the default for this site",
          "aria-pressed": pinned ? "true" : "false", onclick: () => togglePin(l) }, icon("pin", 14)),
        h("button", { class: "icon-btn", title: "Edit in Apple's Passwords app", onclick: () => openInPasswords(l) }, icon("edit", 14))),
      h("div", { class: "hero-user", title: l.username || "" }, l.username || "(no username)"),
      h("div", { class: "hero-site" }, `Saved for ${l.sites?.[0] ?? host()}`,
        fillable && (l.sites?.[0] ?? host()) !== host() ? h("span", { class: "muted" }, ` · filling ${host()}`) : null),
      c ? heroCode(c) : null,
      h("div", { class: "keys" },
        fillable
          ? h("button", { class: "key primary", title: "Fill the username and password on this page", onclick: () => fill(l) }, h("span", {}, "Fill login"), h("kbd", {}, "↵"))
          : h("button", { class: "key primary", onclick: () => copyLogin(l, "password") }, h("span", {}, "Copy password"), h("kbd", {}, "↵")),
        h("button", { class: "key", title: fillable ? "Copy password (⌘C)" : "Copy username (⌘⇧C)", onclick: () => (fillable ? copyLogin(l, "password") : copyLogin(l, "username")) },
          h("span", {}, fillable ? "Copy password" : "Copy username"), h("kbd", {}, fillable ? "⌘C" : "⌘⇧C")),
        c ? h("button", { class: "key", title: fillable ? "Fill the verification code on this page (⌘⇧O)" : "Copy the verification code (⌘⇧O)", onclick: () => (fillable ? fillCode(c) : copyCode(c)) }, h("span", {}, fillable ? "Fill code" : "Copy code"), h("kbd", {}, "⌘⇧O"))
          : h("button", { class: "key", title: fillable ? "Copy username (⌘⇧C)" : "Copy password (⌘C)", onclick: () => copyLogin(l, fillable ? "username" : "password") }, h("span", {}, fillable ? "Copy username" : "Copy password"), h("kbd", {}, fillable ? "⌘⇧C" : "⌘C"))));
    el.item = { type: "login", value: l, hero: true };
    return el;
  };

  const loginRow = (l, withCode) => {
    const c = codeFor(l);
    const code = c && revealed.get(c.username);
    const row = h("div", { class: "row", role: "option" },
      h("div", { class: "txt" },
        h("div", { class: "u", title: l.username || "" }, l.username || "(no username)"),
        h("div", { class: "s" }, h("span", {}, l.sites.join(", ") || host()), issueTag(l),
          withCode && c ? h("span", {}, code && !codesExpired() ? groupCode(code) : "Code") : null)),
      h("div", { class: "acts" },
        h("button", { class: "icon-btn", title: "Make default for this site", onclick: (e) => { e.stopPropagation(); togglePin(l); } }, icon("pin", 15)),
        h("button", { class: "icon-btn", title: "Copy username (⌘⇧C)", onclick: (e) => { e.stopPropagation(); copyLogin(l, "username"); } }, icon("user", 15)),
        h("button", { class: "icon-btn", title: "Copy password (⌘C)", onclick: (e) => { e.stopPropagation(); copyLogin(l, "password"); } }, icon("copy", 15)),
        canFill() ? h("button", { class: "icon-btn", title: "Fill login (↵)", onclick: (e) => { e.stopPropagation(); fill(l); } }, icon("fill", 15)) : null));
    row.item = { type: "login", value: l };
    row.addEventListener("click", () => (canFill() ? fill(l) : copyLogin(l, "password")));
    return row;
  };

  const codeRow = (c) => {
    const code = revealed.get(c.username);
    const expired = code && codesExpired();
    const left = totpRemaining();
    const row = h("div", { class: `row otp ${expired ? "expired" : ""} ${code && !expired ? fresh() : ""}`, role: "option" },
      h("div", { class: "txt" },
        h("div", { class: "u", title: c.username || c.domain || "" }, c.username || c.domain || "(account)"),
        h("div", { class: "s" }, expired ? "Expired. Press for a new code" : `Verification code · ${c.domain || host()}`)),
      h("div", { class: "code-wrap" },
        code && !expired ? ring(left, 18) : null,
        h("span", { class: `code ${code && !expired ? "" : "hidden"}` }, code ? groupCode(code) : "••• •••"),
        expired
          ? h("button", { class: "icon-btn", title: "Get a new code (asks for Touch ID)", onclick: (e) => { e.stopPropagation(); revealAll(); } }, icon("refresh", 15))
          : h("button", { class: "icon-btn", title: "Copy code (⌘⇧O)", onclick: (e) => { e.stopPropagation(); copyCode(c); } }, icon("copy", 15))));
    row.item = { type: "otp", value: c };
    row.addEventListener("click", () => (expired ? revealAll() : canFill() ? fillCode(c) : copyCode(c)));
    return row;
  };

  const render = () => {
    const q = input.value.trim().toLowerCase();
    const searching = q.length > 0 && !browsing;
    const match = (u, extra = []) => !q || browsing || u.toLowerCase().includes(q) || extra.some((s) => s.includes(q));
    const logins = data.logins.filter((l) => match(l.username, l.sites));
    const codes = data.codes.filter((c) => match(c.username, [c.domain]));
    const looksLikeSite = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(q) && q !== host();
    const used = pref.used[(host() ?? "").toLowerCase()]?.username;
    const ranked = searching ? { top: null, rest: logins } : rankLogins(logins, { hostname: host(), pinned: pref.pins[host()], lastUsed: used });

    heroBox.replaceChildren(...(ranked.top ? [heroView(ranked.top)] : []));
    const rows = [];
    if (ranked.rest.length) {
      const title = searching ? `${ranked.rest.length} result${ranked.rest.length === 1 ? "" : "s"}` : ranked.top ? "Also on this site" : "Logins";
      rows.push(section(title), ...ranked.rest.map((l) => loginRow(l, !ranked.top || searching)));
    }
    // Codes whose account has no saved password here get their own rows.
    const orphans = codes.filter((c) => !data.logins.some((l) => sameUser(l.username, c.username)));
    if (orphans.length) rows.push(section("Verification codes", orphans.length), ...orphans.map(codeRow));
    if (looksLikeSite) rows.push(section("Other sites", 1), Object.assign(h("div", { class: "row lookup", onclick: () => load(q) },
      h("div", { class: "txt" }, h("div", { class: "u" }, `Look up ${q}`), h("div", { class: "s" }, "Saved logins and codes"))), { item: { type: "site" } }));
    if (!rows.length && !ranked.top) rows.push(h("div", { class: "empty" },
      data.logins.length || data.codes.length ? "No logins match." : host() ? `No saved logins for ${host()} in Apple Passwords.` : "Type a website to look up its logins."));
    if (browsing) rows.push(Object.assign(h("div", { class: "row back", onclick: () => { input.value = ""; load(site.hostname); } },
      h("div", { class: "txt" }, h("div", { class: "u" }, `Back to ${site.hostname ?? "current tab"}`))), { item: { type: "back" } }));
    // Re-rendering (every second while codes count down) must not move the scroll position.
    const prevSel = sel, listTop = list.scrollTop;
    list.replaceChildren(...rows);
    sel = Math.min(prevSel, Math.max(selectable().length - 1, 0));
    highlight(false);
    list.scrollTop = listTop;
  };

  // The top login counts as the first item for the keyboard.
  const selectable = () => [...heroBox.querySelectorAll(".hero"), ...list.querySelectorAll(".row")];
  const highlight = (scroll = true) => selectable().forEach((r, i) => {
    r.classList.toggle("sel", i === sel && !r.item?.hero);
    if (scroll && i === sel) r.scrollIntoView({ block: "nearest" });
  });

  const openInPasswords = async (l) => {
    const hostname = l.sites[0] ?? host();
    const res = await rpc("openInPasswords", { hostname }).catch((e) => ({ error: e.message }));
    if (res.error === "no-helper") return toast("Editing needs the Keyhitch Helper app on your Mac", false);
    if (res.error === "old-helper") return toast("Update Keyhitch Helper to edit from here", false);
    if (res.error) return toast(res.error, false);
    if (res.search) { window.close(); return; }
    toast(res.opened === "settings" ? `Opened Passwords settings. Search for ${hostname}` : `Opened Passwords. Search for ${hostname}`);
  };

  const copyLogin = async (l, field) => {
    try {
      const { text } = await rpc("copy", { hostname: host(), login: l, field });
      if (field === "password") await copyText(text, "password");
      else { await writeClipboard(text); toast("Username copied"); }
    } catch (e) { toast(e.message, false); }
  };
  const fill = async (l) => {
    try { await rpc("fill", { tabId: site.tabId, hostname: site.hostname, login: l }); window.close(); }
    catch (e) { toast(e.message, false); }
  };
  // One Touch ID for all of this site's codes.
  let revealing = null;
  const revealAll = () => (revealing ??= (async () => {
    try {
      const { codes } = await rpc("otpCodesAll", { hostname: host(), tabId: browsing ? undefined : site.tabId });
      revealed.clear();
      codes.forEach((x) => revealed.set(x.username, x.code));
      revealedWindow = windowNow();
      revealedAt = Date.now();
      render();
      if (!codes.length) toast("No code came back. Try again and approve Touch ID.", false);
    } catch (e) { toast(e.message, false); }
    finally { revealing = null; }
  })());
  const getCode = async (c) => {
    if (!revealed.has(c.username) || codesExpired()) await revealAll();
    const code = revealed.get(c.username);
    if (!code) throw new Error(`No code came back for ${c.username || "this account"}`);
    return code;
  };
  const copyCode = async (c) => {
    try { await copyText(await getCode(c), "code"); }
    catch (e) { toast(e.message, false); }
  };
  const fillCode = async (c) => {
    const known = !codesExpired() ? revealed.get(c.username) : undefined;
    try { await rpc("fillCode", { tabId: site.tabId, hostname: site.hostname, username: c.username, code: known }); window.close(); }
    catch (e) { toast(e.message, false); }
  };

  // Countdown rings. When the window ends codes turn into "refresh" (each refresh needs Touch ID,
  // so it isn't done automatically).
  clearInterval(showList.tick); // one ticker, even after coming back to the list
  showList.tick = setInterval(() => { if (revealed.size) render(); }, 1000);

  input.addEventListener("input", () => { sel = 0; render(); });
  input.addEventListener("keydown", (e) => {
    const items = selectable();
    const cur = items[sel]?.item;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "ArrowDown") { sel = Math.min(sel + 1, items.length - 1); highlight(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { sel = Math.max(sel - 1, 0); highlight(); e.preventDefault(); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (cur?.hero) canFill() ? fill(cur.value) : copyLogin(cur.value, "password");
      else items[sel]?.click();
    } else if (mod && e.shiftKey && e.key.toLowerCase() === "o") {
      const c = cur?.type === "otp" ? cur.value : data.codes.find((x) => sameUser(x.username, cur?.value?.username)) ?? data.codes[0];
      if (c) canFill() ? fillCode(c) : copyCode(c); e.preventDefault();
    } else if (mod && e.key.toLowerCase() === "c" && input.selectionStart === input.selectionEnd) {
      if (cur?.type === "login") { copyLogin(cur.value, e.shiftKey ? "username" : "password"); e.preventDefault(); }
      else if (cur?.type === "otp") { copyCode(cur.value); e.preventDefault(); }
    }
  });

  input.focus();
  await load(site.hostname);
}

// Password generator (works locked or unlocked; nothing is saved until you submit a form).
let lastView = null;
const back = () => h("button", { class: "icon-btn", title: "Back", "aria-label": "Back", onclick: () => lastView?.() }, icon("arrowLeft", 15));
async function showGenerator() {
  if (main.querySelector(".gen")) return lastView?.();
  setTitle("Strong password");
  let { passwordStyle: style } = await chrome.storage.sync.get({ passwordStyle: "apple" });
  let pw = "", siteRules = false;
  const rulesNote = h("div", { class: "note" });
  const make = async () => {
    ({ password: pw, siteRules } = await makePassword({ style, hostname: site.hostname }));
    paint();
    rulesNote.textContent = siteRules ? `Made to fit ${site.hostname}'s password rules.` : "";
    rulesNote.hidden = !siteRules;
  };
  const pwEl = h("div", { class: "pw" });
  const paint = () => pwEl.replaceChildren(...[...pw].map((c) => (/\d/.test(c) ? h("span", { class: "dg" }, c) : c)));
  await make();
  const styles = h("div", { class: "seg", role: "group", "aria-label": "Style" }, ...[["apple", "Letters and digits"], ["words", "Words"]].map(([v, label]) => {
    const b = h("button", { type: "button", "aria-pressed": String(v === style), onclick: () => {
      style = v;
      chrome.storage.sync.set({ passwordStyle: v });
      styles.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      make();
    } }, label);
    return b;
  }));
  const recentBox = h("div");
  rpc("recentGenerated").then(({ list }) => {
    if (!list.length) return;
    recentBox.append(h("div", { class: "section eyebrow" }, "Made since Chrome opened"), ...list.map((r) => h("div", { class: "row", onclick: () => copyText(r.password, "password") },
      h("div", { class: "txt" }, h("div", { class: "u" }, r.hostname || "Copied"), h("div", { class: "s" }, `${r.password.slice(0, 4)}…, ${new Date(r.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`)),
      h("button", { class: "icon-btn", title: "Copy this password", "aria-label": "Copy this password", onclick: (e) => { e.stopPropagation(); copyText(r.password, "password"); } }, icon("copy", 15)))));
  }).catch(() => {});
  const canFill = site.secure && site.tabId !== undefined;
  main.replaceChildren(h("div", { class: "pane gen" },
    h("div", { class: "pane-head" }, back(), h("b", {}, "Strong password")),
    styles, pwEl, rulesNote,
    h("div", { class: `row-btns ${canFill ? "" : "two"}` },
      h("button", { class: "key", onclick: make }, h("span", {}, "New"), icon("refresh", 14)),
      h("button", { class: "key", "data-key": "copy", onclick: async () => { await copyText(pw, "password"); rpc("generated", { password: pw, hostname: site.hostname }).catch(() => {}); } }, h("span", {}, "Copy"), h("kbd", {}, "⌘C")),
      canFill ? h("button", { class: "key primary", "data-key": "fill", onclick: async () => {
        try { await rpc("fillNew", { tabId: site.tabId, hostname: site.hostname, password: pw }); window.close(); }
        catch (e) { toast(e.message, false); }
      } }, h("span", {}, "Fill"), h("kbd", {}, "↵")) : null),
    h("div", { class: "note" }, "Fill puts it in this page's new-password fields. When you submit the form, Keyhitch offers to save it to Apple Passwords."),
    recentBox));
}
$("gen").addEventListener("click", showGenerator);

// Things to do with the site you're on.
async function showSite() {
  if (main.querySelector(".site")) return lastView?.();
  setTitle("This site");
  const host = site.hostname;
  const info = host ? await rpc("siteInfo", { hostname: host }).catch(() => null) : null;
  const act = (title, sub, onclick) => h("button", { class: "row site-act", type: "button", onclick },
    h("span", { class: "txt" }, h("span", { class: "u" }, title), h("span", { class: "s" }, sub)));
  const go = (type) => async () => { try { await rpc(type); window.close(); } catch (e) { toast(e.message, false); } };
  const rows = !info ? [h("div", { class: "empty" }, "Open a website to see what you can do there.")] : [
    act(info.off ? "Show my logins under fields here" : "Don't show my logins under fields here",
      info.off ? `The list is off on ${host}` : "The popup and right-click menu still work", async () => {
        await rpc("siteToggle", { hostname: host, off: !info.off });
        main.replaceChildren();
        await showSite();
      }),
    act("Set up a verification code", "Reads the QR code on this page and opens Apple Passwords", go("startQr")),
    act("Report a page that won't fill", "You see everything before it's sent", go("startReport")),
  ];
  if (info?.provider) rows.unshift(h("div", { class: "note", style: "margin:0;padding:4px 10px 8px" }, `You used Sign in with ${info.provider} here last time.`));
  main.replaceChildren(h("div", { class: "pane site" }, h("div", { class: "pane-head" }, back(), h("b", {}, host ?? "This site")), rows));
}
$("more").addEventListener("click", showSite);

// Password health: issues found in passwords Keyhitch has filled, copied, saved or checked.
async function showHealth() {
  if (main.querySelector(".health")) return lastView?.();
  setTitle("Password checks");
  const list = h("div", { class: "list" });
  const note = h("div", { class: "note" });
  const status = (await rpc("status").catch(() => ({}))).state;
  const checkBtn = site.hostname && site.secure && status === "ready"
    ? h("button", { class: "btn", onclick: async () => {
        checkBtn.disabled = true;
        checkBtn.textContent = "Checking";
        try { health = await rpc("healthCheckSite", { hostname: site.hostname }); paint(); toast(`Checked ${site.hostname}`); }
        catch (e) { toast(e.message, false); }
        checkBtn.disabled = false;
        checkBtn.textContent = `Check passwords for ${site.hostname}`;
      } }, `Check passwords for ${site.hostname}`)
    : null;
  const describe = (i) => [
    i.breached > 0 ? `Found in ${i.breached.toLocaleString()} data leak${i.breached === 1 ? "" : "s"}` : null,
    i.reusedOn.length ? `Also used on ${i.reusedOn.slice(0, 2).join(", ")}${i.reusedOn.length > 2 ? ` +${i.reusedOn.length - 2}` : ""}` : null,
    i.weak ? `Easy to guess (${i.reasons.map((r) => ({ short: "too short", common: "a common password", simple: "one kind of character", pattern: "a predictable pattern" })[r] ?? r).join(", ")})` : null,
  ].filter(Boolean).join(" · ");
  const paint = () => {
    refreshHealth();
    note.textContent = health.issues.length
      ? "To fix one: press Change password, set a new password on the site, and save it to Apple Passwords when Keyhitch asks. " +
        `Keyhitch checks a password when it fills, copies or saves it (${health.checked} so far).`
      : `Keyhitch checks a password when it fills, copies or saves it (${health.checked} so far). ` +
        "The leak check sends only the first 5 characters of a hashed version to Have I Been Pwned.";
    list.replaceChildren(...breachRows(health.breaches, (r) => { health = r; paint(); }), ...(health.issues.length ? health.issues.map((i) => h("div", { class: "row health-row" },
      h("div", { class: "txt" },
        h("div", { class: "u" }, i.username || "(no username)"),
        h("div", { class: `s ${i.breached > 0 ? "bad" : ""}` }, `${i.hostname} · ${describe(i)}`)),
      h("div", { class: "acts" },
        h("button", { class: "btn", title: "Opens the site's change-password page, if it has one", onclick: () =>
          chrome.tabs.create({ url: `https://${i.hostname}/.well-known/change-password` }) }, "Change password"),
        h("button", { class: "icon-btn", title: "Hide for now (it comes back if the password is still a problem next time)", "aria-label": "Dismiss", onclick: async () => {
          health = await rpc("healthForget", { hostname: i.hostname, username: i.username }); paint(); } }, "✕"))))
      : health.tips?.length ? [] : [h("div", { class: "empty" }, health.checked ? "No problems found in the passwords checked so far." : "Nothing checked yet. Passwords are checked as you use them.")]));
    // Sites you use that offer a safer way in. The list ships with Keyhitch; nothing is looked up.
    if (health.tips?.length) list.append(h("div", { class: "section eyebrow" }, h("span", {}, "Safer ways to sign in"), h("span", {}, String(health.tips.length))),
      ...health.tips.slice(0, 20).map((t) => h("div", { class: "row health-row" },
        h("div", { class: "txt" }, h("div", { class: "u" }, t.site),
          h("div", { class: "s" }, t.passkey ? "Lets you sign in with a passkey" : "Supports verification codes, which Apple Passwords can store")),
        h("div", { class: "acts" },
          t.help ? h("button", { class: "btn", title: "Opens the site's own help page", onclick: () => chrome.tabs.create({ url: t.help }) }, "How to") : null,
          h("button", { class: "icon-btn", title: "Don't suggest this", "aria-label": "Don't suggest this", onclick: async () => {
            health = await rpc("tipHide", { site: t.site }); paint(); } }, "✕")))));
  };
  main.replaceChildren(h("div", { class: "pane health" },
    h("div", { class: "pane-head" }, back(), h("b", {}, "Password checks")),
    checkBtn ? h("div", { style: "margin-bottom:8px" }, checkBtn) : null,
    list, note));
  await refreshHealth();
  paint();
}
$("health").addEventListener("click", showHealth);
document.addEventListener("keydown", (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === "g") { e.preventDefault(); return showGenerator(); }
  // The generator's own shortcuts, as shown on its buttons.
  const gen = main.querySelector(".gen");
  if (!gen) return;
  if (mod && !e.shiftKey && e.key.toLowerCase() === "c" && getSelection().isCollapsed) { e.preventDefault(); gen.querySelector("[data-key=copy]").click(); }
  else if (e.key === "Enter" && !e.target.closest("button")) gen.querySelector("[data-key=fill]")?.click();
});

// Copy, then ask the background to clear the clipboard later (Settings > Clear clipboard).
async function writeClipboard(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { await rpc("offscreenCopy", { text }); } // the popup lost focus (e.g. Touch ID); copy from the background
}
async function copyText(text, kind) {
  await writeClipboard(text);
  const { clearAfter } = await rpc("clipboardCopied", { text, kind }).catch(() => ({}));
  toast(clearAfter ? `Copied. Clears in ${clearAfter} s.` : "Copied");
}

$("lock").addEventListener("click", async () => { await rpc("lock"); setState("locked"); showPin(false); });
$("settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
chrome.runtime.onMessage.addListener((m) => { if (m.type === "state") setState(m.state); });

refreshHealth();
boot().catch((e) => showError(e.message));
