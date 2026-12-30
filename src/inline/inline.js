import { h, rpc } from "../ui/rpc.js";
import { PINS_KEY, USED_KEY, rankLogins } from "../lib/rank.js";
import { icon } from "../ui/icons.js";
import { pinView } from "../ui/pin.js";
import { makePassword } from "../lib/passwords.js";
import { guardClicks, visibleNow, setPageClear } from "../ui/visibility.js";

// Some pages wrap their sign-in form in effects (fades, transforms) that make Chrome report this
// frame as not safely visible, so clicks are ignored. Say so, and point to the keyboard instead.
guardClicks(() => {
  const keys = document.querySelector(".head .keys");
  if (keys) { keys.textContent = "Use ↓ then ↵"; keys.classList.add("warn"); }
});

const params = new URLSearchParams(location.search);
const token = params.get("t");
const kind = ["otp", "new", "email"].includes(params.get("k")) ? params.get("k") : "login";
const emailField = params.get("e") === "1";
const root = document.getElementById("root");
const hasPasskey = params.get("pk") === "1";
let rows = [], sel = -1, moved = false;

// A row: clicking it, Enter on it, or Enter relayed from the page field all run the same action.
const row = (act, ...kids) => {
  const r = h("div", { class: "row", tabindex: "0", onclick: act, onkeydown: (e) => e.key === "Enter" && act(),
    onmouseenter: () => { sel = rows.indexOf(r); highlight(false); } }, ...kids);
  r._act = act;
  return r;
};

// The page side caps the frame at 380 and says how much room there is around the field.
const MAX_H = Math.min(380, Math.max(120, Number(params.get("h")) || 380));
document.body.style.maxHeight = `${MAX_H}px`;
const resize = () => {
  const list = document.querySelector(".list");
  list?.classList.toggle("more", list.scrollHeight - list.scrollTop - list.clientHeight > 2);
  rpc("inlineUi", { token, action: "resize", height: Math.min(document.body.scrollHeight, MAX_H) }).catch(() => {});
};
addEventListener("scroll", resize, true);
new ResizeObserver(resize).observe(document.body);
const close = () => rpc("inlineUi", { token, action: "close" }).catch(() => {});
addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });

// Footer strip: the Arch mark, what this menu is, and the keys that drive it.
const MARK = '<svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 5h20v15h-5.5v-3.5a4.5 4.5 0 0 0-9 0V20H2z" fill="currentColor"/></svg>';
const head = (hostname) => {
  const mark = h("span", { class: "mark" });
  mark.innerHTML = MARK;
  return h("div", { class: "head" }, mark,
    h("b", {}, kind === "otp" ? "Verification code" : kind === "new" ? "Strong password" : kind === "email" ? "Your email" : "Keyhitch"),
    h("span", { class: "keys" }, hostname ? "↑↓ ↵" : ""));
};

function highlight(scroll = true) {
  rows.forEach((r, i) => r.classList.toggle("sel", i === sel));
  if (scroll) rows[sel]?.scrollIntoView({ block: "nearest" });
}

// Keys typed in the page's field, relayed by the background (validated against our token).
chrome.runtime.onMessage.addListener((m) => {
  if (m.type === "inline:clear" && m.token === token) {
    setPageClear(m.clear);
    const keys = document.querySelector(".head .keys.warn");
    if (m.clear && keys) { keys.textContent = "↑↓ ↵"; keys.classList.remove("warn"); }
    return;
  }
  if (m.type !== "inline:key" || m.token !== token || !rows.length) return;
  if (m.key === "ArrowDown") { sel = (sel + 1) % rows.length; moved = true; }
  else if (m.key === "ArrowUp") { sel = (sel - 1 + rows.length) % rows.length; moved = true; }
  // The relayed keys are real keypresses in the page field (checked there). If the frame isn't
  // reported visible, Enter still works once you've moved through the list with the arrows,
  // so a hidden frame can't be filled from a stray Enter.
  else if (m.key === "Enter" && sel >= 0) { if (visibleNow() || moved) rows[sel]._act?.(); return; }
  highlight();
});

// Generator needs no unlock: the password is made here and only saved when you submit.
async function renderGenerator(hostname, style) {
  const make = async () => (await makePassword({ style, hostname, pageRules: params.get("pr") ?? "", maxLength: Number(params.get("ml")) || 0 })).password;
  let pw = await make();
  const code = h("span", { class: "code", style: "font-size:13px;letter-spacing:.02em" }, pw);
  const use = row(() => pickNew(pw),
    h("div", { class: "txt" }, h("div", { class: "u" }, "Use strong password"), h("div", { class: "s" }, code)),
    h("button", { class: "icon-btn", title: "Another one", onclick: async (e) => { e.stopPropagation(); pw = await make(); code.textContent = pw; } }, icon("refresh", 15)));
  rows = [use];
  sel = -1;
  root.replaceChildren(h("div", { class: "list" }, rows),
    h("div", { class: "note" }, "When you submit, Keyhitch offers to save it to Apple Passwords."), head(hostname));
}

async function pickNew(pw) {
  try { await rpc("inlineFillNew", { token, password: pw }); }
  catch (e) { root.replaceChildren(h("div", { class: "err" }, e.message), head("")); }
}

// Which "Sign in with ..." button you pressed here last. Points at the button; doesn't press it.
const providerRow = (provider) => (provider ? [row(() => rpc("inlineProvider", { token }).catch(() => {}),
  h("div", { class: "txt" }, h("div", { class: "u" }, `You used ${provider} here last time`), h("div", { class: "s" }, "Show me the button")))] : []);

// Hide My Email: make an address, look at it, then use it or ask for another.
function hideMyEmailRow(hostname) {
  const u = h("div", { class: "u" }, "Hide My Email"), sub = h("div", { class: "s" }, "Make a private address for this site");
  const again = h("button", { class: "icon-btn", title: "Another one", hidden: true, onclick: (e) => { e.stopPropagation(); offer(); } }, icon("refresh", 15));
  let address = null, busy = false;
  const run = async (doing, fn) => {
    if (busy) return;
    busy = true;
    sub.textContent = doing;
    try { await fn(); } catch (e) { address = null; again.hidden = true; u.textContent = "Hide My Email"; sub.textContent = e.message; }
    busy = false;
  };
  const offer = () => run("Asking iCloud…", async () => {
    ({ address } = await rpc("inlineHmeOffer", { token }));
    u.textContent = address;
    sub.textContent = `Use on ${hostname}. Forwards to you.`;
    again.hidden = false;
  });
  const use = () => run("Creating it…", () => rpc("inlineHmeUse", { token }));
  return row(() => (address ? use() : offer()), h("div", { class: "txt" }, u, sub), again);
}

// Your own email addresses (kept in Keyhitch, no unlock needed).
async function emailRows(hostname, hme = false) {
  let emails = [];
  try { emails = (await rpc("inlineEmails", { token })).emails; } catch { /* none */ }
  return [...(hme ? [hideMyEmailRow(hostname)] : []), ...emails.map((email) => row(() => pickEmail(email),
    h("div", { class: "txt" }, h("div", { class: "u" }, email), h("div", { class: "s" }, `Use on ${hostname}`))))];
}

async function renderEmails(ctx) {
  const { hostname } = ctx;
  rows = [...providerRow(ctx.provider), ...(ctx.only ? [] : await emailRows(hostname, ctx.hideMyEmail))];
  sel = -1;
  if (!rows.length) return close();
  root.replaceChildren(h("div", { class: "list" }, rows), head(hostname));
}

async function pickEmail(email) {
  try { await rpc("inlineFillEmail", { token, email }); }
  catch (e) { root.replaceChildren(h("div", { class: "err" }, e.message), head("")); }
}

async function render() {
  if (kind === "email") {
    let ctx = {};
    try { ctx = await rpc("inlineContext", { token }); } catch { return close(); }
    return renderEmails(ctx);
  }
  if (kind === "new") {
    let ctx = {};
    try { ctx = await rpc("inlineContext", { token }); } catch { return close(); }
    return renderGenerator(ctx.hostname, ctx.passwordStyle);
  }
  let ctx;
  try { ctx = await rpc("inlineContext", { token }); }
  catch { return close(); }

  // Passkeys come from Chrome and macOS, so they work locked and without the Mac helper.
  const passkeyRow = kind === "login" && hasPasskey
    ? row(() => rpc("inlinePasskey", { token }).catch(() => {}),
      h("div", { class: "txt" }, h("div", { class: "u" }, "Sign in with a passkey"), h("div", { class: "s" }, "iCloud Keychain · Touch ID")))
    : null;

  if (ctx.state === "locked" || ctx.state === "awaiting-pin") {
    rows = [passkeyRow, ...(emailField && kind === "login" ? await emailRows(ctx.hostname) : [])].filter(Boolean);
    root.replaceChildren(h("div", { class: "pad" },
      h("button", { class: "btn primary block", onclick: () => unlock(ctx.state === "awaiting-pin") }, "Unlock to fill")),
      ...(rows.length ? [h("div", { class: "list" }, rows)] : []), head(ctx.hostname));
    sel = -1;
    return;
  }
  if (ctx.state !== "ready") {
    rows = [passkeyRow, ...(emailField && kind === "login" ? await emailRows(ctx.hostname) : [])].filter(Boolean);
    sel = -1;
    if (!rows.length) return close();
    return root.replaceChildren(h("div", { class: "list" }, rows), head(ctx.hostname));
  }

  let items;
  try {
    items = kind === "otp"
      ? (await rpc("codes", { token })).codes
      : (await rpc("logins", { hostname: ctx.hostname })).logins;
  } catch (e) { if (e.state === "locked") return render(); return close(); }

  if (!items.length && !(kind === "login" && hasPasskey)) {
    // No saved login for this site: on an email field, offer your email addresses instead.
    if (kind === "login" && (emailField || ctx.provider)) return emailField ? renderEmails(ctx) : renderEmails({ ...ctx, only: true });
    if (kind !== "otp") return close();
    // Say why instead of flashing and vanishing.
    rows = [];
    root.replaceChildren(h("div", { class: "err", style: "color:var(--fg-2)" },
      "No verification code saved for this site in Apple Passwords."), head(ctx.hostname));
    setTimeout(close, 2500);
    return;
  }

  // Logins in the popup's order: pinned, then last used on this site, then the rest.
  if (kind === "login" && items.length > 1) {
    const r = await chrome.storage.local.get([PINS_KEY, USED_KEY]).catch(() => ({}));
    const host = (ctx.hostname ?? "").toLowerCase();
    const ranked = rankLogins(items, { hostname: ctx.hostname, pinned: r[PINS_KEY]?.[host], lastUsed: r[USED_KEY]?.[host]?.username });
    if (ranked.top) { items = [ranked.top, ...ranked.rest]; items.topReason = ranked.reason; }
  }
  if (kind === "login") items = tidy(items, ctx.hostname);
  const why = { pinned: "default", "last-used": "last used" };
  rows = items.map((it, i) => row(() => pick(it),
    h("div", { class: "txt" },
      h("div", { class: "u" }, it.username || "(no username)"),
      h("div", { class: "s" }, kind === "otp" ? "Fill current code" : it.sites?.[0] ?? ctx.hostname,
        i === 0 && why[items.topReason] ? ` · ${why[items.topReason]}` : "")),
    kind !== "otp" ? h("kbd", {}, "↵") : null));
  if (passkeyRow) rows.unshift(passkeyRow);
  if (kind === "login") rows.push(...providerRow(ctx.provider));
  sel = rows.length ? 0 : -1;
  root.replaceChildren(h("div", { class: "list" }, rows), head(ctx.hostname));
  highlight();
}

function unlock(alreadyRequested) {
  const v = pinView({ compact: true, onUnlocked: render });
  root.replaceChildren(v.root);
  v.start(alreadyRequested);
}

// One row per username and site (Apple can return the same login more than once), and logins for
// exactly this site before ones saved for a related subdomain. The ranked top login stays first.
function tidy(items, hostname) {
  const host = (hostname ?? "").toLowerCase().replace(/^www\./, "");
  const site = (it) => (it.sites?.[0] ?? "").toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "");
  const seen = new Set();
  const out = items.filter((it) => {
    const k = `${(it.username ?? "").toLowerCase()}\n${site(it)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const top = items.topReason ? out.shift() : null;
  const exact = (it) => (it.sites ?? []).some((s) => s.toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^www\./, "") === host);
  out.sort((a, b) => exact(b) - exact(a)); // stable: keeps Apple's order within each group
  const res = top ? [top, ...out] : out;
  res.topReason = items.topReason;
  return res;
}

async function pick(item) {
  try {
    if (kind === "otp") await rpc("inlineFillCode", { token, username: item.username });
    else await rpc("inlineFill", { token, login: item });
  } catch (e) {
    root.replaceChildren(h("div", { class: "err" }, e.message), head(""));
  }
}

render();
