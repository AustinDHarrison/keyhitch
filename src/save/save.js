import { h, rpc } from "../ui/rpc.js";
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

const MARK = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 5h20v15h-5.5v-3.5a4.5 4.5 0 0 0-9 0V20H2z" fill="currentColor"/></svg>';
const mark = () => { const m = h("span", { class: "mark" }); m.innerHTML = MARK; return m; };

function done(text) {
  root.replaceChildren(h("div", { class: "bar done" }, h("span", { class: "ic" }, icon("check", 16)),
    h("div", { class: "msg" }, h("span", { class: "q" }, text))));
  setTimeout(close, 2200);
}

async function render() {
  let ctx;
  try { ctx = await rpc("saveContext", { token }); }
  catch { return close(); }
  if (ctx.kind === "same") return close();
  if (ctx.kind === "saved") return done("Saved to Apple Passwords");

  const host = h("span", { class: "host" }, ctx.hostname);

  if (ctx.kind === "locked") {
    const unlock = h("button", { class: "btn primary", onclick: () => {
      const v = pinView({ compact: true, onUnlocked: render });
      unlock.remove();
      root.append(v.root);
      v.start(ctx.state === "awaiting-pin");
    } }, "Unlock");
    root.replaceChildren(h("div", { class: "bar" }, mark(),
      h("div", { class: "msg" }, h("span", { class: "q" }, "Unlock Keyhitch to save this password"), host),
      h("div", { class: "acts" }, h("button", { class: "btn", onclick: () => dismiss() }, "Not now"), unlock)));
    if (ctx.state === "awaiting-pin") unlock.click();
    return;
  }

  const isUpdate = ctx.kind === "update";
  const user = h("input", { class: "user", value: ctx.username, placeholder: "username", spellcheck: "false",
    "aria-label": "Username", size: Math.max(8, Math.min(28, (ctx.username || "").length + 1)) });
  user.addEventListener("input", () => { user.size = Math.max(8, Math.min(28, user.value.length + 1)); });
  const err = h("div", { class: "err", hidden: true });
  const save = h("button", { class: "btn primary", onclick: async () => {
    save.disabled = true;
    save.textContent = isUpdate ? "Updating…" : "Saving…";
    try {
      await rpc("saveConfirm", { token, username: user.value });
      done(isUpdate ? "Password updated in Apple Passwords" : "Saved to Apple Passwords");
    } catch (e) {
      if (e.state && e.state !== "ready") return render(); // locked meanwhile: offer to unlock
      err.hidden = false; err.textContent = e.message;
      save.disabled = false; save.textContent = isUpdate ? "Update" : "Save";
    }
  } }, isUpdate ? "Update" : "Save");
  user.addEventListener("keydown", (e) => { if (e.key === "Enter") save.click(); });

  root.replaceChildren(h("div", { class: "bar" }, mark(),
    h("div", { class: "msg" },
      isUpdate
        ? [h("span", { class: "q" }, "Update the saved password for"), h("span", { class: "q" }, h("b", {}, ctx.username)), host]
        : [h("span", { class: "q" }, "Save to Apple Passwords:"), user, host]),
    h("div", { class: "acts" },
      isUpdate ? null : h("button", { class: "link", onclick: () => dismiss(true) }, "Never for this site"),
      h("button", { class: "btn", onclick: () => dismiss() }, "Not now"),
      save)),
    err);
  // No focus() here: it would pull the cursor out of whatever you're typing on the page.
}

render();
