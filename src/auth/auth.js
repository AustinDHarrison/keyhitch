// Shown when a site asks for a name and password through the browser itself (HTTP sign-in).
// Closing the window, or "Type it myself", hands over to Chrome's own box.
import { h, rpc } from "../ui/rpc.js";

const token = new URLSearchParams(location.search).get("t");
const main = document.getElementById("main");
try {
  const { host, logins } = await rpc("authJob", { token });
  const msg = h("p", { class: "bad", hidden: true, role: "alert" });
  const use = async (login) => {
    try { await rpc("authUse", { token, login }); }
    catch (e) { msg.textContent = e.message; msg.hidden = false; }
  };
  main.replaceChildren(h("h1", {}, "Sign in"), h("p", {}, h("b", { style: "color:var(--fg)" }, host), " is asking for a name and password. Which login?"), msg,
    h("div", { class: "rows" }, logins.map((l) => h("button", { class: "row", type: "button", onclick: () => use(l) },
      h("span", { class: "txt" }, h("span", { class: "u" }, l.username || "(no username)"), h("span", { class: "s" }, l.sites?.[0] ?? host))))),
    h("div", { class: "acts" }, h("button", { class: "btn", onclick: () => use(null) }, "Type it myself")));
  main.querySelector(".row")?.focus();
  addEventListener("keydown", (e) => { if (e.key === "Escape") use(null); });
} catch (e) {
  main.replaceChildren(h("h1", {}, "Sign in"), h("p", {}, e.message));
}
