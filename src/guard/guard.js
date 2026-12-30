// The warning bar shown at the top of a page (see lib/guard.js for when).
import { h, rpc } from "../ui/rpc.js";
import { guardClicks } from "../ui/visibility.js";

guardClicks();

const token = new URLSearchParams(location.search).get("t");
const act = (action) => rpc("guardAct", { token, action }).catch(() => {});

const { kind, host, like } = await rpc("guardContext", { token });
const mono = (text) => h("span", { class: "host" }, text);
const [title, detail, allow, safe, safeAction] = kind === "paste"
  ? [`That password is for ${like}`, ["This is ", mono(host), ". Keyhitch hasn't pasted it. Go on only if you use the same password here."],
    "Paste anyway", "Don't paste", "cancel"]
  : kind === "form"
  ? [`This form sends your password to ${like}`, ["You're on ", mono(host), ". Keyhitch hasn't sent it. Some sites do this for a good reason, so check that you know both."],
    "Send anyway", "Don't send", "cancel"]
  : kind === "listed"
  ? ["This is a known phishing site", [mono(host), " is on a public list of sites that steal passwords. Don't sign in unless you're sure that's a mistake."],
    "This site is fine", "Leave this site", "go"]
  : [`This isn't ${like}`, ["The address looks similar, but it's ", mono(host), ". Check it before you sign in."],
    "This site is fine", `Go to ${like}`, "go"];

document.getElementById("root").replaceChildren(h("div", { class: "bar" }, h("span", { class: "sq" }),
  h("div", { class: "msg" }, h("div", { class: "q" }, title), h("div", { class: "s" }, detail)),
  h("div", { class: "acts" },
    h("button", { class: "btn", onclick: () => act("allow") }, allow),
    h("button", { class: "btn primary", onclick: () => act(safeAction) }, safe))));

new ResizeObserver(() => rpc("guardUi", { token, height: document.body.scrollHeight }).catch(() => {})).observe(document.body);
