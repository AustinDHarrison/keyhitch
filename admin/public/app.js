// admin.keyhitch.com front end. No framework. Every piece of text from mail, Stripe or GitHub goes in with
// textContent, never innerHTML; email HTML is only ever shown inside a sandboxed frame.
import { barChart } from "/charts.js";

// ---- helpers ----
const $ = (s, r = document) => r.querySelector(s);
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
async function api(path, { method = "GET", body } = {}) {
  const r = await fetch(path, { method, credentials: "same-origin",
    headers: { "X-Keyhitch-Admin": "1", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const out = await r.json().catch(() => ({}));
  if (r.status === 401) { location.replace(`/login?next=${encodeURIComponent(location.pathname)}`); throw new Error("Signed out."); }
  if (!r.ok) throw Object.assign(new Error(out.error || `Request failed (${r.status})`), out);
  return out;
}
function toast(text, bad) {
  document.querySelector(".toast")?.remove();
  const t = h("div", { class: `toast${bad ? " bad" : ""}`, role: "status", text });
  document.body.append(t); setTimeout(() => t.remove(), 3600);
}
const num = (n) => (n ?? 0).toLocaleString("en-GB");
const money = (minor, cur = "gbp") => new Intl.NumberFormat("en-GB", { style: "currency", currency: cur.toUpperCase() }).format((minor || 0) / 100);
const bytes = (b) => (b > 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.ceil((b || 0) / 1e3)} KB`);
function when(iso) {
  if (!iso) return "";
  const d = new Date(iso), now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  if (now - d < 6 * 864e5) return d.toLocaleDateString("en-GB", { weekday: "short" });
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(d.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}
const full = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "");
const isOurs = (a) => me.mail.addresses.includes(a) || me.mail.domains.some((d) => a.endsWith(d));
const person = (a) => (a?.name ? `${a.name} <${a.address}>` : a?.address || "");

// A simple dialog: returns the typed value (or true), or null if cancelled.
function ask({ title, text, confirm = "OK", danger, input }) {
  const dlg = $("#dlg"), form = $("#dlg-form");
  const field = input ? h("input", { autocomplete: "off", placeholder: input.placeholder || "", "aria-label": input.label || title }) : null;
  form.replaceChildren(h("h2", { class: "d", text: title }), h("p", { text }), field || "",
    h("div", { class: "acts" }, h("button", { class: "key", value: "cancel", formnovalidate: true, text: "Cancel" }),
      h("button", { class: `key ${danger ? "danger" : "primary"}`, value: "ok", text: confirm })));
  dlg.showModal(); field?.focus();
  return new Promise((res) => dlg.addEventListener("close", () => res(dlg.returnValue === "ok" ? (field ? field.value : true) : null), { once: true }));
}

// ---- shell ----
let me = null;
const view = $("#view");
const routes = { "/": overview, "/inbox": inbox, "/donations": donations, "/activity": activity };
let leave = null;

async function go(path, push = true) {
  if (!routes[path]) path = "/";
  if (push && location.pathname !== path) history.pushState(null, "", path);
  for (const a of document.querySelectorAll(".side nav a")) {
    if (a.getAttribute("href") === path) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  }
  leave?.(); leave = null;
  view.replaceChildren();
  try { leave = (await routes[path]()) || null; } catch (e) { view.append(h("div", { class: "page" }, h("p", { class: "st-bad", text: e.message }))); }
}
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[data-nav]");
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault(); go(a.getAttribute("href"));
});
addEventListener("popstate", () => go(location.pathname, false));
$("#signout").addEventListener("click", async () => { await api("/api/auth/logout", { method: "POST" }).catch(() => {}); location.replace("/login"); });

async function refreshUnread() {
  if (!me?.mail.enabled) return;
  try {
    const c = await api("/api/mail/unread");
    const n = Object.values(c).reduce((a, b) => a + b, 0);
    const el = $("#unread"); el.hidden = !n; el.textContent = n > 99 ? "99+" : String(n);
  } catch {}
}

// ---- overview ----
async function overview() {
  let days = Number(sessionStorage.getItem("days")) || 30;
  const page = h("div", { class: "page" });
  const seg = h("div", { class: "seg", role: "group", "aria-label": "Period" });
  const body = h("div", {}, h("p", { class: "muted", text: "Loading…" }));
  const refresh = h("button", { class: "key", text: "Refresh" });
  page.append(h("header", { class: "page-head" }, h("div", {}, h("p", { class: "eyebrow", text: "keyhitch.com" }), h("h1", { class: "d", text: "Overview" })),
    h("div", { class: "tools" }, seg, refresh)), body);
  view.append(page);
  const draw = async (fresh) => {
    for (const b of seg.children) b.setAttribute("aria-pressed", String(Number(b.dataset.d) === days));
    const s = await api(`/api/stats?days=${days}${fresh ? "&fresh=1" : ""}`);
    body.replaceChildren(...renderStats(s));
  };
  for (const d of [7, 30, 90]) seg.append(h("button", { "data-d": d, text: `${d}d`, onclick: () => { days = d; sessionStorage.setItem("days", d); draw(); } }));
  refresh.addEventListener("click", async () => { refresh.disabled = true; try { await draw(true); } finally { refresh.disabled = false; } });
  await draw();
}

function tile(label, value, sub) { return h("div", { class: "tile" }, h("span", { class: "eyebrow", text: label }), h("span", { class: "v", text: value }), h("span", { class: "s", text: sub || "" })); }
function panel(title, note, ...kids) { return h("section", { class: "panel" }, h("h2", {}, title, note ? h("span", { class: "eyebrow", text: note }) : ""), ...kids); }
const offNote = (src, what) => h("p", { class: "off", text: src?.error ? `Couldn't load: ${src.error}` : `Not connected. ${what}` });
function rank(rows, label) {
  if (!rows?.length) return h("p", { class: "off", text: "Nothing yet." });
  return h("table", { class: "t" }, h("tr", {}, h("th", { text: label }), h("th", { class: "n", text: "Views" })),
    rows.map((r) => h("tr", {}, h("td", { class: "w", text: r.label || "(none)" }), h("td", { class: "n", text: num(r.count) }))));
}

function renderStats({ days, donations: d, visits: v, github: g, health: hl, store: st }) {
  const cur = d?.currency || "gbp";
  const total = d && !d.off && !d.error ? money(d.totals?.[cur] || 0, cur) : "—";
  const gh = g && !g.off && !g.error;
  const hp = gh ? g.helper : null;
  const typed = st?.typed?.[0];
  const storeUsers = st?.users ?? typed?.weeklyUsers ?? null;
  const storeSub = st?.users != null ? "From the store listing" : typed ? `Typed in ${when(typed.at)}${typed.installs != null ? ` · ${num(typed.installs)} installs` : ""}` : "Not shown publicly yet";
  // Everyone who uses Keyhitch needs the Mac helper, so helper installs are a ceiling. Store users who never
  // installed it can't be using it, so when we know the store number, the smaller of the two wins.
  const real = !hp ? null : storeUsers == null ? hp.installs : Math.min(hp.installs, storeUsers + (g.extensionZip || 0));
  const editStore = h("button", { class: "linkish", text: storeUsers == null ? "Enter from dashboard" : "Update", onclick: () => enterStore() });
  const tiles = h("div", { class: "tiles six" },
    tile(`Donations, ${days} days`, total, d?.off ? "Stripe not connected" : d?.error ? "Couldn't reach Stripe" : `${num(d.count)} payments${d.live ? "" : " · test mode"}`),
    tile(`Visits, ${days} days`, v?.off || v?.error ? "—" : num(v.visits), v?.off ? "Analytics not connected" : v?.error ? "Couldn't reach Cloudflare" : `${num(v.views)} page views`),
    tile("GitHub", gh ? `${num(g.stars)} stars` : "—", g?.error ? "Couldn't reach GitHub" : gh ? `${num(g.openIssues)} open issues · ${num(g.forks)} forks` : ""),
    tile("Mac helper installs", hp ? num(hp.installs) : "—", hp ? `${num(hp.dmg)} .dmg · ${num(hp.installs - hp.dmg)} .zip by hand · ${num(hp.updates)} updates` : "Couldn't reach GitHub"),
    h("div", { class: "tile" }, h("span", { class: "eyebrow", text: "Chrome Web Store weekly users" }), h("span", { class: "v", text: storeUsers == null ? "—" : num(storeUsers) }),
      h("span", { class: "s" }, storeSub, " · ", editStore)),
    tile("Likely real users", real == null ? "—" : `${storeUsers == null ? "≤ " : ""}${num(real)}`, storeUsers == null ? "Helper installs, a ceiling. Add store users to narrow it" : "Smaller of helper installs, and store users plus hand installs"));

  const vChart = h("div"), dChart = h("div");
  if (!v?.off && !v?.error) barChart(vChart, v.series.map((r) => ({ label: r.date, value: r.visits })), { fmt: (n) => `${num(n)} visits`, label: "Visits per day" });
  else vChart.append(offNote(v, "Add CF_API_TOKEN, CF_ACCOUNT_ID and CF_SITE_TAG."));
  if (!d?.off && !d?.error) barChart(dChart, d.series.map((r) => ({ label: r.date, value: r.amount })), { fmt: (n) => money(n, cur), label: "Donations per day" });
  else dChart.append(offNote(d, "Add STRIPE_SECRET_KEY (a restricted key is enough)."));

  const traffic = v?.off || v?.error ? [] : [
    h("div", { class: "grid2" }, panel("Top pages", `${days}d`, rank(v.paths, "Page")), panel("Referrers", `${days}d`, rank(v.referrers, "Site"))),
    h("div", { class: "grid2" }, panel("Countries", `${days}d`, rank(v.countries, "Country")), healthPanel(hl)),
  ];

  const rel = g?.off || g?.error ? offNote(g, "") : h("table", { class: "t" },
    h("tr", {}, h("th", { text: "Release" }), h("th", { text: "Published" }), h("th", { class: "n", text: "Downloads" })),
    g.releases.slice(0, 8).map((r) => h("tr", {},
      h("td", {}, h("a", { href: r.url, target: "_blank", rel: "noopener noreferrer", text: r.name }), r.draft ? h("span", { class: "muted", text: " · draft" }) : "",
        h("div", { class: "muted mono", text: r.assets.map((a) => `${a.name} ${num(a.downloads)}`).join("  ·  ") })),
      h("td", { text: when(r.date) }),
      h("td", { class: "n", text: num(r.assets.reduce((n, a) => n + a.downloads, 0)) }))));
  const issues = g?.off || g?.error ? offNote(g, "") : !g.issues.length ? h("p", { class: "off", text: "No open issues." }) : h("table", { class: "t" },
    g.issues.map((i) => h("tr", {}, h("td", { class: "mono muted", text: `#${i.number}` }),
      h("td", {}, h("a", { href: i.url, target: "_blank", rel: "noopener noreferrer", text: i.title })), h("td", { class: "n", text: when(i.date) }))));

  return [tiles,
    h("div", { class: "grid2" }, panel("Visits per day", "Cloudflare Web Analytics", vChart), panel("Donations per day", d?.live === false ? "Stripe · test mode" : "Stripe", dChart)),
    ...(traffic.length ? traffic : [h("div", { class: "grid2" }, healthPanel(hl), serverPanel(hl))]),
    h("div", { class: "grid2" }, panel("Releases", "GitHub", rel), panel("Open issues", "GitHub", issues)),
    h("div", { class: "grid2" }, panel("How the user counts work", "", h("div", { class: "explain" },
      h("p", { text: "Keyhitch doesn't phone home, so nothing counts users directly. These are estimates from what the store and GitHub report." }),
      h("p", { text: "Everyone who uses Keyhitch has to install the Mac helper, so helper installs are the ceiling. That's every Keyhitch-Helper.dmg download, plus Keyhitch-Helper.zip downloads that weren't updates (the Update button also fetches a .sha256 file, so those are subtracted). Your own test downloads count too." }),
      h("p", { text: "Store installs alone can include reviewers, security scanners and bots. Clusters from one country on one day, like the Romania installs on 19 Dec, usually look like that. Anyone who installs the extension but never gets the helper can't use it, so the smaller of the two numbers is the likely real count." }),
      h("p", { text: `The store has no API for user numbers, and it hides them on the listing until it has enough. Copy Weekly users from the developer dashboard's Stats tab with “Enter from dashboard”.${hp ? ` Hand-installed extension copies: ${num(g.extensionZip)} .zip downloads.` : ""}` }))),
      storePanel(st)),
    ...(traffic.length ? [h("div", { class: "grid2" }, serverPanel(hl), balancePanel(d))] : [h("div", { class: "grid2" }, balancePanel(d))])];
}

function storePanel(st) {
  const rows = (st?.typed || []).map((t) => h("tr", {}, h("td", { text: full(t.at) }), h("td", { class: "n", text: t.weeklyUsers == null ? "—" : num(t.weeklyUsers) }), h("td", { class: "n", text: t.installs == null ? "—" : num(t.installs) })));
  return panel("Store numbers you've entered", "chrome web store", rows.length ? h("table", { class: "t" }, h("tr", {}, h("th", { text: "Entered" }), h("th", { class: "n", text: "Weekly users" }), h("th", { class: "n", text: "Installs" })), rows)
    : h("p", { class: "off", text: "None yet." }), h("div", { class: "more" }, h("a", { class: "key", href: "https://chrome.google.com/webstore/devconsole", target: "_blank", rel: "noopener noreferrer", text: "Open the developer dashboard" }), " ",
    h("button", { class: "key", text: "Enter numbers", onclick: () => enterStore() })));
}
async function enterStore() {
  const users = await ask({ title: "Weekly users", text: "From the developer dashboard: your item > Stats > Weekly users (the latest number).", confirm: "Next", input: { placeholder: "e.g. 12" } });
  if (users == null) return;
  const installs = await ask({ title: "Installs (optional)", text: "Installs for the same period, if you want to track them too. Leave empty to skip.", confirm: "Save", input: { placeholder: "e.g. 14" } });
  if (installs == null) return;
  try { await api("/api/store-stats", { method: "POST", body: { weeklyUsers: users.trim(), installs: installs.trim() } }); toast("Saved"); go("/", false); }
  catch (e) { toast(e.message, true); }
}
function healthPanel(hl) {
  if (!hl || hl.error) return panel("Site health", "", offNote(hl, ""));
  const rows = hl.checks.map((c) => {
    const ok = c.status >= 200 && c.status < 400;
    return h("tr", {}, h("td", {}, h("span", { class: `dot ${ok ? "ok" : "bad"}` }), h("span", { class: "mono", text: c.path })),
      h("td", { class: ok ? "st-ok" : "st-bad", text: c.status ? `${c.status}` : `Down (${c.error})` }),
      h("td", { class: "n", text: `${c.ms} ms` }));
  });
  const cfg = hl.checks.find((c) => c.path === "/api/config");
  const certs = hl.certs.map((c) => h("tr", {}, h("td", {}, h("span", { class: `dot ${c.days == null ? "bad" : c.days < 14 ? "warn" : "ok"}` }), h("span", { class: "mono", text: c.host })),
    h("td", { class: c.days == null ? "st-bad" : c.days < 14 ? "st-warn" : "", text: c.days == null ? "Couldn't check certificate" : `Certificate renews in ${c.days} days` }), h("td")));
  return panel("Site health", "checked every 30 s", h("table", { class: "t" }, rows, certs),
    cfg && "donations" in cfg ? h("p", { class: "muted", text: `Donations are ${cfg.donations ? "on" : "off"}. The contact form is ${cfg.contact ? "on" : "off"}.` }) : "");
}
function serverPanel(hl) {
  if (!hl || hl.error) return panel("Server", "", offNote(hl, ""));
  const s = hl.server;
  const rows = [["Load (1, 5, 15 min)", s.load.map((n) => n.toFixed(2)).join("  ")], ["Memory free", `${bytes(s.memFree)} of ${bytes(s.memTotal)}`],
    ["Disk free", s.disk ? `${bytes(s.disk.free)} of ${bytes(s.disk.total)}` : "—"], ["Server up", `${Math.floor(s.uptime / 86400)} days`],
    ["Admin up", `${Math.floor(s.adminUptime / 3600)} hours`], ["Node", s.node]];
  return panel("Server", "", h("table", { class: "t" }, rows.map(([k, v]) => h("tr", {}, h("td", { class: "muted", text: k }), h("td", { class: "n", text: v })))));
}
function balancePanel(d) {
  if (!d || d.off || d.error || !d.balance) return panel("Stripe balance", "", offNote(d, "Add STRIPE_SECRET_KEY."));
  const rows = [...d.balance.available.map((b) => ["Available", money(b.amount, b.currency)]), ...d.balance.pending.map((b) => ["On the way", money(b.amount, b.currency)])];
  return panel("Stripe balance", d.live ? "live" : "test mode", h("table", { class: "t" }, rows.map(([k, v]) => h("tr", {}, h("td", { class: "muted", text: k }), h("td", { class: "n", text: v })))));
}

// ---- inbox ----
async function inbox() {
  if (!me.mail.enabled) {
    view.append(h("div", { class: "page" }, h("header", { class: "page-head" }, h("h1", { class: "d", text: "Inbox" })),
      h("p", { class: "muted", text: "Mail isn't set up. Add MAIL_ADDRESSES and an iCloud app-specific password (IMAP_USER, IMAP_PASS) to the admin's .env, then restart it." })));
    return;
  }
  const state = { box: "inbox", to: "", q: "", page: 0, items: [], total: 0, current: null };
  const boxSel = h("select", { "aria-label": "Mailbox" }, [["inbox", "Inbox"], ["sent", "Sent"], ["archive", "Archive"], ["junk", "Junk"], ["trash", "Trash"]].map(([v, t]) => h("option", { value: v, text: t })));
  const toSel = h("select", { "aria-label": "Address" }, h("option", { value: "", text: me.mail.scopeAll ? "All mail" : "All Keyhitch addresses" }), [...me.mail.addresses, ...me.mail.domains].map((a) => h("option", { value: a, text: a.startsWith("@") ? `Anything ${a}` : a })));
  const search = h("input", { type: "search", placeholder: "Search", "aria-label": "Search mail" });
  const compose = h("button", { class: "key primary", text: "New email" });
  const items = h("div", { class: "items", role: "list" });
  const reader = h("section", { class: "reader" }, h("p", { class: "empty", text: "Pick a message." }));
  view.append(h("div", { class: "mailbox" },
    h("div", { class: "mlist" }, h("header", {}, h("div", { class: "row" }, boxSel, compose), h("div", { class: "row" }, toSel), search), items), reader));

  const load = async (append) => {
    if (!append) { state.page = 0; items.replaceChildren(h("p", { class: "more muted", text: "Loading…" })); }
    try {
      const r = await api(`/api/mail/list?box=${state.box}&page=${state.page}&to=${encodeURIComponent(state.to)}&q=${encodeURIComponent(state.q)}`);
      state.total = r.total; state.items = append ? [...state.items, ...r.items] : r.items;
      drawList();
    } catch (e) { items.replaceChildren(h("p", { class: "more st-bad", text: e.message })); }
  };
  const drawList = () => {
    items.replaceChildren(...state.items.map((m) => {
      const other = state.box === "sent" ? m.to[0] : m.from[0];
      return h("button", { class: `mitem${m.seen ? "" : " unread"}`, role: "listitem", "aria-current": String(state.current === m.uid), onclick: () => open(m.uid) },
        h("div", { class: "top" }, h("span", { class: "from", text: (state.box === "sent" ? "To " : "") + (other?.name || other?.address || "(unknown)") }),
          m.flagged ? h("span", { class: "eyebrow st-warn", text: "Flag" }) : "", m.answered ? h("span", { class: "eyebrow", text: "Replied" }) : "",
          h("span", { class: "when", text: when(m.date) })),
        h("div", { class: "subj", text: m.subject || "(no subject)" }),
        h("div", { class: "to", text: [...m.to, ...m.cc].map((a) => a.address).filter(isOurs).join(", ") }));
    }));
    if (!state.items.length) items.append(h("p", { class: "more muted", text: state.q ? "Nothing matches." : "Nothing here." }));
    if (state.items.length < state.total) items.append(h("div", { class: "more" }, h("button", { class: "key", text: `Load more (${num(state.total - state.items.length)})`, onclick: () => { state.page++; load(true); } })));
  };

  async function open(uid) {
    state.current = uid; drawList();
    reader.replaceChildren(h("p", { class: "empty", text: "Opening…" }));
    let m;
    try { m = await api(`/api/mail/message?box=${state.box}&uid=${uid}`); } catch (e) { reader.replaceChildren(h("p", { class: "empty st-bad", text: e.message })); return; }
    const it = state.items.find((x) => x.uid === uid); if (it && !it.seen) { it.seen = true; drawList(); refreshUnread(); }
    const act = (label, action, after) => h("button", { class: "key", text: label, onclick: async () => {
      try { await api(`/api/mail/flag?box=${state.box}&uid=${uid}`, { method: "POST", body: { action } }); toast(after); if (["archive", "junk", "trash", "inbox"].includes(action)) { state.items = state.items.filter((x) => x.uid !== uid); state.current = null; drawList(); reader.replaceChildren(h("p", { class: "empty", text: "Pick a message." })); } else open(uid); refreshUnread(); }
      catch (e) { toast(e.message, true); } } });
    const body = h("div", { class: "rbody" });
    const showText = () => body.replaceChildren(viewbar(), h("pre", { text: m.text || "(This message has no plain-text version.)" }));
    let images = false;
    const showHtml = () => body.replaceChildren(viewbar(), h("iframe", { sandbox: "allow-popups allow-popups-to-escape-sandbox", referrerpolicy: "no-referrer", title: "Message",
      src: `/api/mail/html?box=${state.box}&uid=${uid}${images ? "&images=1" : ""}` }));
    let mode = "text";
    function viewbar() {
      if (!m.hasHtml) return "";
      return h("div", { class: "viewbar" }, h("div", { class: "seg" },
        h("button", { "aria-pressed": String(mode === "text"), text: "Text", onclick: () => { mode = "text"; showText(); } }),
        h("button", { "aria-pressed": String(mode === "html"), text: "Formatted", onclick: () => { mode = "html"; showHtml(); } })),
        mode === "html" && !images ? h("button", { class: "linkish", text: "Load remote images (tells the sender you opened it)", onclick: () => { images = true; showHtml(); } }) : "");
    }
    showText();
    const inSent = state.box === "sent";
    reader.replaceChildren(
      h("header", { class: "rhead" }, h("h1", { class: "d", text: m.subject || "(no subject)" }),
        h("dl", {}, h("dt", { text: "From" }), h("dd", { text: m.from.map(person).join(", ") }), h("dt", { text: "To" }), h("dd", { text: m.to.map(person).join(", ") }),
          m.cc.length ? [h("dt", { text: "Cc" }), h("dd", { text: m.cc.map(person).join(", ") })] : "", h("dt", { text: "Date" }), h("dd", { text: full(m.date) })),
        h("div", { class: "ractions" },
          inSent ? "" : h("button", { class: "key primary", text: "Reply", onclick: () => replyBox(false) }),
          inSent || !(m.to.length + m.cc.length > 1) ? "" : h("button", { class: "key", text: "Reply all", onclick: () => replyBox(true) }),
          state.box === "inbox" ? act("Archive", "archive", "Archived") : state.box !== "sent" ? act("Move to Inbox", "inbox", "Moved to Inbox") : "",
          m.flagged ? act("Unflag", "unflag", "Unflagged") : act("Flag", "flag", "Flagged"),
          act("Mark unread", "unread", "Marked unread"),
          state.box !== "junk" && !inSent ? act("Junk", "junk", "Moved to Junk") : "",
          state.box !== "trash" ? act("Delete", "trash", "Moved to Trash") : "")),
      m.attachments.length ? h("div", { class: "atts" }, m.attachments.map((a) => h("a", { class: "key", href: `/api/mail/attachment?box=${state.box}&uid=${uid}&i=${a.i}`, download: a.name, text: `${a.name} · ${bytes(a.size)}` }))) : "",
      body);

    async function replyBox(all) {
      reader.querySelector(".compose")?.remove();
      const ours = [...m.to, ...m.cc].map((a) => a.address).find(isOurs) || me.mail.addresses[0];
      const froms = [...new Set([ours, ...me.mail.addresses].filter(Boolean))];
      const from = h("select", { "aria-label": "From" }, froms.map((a) => h("option", { value: a, text: a, selected: a === ours })));
      const text = h("textarea", { rows: 10, "aria-label": "Reply", placeholder: "Write your reply. The original message is quoted below it when sent." });
      const tpl = h("select", { "aria-label": "Insert a saved reply" }, h("option", { value: "", text: "Saved replies…" }));
      const templates = await api("/api/templates").catch(() => []);
      templates.forEach((t, i) => tpl.append(h("option", { value: i, text: t.name })));
      tpl.addEventListener("change", () => {
        const t = templates[tpl.value]; if (!t) return;
        const name = (m.replyTo[0] || m.from[0])?.name?.split(" ")[0] || "there";
        text.value = (text.value ? text.value + "\n\n" : "") + t.body.replaceAll("{name}", name); tpl.value = ""; text.focus();
      });
      const sendBtn = h("button", { class: "key primary", text: "Send reply" });
      const to = (m.replyTo.length ? m.replyTo : m.from);
      const box = h("div", { class: "compose" },
        h("div", { class: "row" }, h("label", { text: "From" }), from),
        h("div", { class: "row" }, h("label", { text: "To" }), h("span", { text: to.map(person).join(", ") + (all ? "  + everyone else on the message" : "") })),
        text,
        h("div", { class: "send" }, tpl, h("button", { class: "key quiet", text: "Save as a saved reply", onclick: () => saveTemplate(text.value) }),
          h("button", { class: "key quiet", text: "Discard", onclick: () => box.remove() }), sendBtn));
      reader.append(box); text.focus(); box.scrollIntoView({ block: "nearest" });
      const send = async () => {
        if (!text.value.trim()) return toast("Write something first.", true);
        sendBtn.disabled = true; sendBtn.textContent = "Sending…";
        try {
          const r = await api(`/api/mail/reply?box=${state.box}&uid=${uid}`, { method: "POST", body: { from: from.value, text: text.value, all } });
          toast(`Sent to ${[...r.to, ...r.cc].join(", ")}`); box.remove();
          const it = state.items.find((x) => x.uid === uid); if (it) { it.answered = true; drawList(); }
        } catch (e) { toast(e.message, true); sendBtn.disabled = false; sendBtn.textContent = "Send reply"; }
      };
      sendBtn.addEventListener("click", send);
      text.addEventListener("keydown", (e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(); });
    }
  }

  async function saveTemplate(body) {
    if (!body.trim()) return toast("Write the reply first, then save it.", true);
    const name = await ask({ title: "Save this reply", text: "Give it a short name. Use {name} in the text for the sender's first name.", confirm: "Save", input: { placeholder: "Setup help" } });
    if (!name) return;
    const list = await api("/api/templates");
    await api("/api/templates", { method: "PUT", body: { templates: [...list.filter((t) => t.name !== name), { name, body }] } });
    toast("Saved");
  }

  compose.addEventListener("click", () => {
    state.current = null; drawList();
    const from = h("select", { "aria-label": "From" }, me.mail.addresses.map((a) => h("option", { value: a, text: a })));
    const to = h("input", { type: "text", placeholder: "name@example.com", autocomplete: "off", "aria-label": "To" });
    const subject = h("input", { type: "text", "aria-label": "Subject" });
    const text = h("textarea", { rows: 14, "aria-label": "Message" });
    const sendBtn = h("button", { class: "key primary", text: "Send" });
    reader.replaceChildren(h("header", { class: "rhead" }, h("h1", { class: "d", text: "New email" })),
      h("div", { class: "compose", style: null }, h("div", { class: "row" }, h("label", { text: "From" }), from), h("div", { class: "row" }, h("label", { text: "To" }), to),
        h("div", { class: "row" }, h("label", { text: "Subject" }), subject), text, h("div", { class: "send" }, sendBtn)));
    reader.querySelector(".compose").style.marginTop = "24px";
    to.focus();
    sendBtn.addEventListener("click", async () => {
      sendBtn.disabled = true; sendBtn.textContent = "Sending…";
      try { await api("/api/mail/send", { method: "POST", body: { from: from.value, to: to.value, subject: subject.value, text: text.value } }); toast("Sent"); reader.replaceChildren(h("p", { class: "empty", text: "Sent. A copy is in Sent." })); }
      catch (e) { toast(e.message, true); sendBtn.disabled = false; sendBtn.textContent = "Send"; }
    });
  });

  boxSel.addEventListener("change", () => { state.box = boxSel.value; state.current = null; reader.replaceChildren(h("p", { class: "empty", text: "Pick a message." })); load(); });
  toSel.addEventListener("change", () => { state.to = toSel.value; load(); });
  let t; search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { state.q = search.value.trim(); load(); }, 350); });
  await load();
  const timer = setInterval(() => { if (!document.hidden && state.box === "inbox" && !state.q && state.page === 0) load(); }, 60e3);
  return () => clearInterval(timer);
}

// ---- donations ----
async function donations() {
  const page = h("div", { class: "page" });
  const tbody = h("tbody");
  const more = h("div", { class: "more" });
  page.append(h("header", { class: "page-head" }, h("div", {}, h("p", { class: "eyebrow", text: "Stripe" }), h("h1", { class: "d", text: "Donations" }))),
    h("section", { class: "panel" }, h("table", { class: "t" }, h("thead", {}, h("tr", {}, ["Date", "From", "Amount", "Status", ""].map((t, i) => h("th", { class: i === 2 ? "n" : null, text: t })))), tbody), more));
  view.append(page);
  if (!me.stripe) { tbody.append(h("tr", {}, h("td", { colspan: 5, class: "muted", text: "Stripe isn't connected. Add STRIPE_SECRET_KEY to the admin's .env." }))); return; }
  let last = "";
  const load = async () => {
    const r = await api(`/api/donations${last ? `?after=${last}` : ""}`);
    if (r.error) { tbody.append(h("tr", {}, h("td", { colspan: 5, class: "st-bad", text: r.error }))); return; }
    for (const c of r.items) tbody.append(row(c));
    last = r.items.at(-1)?.id || "";
    more.replaceChildren(r.more ? h("button", { class: "key", text: "Load more", onclick: load }) : "");
    if (!tbody.rows.length) tbody.append(h("tr", {}, h("td", { colspan: 5, class: "muted", text: "No donations yet." })));
  };
  function row(c) {
    const refunded = c.refunded >= c.amount;
    const status = !c.paid ? ["Failed", "st-bad"] : refunded ? ["Refunded", "muted"] : c.refunded ? [`Part refunded (${money(c.refunded, c.currency)})`, "st-warn"] : ["Paid", "st-ok"];
    const tr = h("tr", {},
      h("td", { text: full(new Date(c.created).toISOString()) }),
      h("td", {}, h("div", { text: c.name || "—" }), h("div", { class: "muted mono", text: c.email })),
      h("td", { class: "n", text: money(c.amount, c.currency) + (c.live ? "" : " (test)") }),
      h("td", { class: status[1], text: status[0] }),
      h("td", { class: "n" }, c.receipt ? h("a", { class: "key quiet", href: c.receipt, target: "_blank", rel: "noopener noreferrer", text: "Receipt" }) : "",
        c.paid && !refunded ? h("button", { class: "key danger", text: "Refund", onclick: () => refund(c, tr) }) : ""));
    return tr;
  }
  async function refund(c, tr) {
    const v = await ask({ title: `Refund ${money(c.amount - c.refunded, c.currency)}?`, text: `The money goes back to ${c.email || "the donor"} and Stripe emails them. This can't be undone. Type REFUND to confirm.`,
      confirm: "Refund", danger: true, input: { placeholder: "REFUND" } });
    if (v == null) return;
    try { await api("/api/donations/refund", { method: "POST", body: { id: c.id, confirm: v.trim() } }); toast("Refunded"); tr.replaceWith(row({ ...c, refunded: c.amount })); }
    catch (e) {
      if (e.reauth && await ask({ title: "Sign in again", text: e.message, confirm: "Sign in" })) { await api("/api/auth/logout", { method: "POST" }).catch(() => {}); location.replace("/login?next=/donations"); }
      else if (!e.reauth) toast(e.message, true);
    }
  }
  await load();
}

// ---- activity ----
async function activity() {
  const page = h("div", { class: "page" });
  const sess = h("tbody"), log = h("tbody");
  const outAll = h("button", { class: "key", text: "Sign out everywhere else" });
  page.append(h("header", { class: "page-head" }, h("div", {}, h("p", { class: "eyebrow", text: "Security" }), h("h1", { class: "d", text: "Activity" }))),
    h("section", { class: "panel" }, h("h2", {}, "Signed-in sessions", h("span", { class: "eyebrow", text: "end after 30 min idle or 12 hours" })), h("table", { class: "t" }, sess), h("div", { class: "more" }, outAll)),
    h("div", { style: null, class: "spacer" }),
    h("section", { class: "panel" }, h("h2", {}, "Activity log", h("span", { class: "eyebrow", text: "sign-ins, emails sent, refunds" })),
      h("table", { class: "t" }, h("thead", {}, h("tr", {}, ["When", "Who", "What", "Detail", "IP"].map((t) => h("th", { text: t })))), log)));
  page.querySelector(".spacer").style.height = "24px";
  view.append(page);
  const draw = async () => {
    const [s, a] = await Promise.all([api("/api/sessions"), api("/api/audit")]);
    sess.replaceChildren(...s.map((x) => h("tr", {}, h("td", {}, x.email, x.current ? h("span", { class: "eyebrow", text: "  this browser" }) : ""), h("td", { class: "mono muted", text: x.ip }),
      h("td", { class: "muted", text: x.ua.replace(/^Mozilla\/5\.0 /, "").slice(0, 80) }), h("td", { text: `Since ${full(new Date(x.created).toISOString())}` }),
      h("td", { class: "n" }, x.current ? "" : h("button", { class: "key quiet", text: "Sign out", onclick: async () => { await api("/api/sessions/revoke", { method: "POST", body: { key: x.key } }); draw(); } })))));
    outAll.hidden = s.length < 2;
    log.replaceChildren(...a.map((e) => h("tr", {}, h("td", { class: "mono", text: full(e.at) }), h("td", { text: e.email || "—" }),
      h("td", { class: /refused/.test(e.action) ? "st-bad" : /refund/.test(e.action) ? "st-warn" : "", text: e.action }), h("td", { class: "muted", text: e.detail || "" }), h("td", { class: "mono muted", text: e.ip || "" }))));
    if (!a.length) log.append(h("tr", {}, h("td", { colspan: 5, class: "muted", text: "Nothing yet." })));
  };
  outAll.addEventListener("click", async () => { const r = await api("/api/sessions/revoke", { method: "POST", body: { all: true } }); toast(`Signed out ${r.revoked} other session${r.revoked === 1 ? "" : "s"}`); draw(); });
  await draw();
}

// ---- start ----
me = await api("/api/me");
$("#me").textContent = me.email;
await go(location.pathname, false);
refreshUnread();
setInterval(() => { if (!document.hidden) refreshUnread(); }, 60e3);
