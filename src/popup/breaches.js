// Sites you use that were breached lately, shown at the top of Password checks (see lib/breaches.js).
import { h, rpc } from "../ui/rpc.js";

export const breachLabel = (list) => (!list?.length ? "Password checks" : list.length === 1 ? `${list[0].title} was breached` : `${list.length} sites breached`);

const when = (d) => { const t = new Date(`${d}T12:00:00Z`); return isNaN(t) ? "" : ` in ${t.toLocaleDateString(undefined, { month: "long", year: "numeric" })}`; };

export function breachRows(list, onChange) {
  if (!list?.length) return [];
  return [...list.map((b) => h("div", { class: "row health-row" },
    h("div", { class: "txt" },
      h("div", { class: "u" }, b.title),
      h("div", { class: "s bad" }, `${b.domain} was breached${when(b.date)}, and passwords were taken. Your account may not be included.`)),
    h("div", { class: "acts" },
      h("button", { class: "btn", title: "Opens the site's change-password page, if it has one", onclick: () =>
        chrome.tabs.create({ url: `https://${b.domain}/.well-known/change-password` }) }, "Change password"),
      h("button", { class: "icon-btn", title: "Hide this breach", "aria-label": "Dismiss", onclick: async () =>
        onChange(await rpc("breachDismiss", { name: b.name })) }, "✕")))),
  h("div", { class: "note" }, "Breaches are from ", h("a", { class: "link", href: "https://haveibeenpwned.com/", target: "_blank", rel: "noopener" }, "Have I Been Pwned"), " (CC BY 4.0).")];
}
