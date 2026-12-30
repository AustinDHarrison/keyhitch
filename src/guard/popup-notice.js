// The same lookalike warning in the popup, where the page can't remove or cover it.
import { h, rpc } from "../ui/rpc.js";

export async function showGuardNotice(box, tabId) {
  const w = tabId === undefined ? {} : await rpc("guardStatus", { tabId }).catch(() => ({}));
  box.hidden = !w.token;
  if (!w.token) return;
  const act = async (action) => { await rpc("guardAct", { token: w.token, action }).catch(() => {}); window.close(); };
  box.replaceChildren(
    h("b", {}, `This isn't ${w.like}`),
    h("p", {}, `The address looks similar, but it's ${w.host}. Check it before you sign in.`),
    h("div", { class: "err-acts" },
      h("button", { class: "btn primary", onclick: () => act("go") }, `Go to ${w.like}`),
      h("button", { class: "btn", onclick: () => act("allow") }, "This site is fine")));
}
