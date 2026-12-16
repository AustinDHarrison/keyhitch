import { groupCode, h, rpc, siteIcon, totpRemaining } from "../ui/rpc.js";
import { icon } from "../ui/icons.js";
import { pinView } from "../ui/pin.js";
import { strongPassword } from "../ui/generator.js";

const $ = (id) => document.getElementById(id);
const main = $("main");
let site = { hostname: null };
let data = { logins: [], codes: [] };
let browsing = null; // a hostname the user looked up, if not the current tab's
let sel = 0;
// Revealed codes: one Touch ID fetches every code for the site. They're good for the 30 s window
// they were fetched in; after that the row shows the old code greyed out with a refresh button.
const revealed = new Map(); // username -> code
let revealedWindow = -1;    // which 30 s window the codes belong to
let revealedAt = 0;
const fresh = () => (Date.now() - revealedAt < 350 ? "fresh" : "");
const windowNow = () => Math.floor(Date.now() / 30000);
const codesExpired = () => revealed.size > 0 && windowNow() !== revealedWindow;

$("lock").append(icon("lock", 16));
$("gen").append(icon("wand", 16));
$("health").append(icon("heart", 16));
let health = { issues: [], checked: 0 };
const issueFor = (hostname, username) => health.issues.find((i) => i.username === username &&
  (i.hostname === hostname || i.hostname.endsWith(`.${hostname}`) || hostname.endsWith(`.${i.hostname}`)));
const ISSUE_LABEL = { breached: "Breached", reused: "Reused", weak: "Weak" };
async function refreshHealth() {
  health = await rpc("healthSummary").catch(() => health);
  $("health").hidden = health.enabled === false;
  $("health").classList.toggle("alert", health.issues.length > 0);
  $("health").title = health.issues.length ? `Password health: ${health.issues.length} to fix` : "Password health";
}
$("settings").append(icon("gear", 16));

function toast(text, ok = true) {
  const t = $("toast");
  t.replaceChildren(ok ? icon("check", 14) : icon("warn", 14), text);
  t.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove("show"), 1500);
}

const stateLabel = { ready: "Unlocked", locked: "Locked", "awaiting-pin": "Waiting for code", offline: "Connecting…", error: "Unavailable" };
function setState(state) {
  $("lock").hidden = state !== "ready";
  $("sub").replaceChildren(h("span", { class: `dot ${state}` }), stateLabel[state] ?? state,
    ...(site.hostname && !site.secure ? [h("span", { class: "insecure" }, " · ", icon("warn", 11), "Not secure")] : []));
}

async function boot() {
  site = await rpc("currentSite");
  $("site").textContent = site.hostname ?? "Passbridge";
  $("siteIcon").replaceChildren(site.hostname ? siteIcon(site.hostname) : h("span", { class: "site-icon" }, icon("key", 16)));
  const status = await rpc("status");
  setState(status.state);
  if (status.state === "error") return showError(status.error);
  if (status.state === "ready") return showList();
  return showPin(status.state === "awaiting-pin");
}

function showError(text) {
  $("hints").hidden = true;
  main.replaceChildren(h("div", { class: "empty" }, icon("warn", 22), h("p", {}, text || "Something went wrong."),
    h("div", { class: "err-acts" },
      h("button", { class: "btn primary", onclick: () => { chrome.tabs.create({ url: chrome.runtime.getURL("src/setup/setup.html#connect") }); window.close(); } }, "Open setup guide"),
      h("button", { class: "btn", onclick: () => location.reload() }, "Try again"))));
}

function showPin(alreadyRequested) {
  lastView = () => showPin(true);
  $("hints").hidden = true;
  const v = pinView({ onUnlocked: () => { setState("ready"); showList(); } });
  main.replaceChildren(v.root);
  v.start(alreadyRequested);
}

async function showList() {
  lastView = showList;
  $("hints").hidden = false;
  const input = h("input", { type: "search", spellcheck: "false",
    placeholder: site.hostname ? `Search, or type another site…` : "Type a site, e.g. github.com" });
  const list = h("div", { class: "list", role: "listbox" });
  main.replaceChildren(h("div", { class: "search" }, icon("search", 15), input), list);

  const host = () => browsing ?? site.hostname;
  const canFill = () => !browsing && site.secure && site.tabId !== undefined;

  const load = async (hostname) => {
    browsing = hostname === site.hostname ? null : hostname;
    revealed.clear();
    revealedWindow = -1;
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

  const section = (title, n) => h("div", { class: "section" }, h("span", {}, title), h("span", { class: "count" }, String(n)));

  const sameUser = (a, b) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();
  const codeFor = (l) => data.codes.find((c) => sameUser(c.username, l.username));

  // The account's verification code, shown inside its password row.
  const inlineCode = (c) => {
    const code = revealed.get(c.username);
    if (!code) return h("span", { class: "badge" }, icon("shield", 11), "2FA");
    if (codesExpired()) return h("span", { class: "inline-code expired", title: "Expired. Press to refresh (Touch ID)",
      onclick: (e) => { e.stopPropagation(); revealAll(); } }, icon("refresh", 11), h("span", { class: "code" }, groupCode(code)));
    const left = totpRemaining();
    return h("span", { class: `inline-code ${fresh()}`, title: "Copy code", onclick: (e) => { e.stopPropagation(); copyCode(c); } },
      h("span", { class: `ring live ${left <= 5 ? "low" : ""}`, style: `animation-delay:-${(Date.now() % 30000) / 1000}s` }),
      h("span", { class: "code" }, groupCode(code)));
  };

  const loginRow = (l) => {
    const c = codeFor(l);
    const issue = issueFor(l.sites[0] ?? host() ?? "", l.username) ?? issueFor(host() ?? "", l.username);
    const row = h("div", { class: "row", role: "option" },
      siteIcon(l.sites[0] ?? host()),
      h("div", { class: "txt" },
        h("div", { class: "u", title: l.username || "" }, l.username || "(no username)"),
        h("div", { class: "s" }, issue ? h("span", { class: "badge warn", title: "See Password health" }, icon("warn", 11), ISSUE_LABEL[issue.issues[0]]) : null,
          c ? inlineCode(c) : null, l.sites.join(", ") || host())),
      h("div", { class: "acts" },
        c ? h("button", { class: "icon-btn", title: "Copy code (⌘⇧O)", onclick: (e) => { e.stopPropagation(); copyCode(c); } }, icon("shield", 15)) : null,
        h("button", { class: "icon-btn", title: "Edit in Apple's Passwords app", onclick: (e) => { e.stopPropagation(); openInPasswords(l); } }, icon("edit", 15)),
        h("button", { class: "icon-btn", title: "Copy username (⌘⇧C)", onclick: (e) => { e.stopPropagation(); copyLogin(l, "username"); } }, icon("user", 15)),
        h("button", { class: "icon-btn", title: "Copy password (⌘C)", onclick: (e) => { e.stopPropagation(); copyLogin(l, "password"); } }, icon("copy", 15)),
        canFill() ? h("button", { class: "btn primary", title: "Fill (↵)", onclick: (e) => { e.stopPropagation(); fill(l); } }, "Fill") : null));
    row.item = { type: "login", value: l };
    row.addEventListener("click", () => (canFill() ? fill(l) : copyLogin(l, "password")));
    return row;
  };

  // Long emails: name on one line, "@domain" on the next, each shortened on its own if needed.
  const breakable = (text) => {
    const at = text.lastIndexOf("@");
    if (at <= 0 || text.length <= 18) return [text];
    return [h("span", { class: "ln" }, text.slice(0, at)), h("span", { class: "ln" }, text.slice(at))];
  };

  const codeRow = (c) => {
    const code = revealed.get(c.username);
    const expired = code && codesExpired();
    const left = totpRemaining();
    const row = h("div", { class: `row otp ${expired ? "expired" : ""} ${code && !expired ? fresh() : ""}`, role: "option" },
      siteIcon(c.domain || host()),
      h("div", { class: "txt" },
        h("div", { class: "u wrap", title: c.username || c.domain || "" }, ...breakable(c.username || c.domain || "(account)")),
        h("div", { class: "s" }, icon("shield", 11), expired ? "Expired · tap to refresh" : c.domain || host())),
      h("div", { class: "code-wrap" },
        code && !expired ? h("span", { class: `ring live ${left <= 5 ? "low" : ""}`, title: `${left}s left`,
          // A CSS animation drains the ring smoothly; the delay places it at the right point of the
          // 30 s window, so redrawing the row doesn't make it jump.
          style: `animation-delay:-${(Date.now() % 30000) / 1000}s` }) : null,
        h("span", { class: `code ${code && !expired ? "" : "hidden"}` }, code ? groupCode(code) : "••• •••"),
        expired
          ? h("button", { class: "icon-btn", title: "Refresh codes (Touch ID)", onclick: (e) => { e.stopPropagation(); revealAll(); } }, icon("refresh", 15))
          : h("button", { class: "icon-btn", title: "Copy code (⌘⇧O)", onclick: (e) => { e.stopPropagation(); copyCode(c); } }, icon("copy", 15)),
        canFill() ? h("button", { class: "icon-btn fill", title: "Fill code", onclick: (e) => { e.stopPropagation(); fillCode(c); } }, icon("fill", 15)) : null));
    row.item = { type: "otp", value: c };
    row.addEventListener("click", () => (expired ? revealAll() : canFill() ? fillCode(c) : copyCode(c)));
    return row;
  };

  const render = () => {
    const q = input.value.trim().toLowerCase();
    const match = (u, extra = []) => !q || browsing || u.toLowerCase().includes(q) || extra.some((s) => s.includes(q));
    const logins = data.logins.filter((l) => match(l.username, l.sites));
    const codes = data.codes.filter((c) => match(c.username, [c.domain]));
    const looksLikeSite = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(q) && q !== host();
    const rows = [];
    // Codes bar: one place to reveal (or refresh) every code for the site.
    if (data.codes.length && (!revealed.size || codesExpired())) {
      const n = data.codes.length;
      rows.push(Object.assign(h("button", { class: "codes-bar", onclick: () => revealAll() },
        icon(revealed.size ? "refresh" : "shield", 14),
        h("span", { class: "lbl" }, revealed.size ? "Codes expired" : `${n} verification code${n === 1 ? "" : "s"}`),
        h("span", { class: "go" }, revealed.size ? "Refresh" : "Show", h("kbd", {}, "⌘⇧O"))), { item: { type: "codes" } }));
    }
    if (logins.length) rows.push(section("Passwords", logins.length), ...logins.map(loginRow));
    // Codes whose account has no saved password here get their own rows.
    const orphans = codes.filter((c) => !data.logins.some((l) => sameUser(l.username, c.username)));
    if (orphans.length) rows.push(section("Verification codes", orphans.length), ...orphans.map(codeRow));
    if (looksLikeSite) rows.push(section("Other sites", 1), Object.assign(h("div", { class: "row", onclick: () => load(q) },
      h("span", { class: "site-icon" }, icon("globe", 16)),
      h("div", { class: "txt" }, h("div", { class: "u" }, `Look up ${q}`), h("div", { class: "s" }, "Show saved logins and codes"))), { item: { type: "site" } }));
    if (!rows.length) rows.push(h("div", { class: "empty" }, icon(host() ? "key" : "search", 22),
      h("div", {}, data.logins.length || data.codes.length ? "No matches." : host() ? `Nothing saved for ${host()}.` : "Type a site to look up its logins.")));
    if (browsing) rows.push(Object.assign(h("div", { class: "row", onclick: () => { input.value = ""; load(site.hostname); } },
      h("span", { class: "site-icon" }, icon("arrowLeft", 16)),
      h("div", { class: "txt" }, h("div", { class: "u" }, `Back to ${site.hostname ?? "current tab"}`))), { item: { type: "back" } }));
    // Re-rendering (every second while codes count down) must not move the scroll position.
    const prevSel = sel, listTop = list.scrollTop, pageTop = document.scrollingElement.scrollTop;
    list.replaceChildren(...rows);
    sel = Math.min(prevSel, Math.max(selectable().length - 1, 0));
    highlight(false);
    list.scrollTop = listTop;
    document.scrollingElement.scrollTop = pageTop;
  };

  const selectable = () => [...list.querySelectorAll(".row")];
  // Only keyboard navigation scrolls the selected row into view.
  const highlight = (scroll = true) => selectable().forEach((r, i) => {
    r.classList.toggle("sel", i === sel);
    if (scroll && i === sel) r.scrollIntoView({ block: "nearest" });
  });

  const openInPasswords = async (l) => {
    const hostname = l.sites[0] ?? host();
    const res = await rpc("openInPasswords", { hostname }).catch((e) => ({ error: e.message }));
    if (res.error === "no-helper") return toast("Editing needs the Passbridge Helper Mac app", false);
    if (res.error === "old-helper") return toast("Update Passbridge Helper to edit from here", false);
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
      if (!codes.length) toast("No codes came back. Try again and approve Touch ID.", false);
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

  // Countdown rings. When the window ends the codes turn into "tap to refresh" (each refresh
  // needs Touch ID, so it isn't done automatically).
  setInterval(() => { if (revealed.size) render(); }, 1000);

  input.addEventListener("input", () => { sel = 0; render(); });
  input.addEventListener("keydown", (e) => {
    const rows = selectable();
    const cur = rows[sel]?.item;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "ArrowDown") { sel = Math.min(sel + 1, rows.length - 1); highlight(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { sel = Math.max(sel - 1, 0); highlight(); e.preventDefault(); }
    else if (e.key === "Enter") { rows[sel]?.click(); e.preventDefault(); }
    else if (mod && e.shiftKey && e.key.toLowerCase() === "o") {
      const c = cur?.type === "otp" ? cur.value : data.codes.find((x) => sameUser(x.username, cur?.value?.username)) ?? data.codes[0];
      if (c) copyCode(c); e.preventDefault();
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
function showGenerator() {
  if (main.querySelector(".gen")) return lastView?.();
  $("hints").hidden = true;
  let pw = strongPassword();
  const pwEl = h("div", { class: "pw" });
  const paint = () => pwEl.replaceChildren(...[...pw].map((c) =>
    /[A-Z]/.test(c) ? h("span", { class: "up" }, c) : /\d/.test(c) ? h("span", { class: "dg" }, c) : c));
  paint();
  const canFill = site.secure && site.tabId !== undefined;
  main.replaceChildren(h("div", { class: "gen" },
    h("div", { class: "gen-head" },
      h("button", { class: "icon-btn", title: "Back", onclick: () => lastView?.() }, icon("arrowLeft", 15)), "Strong password"),
    pwEl,
    h("div", { class: "row-btns" },
      h("button", { class: "btn", onclick: () => { pw = strongPassword(); paint(); } }, icon("refresh", 14), "New"),
      h("button", { class: "btn", onclick: async () => { await copyText(pw, "password"); } }, icon("copy", 14), "Copy"),
      canFill ? h("button", { class: "btn primary", onclick: async () => {
        try { await rpc("fillNew", { tabId: site.tabId, hostname: site.hostname, password: pw }); window.close(); }
        catch (e) { toast(e.message, false); }
      } }, "Fill") : null),
    h("div", { class: "note" }, "Fill puts it in the page's new-password fields. Passbridge offers to save it when you submit.")));
}
$("gen").addEventListener("click", showGenerator);

// Password health: issues found in passwords Passbridge has filled, copied, saved or checked.
async function showHealth() {
  if (main.querySelector(".health")) return lastView?.();
  $("hints").hidden = true;
  const list = h("div", { class: "list" });
  const note = h("div", { class: "note" });
  const status = (await rpc("status").catch(() => ({}))).state;
  const checkBtn = site.hostname && site.secure && status === "ready"
    ? h("button", { class: "btn", onclick: async () => {
        checkBtn.disabled = true;
        checkBtn.replaceChildren(icon("refresh", 14), "Checking…");
        try { health = await rpc("healthCheckSite", { hostname: site.hostname }); paint(); toast(`Checked ${site.hostname}`); }
        catch (e) { toast(e.message, false); }
        checkBtn.disabled = false;
        checkBtn.replaceChildren(icon("refresh", 14), `Check ${site.hostname}`);
      } }, icon("refresh", 14), `Check ${site.hostname}`)
    : null;
  const describe = (i) => [
    i.breached > 0 ? `Seen in ${i.breached.toLocaleString()} data breach${i.breached === 1 ? "" : "es"}` : null,
    i.reusedOn.length ? `Also used on ${i.reusedOn.slice(0, 2).join(", ")}${i.reusedOn.length > 2 ? ` +${i.reusedOn.length - 2}` : ""}` : null,
    i.weak ? `Weak (${i.reasons.map((r) => ({ short: "too short", common: "common", simple: "one kind of character", pattern: "predictable pattern" })[r] ?? r).join(", ")})` : null,
  ].filter(Boolean).join(" · ");
  const paint = () => {
    $("health").classList.toggle("alert", health.issues.length > 0);
    note.textContent = `Passbridge checks a password when it fills, copies or saves it (${health.checked} so far). ` +
      "Breach checks send only the first 5 characters of a hash to Have I Been Pwned.";
    list.replaceChildren(...(health.issues.length ? health.issues.map((i) => h("div", { class: "row health-row" },
      siteIcon(i.hostname),
      h("div", { class: "txt" },
        h("div", { class: "u" }, i.username || "(no username)", h("span", { class: "hn" }, ` · ${i.hostname}`)),
        h("div", { class: `s ${i.breached > 0 ? "bad" : ""}` }, describe(i))),
      h("div", { class: "acts", style: "opacity:1" },
        h("button", { class: "btn", title: "Open the site's change-password page", onclick: () =>
          chrome.tabs.create({ url: `https://${i.hostname}/.well-known/change-password` }) }, "Change"),
        h("button", { class: "icon-btn", title: "Dismiss (it comes back if the password is still a problem next time)", onclick: async () => {
          health = await rpc("healthForget", { hostname: i.hostname, username: i.username }); paint(); } }, "✕"))))
      : [h("div", { class: "empty" }, icon("check", 22), h("div", {}, health.checked ? "No problems found." : "Nothing checked yet."))]));
  };
  main.replaceChildren(h("div", { class: "health gen" },
    h("div", { class: "gen-head" },
      h("button", { class: "icon-btn", title: "Back", onclick: () => lastView?.() }, icon("arrowLeft", 15)), "Password health"),
    checkBtn ? h("div", { class: "row-btns" }, checkBtn) : null,
    list, note));
  await refreshHealth();
  paint();
}
$("health").addEventListener("click", showHealth);
document.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "g") { e.preventDefault(); showGenerator(); }
});

// Copy, then ask the background to clear the clipboard later (Settings > Clear clipboard).
async function writeClipboard(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { await rpc("offscreenCopy", { text }); } // the popup lost focus (e.g. Touch ID); copy from the background
}
async function copyText(text, kind) {
  await writeClipboard(text);
  const { clearAfter } = await rpc("clipboardCopied", { text, kind }).catch(() => ({}));
  toast(clearAfter ? `Copied · clears in ${clearAfter}s` : "Copied");
}

$("lock").addEventListener("click", async () => { await rpc("lock"); setState("locked"); showPin(false); });
$("settings").addEventListener("click", () => chrome.runtime.openOptionsPage());
chrome.runtime.onMessage.addListener((m) => { if (m.type === "state") setState(m.state); });

refreshHealth();
boot().catch((e) => showError(e.message));
