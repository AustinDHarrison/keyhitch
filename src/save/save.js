import { h, rpc, siteIcon } from "../ui/rpc.js";
import { icon } from "../ui/icons.js";
import { pinView } from "../ui/pin.js";
import { guardClicks } from "../ui/visibility.js";

guardClicks();

const token = new URLSearchParams(location.search).get("t");
const root = document.getElementById("root");

const ui = (action, extra = {}) => rpc("saveUi", { token, action, ...extra }).catch(() => {});
new ResizeObserver(() => ui("resize", { height: document.body.scrollHeight })).observe(document.body);
const close = () => ui("close");
const dismiss = (never = false) => rpc("saveDismiss", { token, never }).catch(close);
addEventListener("keydown", (e) => { if (e.key === "Escape") dismiss(); });

function done(text) {
  root.replaceChildren(h("div", { class: "done" }, icon("check", 18), text));
  setTimeout(close, 2200);
}

async function render() {
  let ctx;
  try { ctx = await rpc("saveContext", { token }); }
  catch { return close(); }
  if (ctx.kind === "same") return close();
  if (ctx.kind === "saved") return done("Saved to iCloud Keychain");

  const header = (title) => h("div", { class: "top" },
    siteIcon(ctx.hostname),
    h("div", { class: "txt" }, h("div", { class: "title" }, title), h("div", { class: "host" }, ctx.hostname)),
    h("button", { class: "icon-btn close", title: "Not now", onclick: () => dismiss() }, "✕"));

  if (ctx.kind === "locked") {
    const v = pinView({ compact: true, onUnlocked: render });
    root.replaceChildren(h("div", { class: "card" }, header("Unlock to save this password"), v.root));
    v.start(ctx.state === "awaiting-pin");
    return;
  }

  const isUpdate = ctx.kind === "update";
  const user = h("input", { value: ctx.username, placeholder: "Username", spellcheck: "false", "aria-label": "Username" });
  const err = h("div", { class: "err", hidden: true });
  const save = h("button", { class: "btn primary", onclick: async () => {
    save.disabled = true;
    save.textContent = isUpdate ? "Updating…" : "Saving…";
    try {
      await rpc("saveConfirm", { token, username: user.value });
      done(isUpdate ? "Password updated" : "Saved to iCloud Keychain");
    } catch (e) {
      err.hidden = false; err.textContent = e.message;
      save.disabled = false; save.textContent = isUpdate ? "Update" : "Save";
    }
  } }, isUpdate ? "Update" : "Save");

  root.replaceChildren(h("div", { class: "card" },
    header(isUpdate ? "Update saved password?" : "Save password to iCloud Keychain?"),
    h("div", { class: "fields" },
      h("label", { class: "field" }, icon("user", 14), isUpdate ? h("span", { class: "dots", style: "letter-spacing:0" }, ctx.username) : user),
      h("div", { class: "field" }, icon("key", 14), h("span", { class: "dots" }, "••••••••••"))),
    h("div", { class: "actions" },
      isUpdate ? null : h("button", { class: "link", onclick: () => dismiss(true) }, "Never for this site"),
      h("span", { class: "spacer" }),
      h("button", { class: "btn", onclick: () => dismiss() }, "Not now"),
      save),
    err));
  save.focus();
}

render();
