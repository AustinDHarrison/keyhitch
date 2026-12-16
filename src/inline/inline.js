import { h, rpc, siteIcon } from "../ui/rpc.js";
import { icon } from "../ui/icons.js";
import { pinView } from "../ui/pin.js";
import { strongPassword } from "../ui/generator.js";
import { guardClicks } from "../ui/visibility.js";

guardClicks();

const params = new URLSearchParams(location.search);
const token = params.get("t");
const kind = ["otp", "new", "email"].includes(params.get("k")) ? params.get("k") : "login";
const emailField = params.get("e") === "1";
const root = document.getElementById("root");
const hasPasskey = params.get("pk") === "1";
let rows = [], sel = -1;

const resize = () => rpc("inlineUi", { token, action: "resize", height: document.body.scrollHeight }).catch(() => {});
new ResizeObserver(resize).observe(document.body);
const close = () => rpc("inlineUi", { token, action: "close" }).catch(() => {});
addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });

const head = (hostname) => h("div", { class: "head" },
  icon(kind === "otp" ? "shield" : kind === "new" ? "sparkle" : kind === "email" ? "mail" : "key", 14),
  h("b", {}, kind === "otp" ? "Verification code" : kind === "new" ? "Strong password" : kind === "email" ? "Your email" : "iCloud Passwords"),
  h("span", {}, hostname ?? ""));

function highlight() {
  rows.forEach((r, i) => r.classList.toggle("sel", i === sel));
  rows[sel]?.scrollIntoView({ block: "nearest" });
}

// Keys typed in the page's field, relayed by the background (validated against our token).
chrome.runtime.onMessage.addListener((m) => {
  if (m.type !== "inline:key" || m.token !== token || !rows.length) return;
  if (m.key === "ArrowDown") sel = (sel + 1) % rows.length;
  else if (m.key === "ArrowUp") sel = (sel - 1 + rows.length) % rows.length;
  else if (m.key === "Enter" && sel >= 0) return rows[sel].click();
  highlight();
});

// Generator needs no unlock: the password is made here and only saved when you submit.
function renderGenerator(hostname) {
  let pw = strongPassword();
  const code = h("span", { class: "code", style: "font-size:13px;letter-spacing:.02em" }, pw);
  const use = h("div", { class: "row", tabindex: "0", onclick: () => pickNew(pw), onkeydown: (e) => e.key === "Enter" && pickNew(pw) },
    h("span", { class: "site-icon" }, icon("sparkle", 16)),
    h("div", { class: "txt" }, h("div", { class: "u" }, "Use strong password"), h("div", { class: "s" }, code)),
    h("button", { class: "icon-btn", title: "Another one", onclick: (e) => { e.stopPropagation(); pw = strongPassword(); code.textContent = pw; } }, icon("refresh", 15)));
  rows = [use];
  sel = -1;
  root.replaceChildren(head(hostname), h("div", { class: "list" }, rows),
    h("div", { class: "s", style: "padding:0 14px 10px;font-size:11px;color:var(--fg-3)" }, "Passbridge offers to save it to iCloud Keychain when you submit."));
}

async function pickNew(pw) {
  try { await rpc("inlineFillNew", { token, password: pw }); }
  catch (e) { root.replaceChildren(head(""), h("div", { class: "err" }, e.message)); }
}

// Your own email addresses (kept in Passbridge, no unlock needed).
async function emailRows(hostname) {
  let emails = [];
  try { emails = (await rpc("inlineEmails", { token })).emails; } catch { /* none */ }
  return emails.map((email) => h("div", { class: "row", tabindex: "0",
      onclick: () => pickEmail(email), onkeydown: (e) => e.key === "Enter" && pickEmail(email) },
    h("span", { class: "site-icon" }, icon("mail", 16)),
    h("div", { class: "txt" }, h("div", { class: "u" }, email), h("div", { class: "s" }, `Use on ${hostname}`))));
}

async function renderEmails(hostname) {
  rows = await emailRows(hostname);
  sel = -1;
  if (!rows.length) return close();
  root.replaceChildren(head(hostname), h("div", { class: "list" }, rows));
}

async function pickEmail(email) {
  try { await rpc("inlineFillEmail", { token, email }); }
  catch (e) { root.replaceChildren(head(""), h("div", { class: "err" }, e.message)); }
}

async function render() {
  if (kind === "email") {
    let ctx = {};
    try { ctx = await rpc("inlineContext", { token }); } catch { return close(); }
    return renderEmails(ctx.hostname);
  }
  if (kind === "new") {
    let ctx = {};
    try { ctx = await rpc("inlineContext", { token }); } catch { return close(); }
    return renderGenerator(ctx.hostname);
  }
  let ctx;
  try { ctx = await rpc("inlineContext", { token }); }
  catch { return close(); }

  if (ctx.state === "locked" || ctx.state === "awaiting-pin") {
    rows = [];
    root.replaceChildren(head(ctx.hostname), h("div", { class: "pad" },
      h("button", { class: "btn primary block", onclick: () => unlock(ctx.state === "awaiting-pin") }, icon("unlock", 15), "Unlock to fill")),
      ...(emailField && kind === "login" ? [h("div", { class: "list" }, rows = await emailRows(ctx.hostname))] : []));
    sel = -1;
    return;
  }
  if (ctx.state !== "ready") return close();

  let items;
  try {
    items = kind === "otp"
      ? (await rpc("codes", { token })).codes
      : (await rpc("logins", { hostname: ctx.hostname })).logins;
  } catch (e) { if (e.state === "locked") return render(); return close(); }

  if (!items.length && !(kind === "login" && hasPasskey)) {
    // No saved login for this site: on an email field, offer your email addresses instead.
    if (kind === "login" && emailField) return renderEmails(ctx.hostname);
    if (kind !== "otp") return close();
    // Say why instead of flashing and vanishing.
    rows = [];
    root.replaceChildren(head(ctx.hostname), h("div", { class: "err", style: "color:var(--fg-2)" },
      "No verification code saved for this site in Apple Passwords."));
    setTimeout(close, 2500);
    return;
  }

  const passkeyRow = kind === "login" && hasPasskey
    ? h("div", { class: "row", tabindex: "0", onclick: () => rpc("inlinePasskey", { token }).catch(() => {}),
        onkeydown: (e) => e.key === "Enter" && rpc("inlinePasskey", { token }).catch(() => {}) },
      h("span", { class: "site-icon", style: "color:var(--accent)" }, icon("key", 16)),
      h("div", { class: "txt" }, h("div", { class: "u" }, "Sign in with a passkey"), h("div", { class: "s" }, "iCloud Keychain · Touch ID")))
    : null;
  rows = items.map((it) => h("div", { class: "row", tabindex: "0",
      onclick: () => pick(it, ctx.hostname), onkeydown: (e) => e.key === "Enter" && pick(it, ctx.hostname) },
    siteIcon(kind === "otp" ? it.domain || ctx.hostname : it.sites?.[0] ?? ctx.hostname),
    h("div", { class: "txt" },
      h("div", { class: "u" }, it.username || "(no username)"),
      h("div", { class: "s" }, kind === "otp" ? "Fill current code" : it.sites?.[0] ?? ctx.hostname))));
  if (passkeyRow) rows.unshift(passkeyRow);
  sel = -1;
  root.replaceChildren(head(ctx.hostname), h("div", { class: "list" }, rows));
}

function unlock(alreadyRequested) {
  const v = pinView({ compact: true, onUnlocked: render });
  root.replaceChildren(v.root);
  v.start(alreadyRequested);
}

async function pick(item) {
  try {
    if (kind === "otp") await rpc("inlineFillCode", { token, username: item.username });
    else await rpc("inlineFill", { token, login: item });
  } catch (e) {
    root.replaceChildren(head(""), h("div", { class: "err" }, e.message));
  }
}

render();
