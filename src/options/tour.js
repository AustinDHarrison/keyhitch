// Settings tour: lights one group at a time, dims the rest, and puts a card beside the group with
// one sentence and a short looping clip of what the setting does. Starts from setup's last step
// (options.html#tour) or the Tour link in the index. Esc or Skip ends it; ← and → move between stops.

const MARK = '<svg viewBox="0 0 24 24" width="11" height="11" aria-hidden="true"><path fill="currentColor" d="M2 5h20v15h-5.5v-3.5a4.5 4.5 0 0 0-9 0V20H2z"/></svg>';
const HEART = '<svg class="heart" viewBox="0 0 24 24" aria-hidden="true"><path fill="var(--love)" d="M12 21s-7.5-4.6-9.6-9.4C.9 8.2 3 4.5 6.6 4.5c2.1 0 3.6 1.2 5.4 3.2 1.8-2 3.3-3.2 5.4-3.2 3.6 0 5.7 3.7 4.2 7.1C19.5 16.4 12 21 12 21z"/></svg>';
const LOCK = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
const TICK = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="var(--ok)" stroke-width="2.6" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const popupTop = (cls = "") => `<div class="eyebrow ${cls}">Fill on example.com</div><div class="disp" style="margin-top:2px">you@icloud.com</div>`;

// Each clip is a small copy of the real screen. Static markup only: no page data goes in.
const CLIPS = {
  filling: `
    <div class="abs" style="left:24px;right:24px;top:12px">
      <div class="fl">Email</div>
      <div class="field on"><span class="caret L a-off"></span><span class="L a-on">you@icloud.com</span></div>
      <div class="fl" style="margin-top:8px">Password</div>
      <div class="field"><span class="dots L a-on">••••••••••</span></div>
      <div class="menu abs L a-list" style="left:0;right:0;top:54px">
        <div class="rows"><span class="sel L a-sel"></span>
          <div class="r"><b>work@company.com</b><span class="host">example.com</span></div>
          <div class="r"><b>you@icloud.com</b><span class="host">example.com · last used</span></div></div>
        <div class="mf">${MARK}Passbridge<span>↑↓ ↵</span></div>
      </div>
    </div>`,
  saving: `
    <div class="abs" style="inset:0;padding:16px 24px">
      <div class="disp" style="font-size:14px">Create account</div>
      <div class="field" style="height:26px;margin-top:8px"><span style="top:4px;font-size:12px">new@icloud.com</span></div>
      <div class="field" style="height:26px;margin-top:6px"><span class="dots" style="top:2px;font-size:13px">••••••••••••</span></div>
      <div class="float abs L a-bar" style="left:8px;right:8px;bottom:8px;height:76px;background:var(--bg)">
        <div class="abs L a-off2" style="inset:0;padding:10px 10px 0 12px">
          <div style="display:flex;align-items:center;gap:6px;white-space:nowrap"><span style="color:var(--accent-ink);display:grid">${MARK}</span><b style="font-weight:500">Save to Apple Passwords:</b><span style="box-shadow:inset 0 -1px 0 var(--line-2)">new@icloud.com</span><span class="host">example.com</span></div>
          <div style="display:flex;justify-content:flex-end;align-items:center;gap:6px;margin-top:8px">
            <span style="color:var(--fg-2);font-size:11.5px;margin-right:4px">Never for this site</span>
            <span style="padding:5px 10px;border-radius:var(--r-sm);box-shadow:inset 0 0 0 1px var(--line-2);font-weight:500">Not now</span>
            <span class="L a-press" style="padding:5px 12px;border-radius:var(--r-sm);background:var(--accent);color:var(--on-accent);font-weight:600">Save</span></div>
        </div>
        <div class="abs L a-on2" style="inset:0;display:flex;align-items:center;gap:8px;padding:0 14px;font-weight:500">${TICK}Saved to Apple Passwords</div>
      </div>
    </div>`,
  security: `
    <div class="float abs" style="left:24px;right:24px;top:16px">
      <div style="padding:12px 14px 10px">${popupTop()}</div>
      <div class="stat"><span class="abs L a-off" style="inset:0;display:flex;align-items:center;gap:8px;padding:0 14px"><i class="sq"></i>Keychain connected</span>
        <span class="abs L a-on" style="inset:0;display:flex;align-items:center;gap:8px;padding:0 14px;color:var(--fg-2)">${LOCK}Locked. Enter a new code to unlock.</span></div>
    </div>
    <div class="abs L a-toast" style="left:32px;right:32px;bottom:14px;height:34px;border-radius:var(--r-md);background:var(--fg);color:var(--bg);display:flex;align-items:center;gap:8px;padding:0 12px;font-size:12px;overflow:hidden"><i style="width:6px;height:6px;background:var(--accent)"></i>Password copied. Clears in 1 min.<i class="abs L a-shrink" style="left:0;bottom:0;width:100%;height:2px;background:var(--accent)"></i></div>
    <div class="abs L a-dark screen-off" style="inset:0;font-size:12px">Your Mac locks</div>`,
  checks: `
    <div class="float abs" style="left:24px;right:24px;top:16px;background:var(--bg)">
      <div class="eyebrow" style="padding:10px 14px 4px;font-size:10px">Also on this site</div>
      <div style="padding:4px 14px"><b style="display:block;font-weight:500;font-size:13px">work@company.com</b><span style="display:flex;gap:8px;align-items:baseline"><span class="host" style="font-size:11px">example.com</span><span class="warnt L a-flag" style="font-size:11.5px">Reused</span></span></div>
      <div style="padding:4px 14px 10px"><b style="display:block;font-weight:500;font-size:13px">family@icloud.com</b><span class="host" style="font-size:11px">shop.example.com</span></div>
      <div class="stat" style="background:var(--surface)"><i class="sq"></i>Keychain connected<b class="warnt L a-flag" style="margin-left:8px">1 reused password</b></div>
    </div>`,
  look: `
    <div class="float abs" style="left:40px;right:40px;top:20px;height:136px">
      <div class="abs lt" style="inset:0;padding:14px">${popupTop()}<div style="display:flex;gap:6px;margin-top:14px"><span class="key p">Fill login<kbd>↵</kbd></span><span class="key s">Copy password<kbd style="color:var(--fg-2)">⌘C</kbd></span></div></div>
      <div class="abs dk L a-fade" style="inset:0;padding:14px">${popupTop()}<div style="display:flex;gap:6px;margin-top:14px"><span class="key p">Fill login<kbd>↵</kbd></span><span class="key s">Copy password<kbd style="color:var(--fg-2)">⌘C</kbd></span></div></div>
    </div>`,
  keys: `
    <div class="abs" style="inset:0;padding:20px;display:flex;gap:16px">
      <div style="display:flex;gap:5px;align-items:flex-start"><kbd class="kc L k1">⌘</kbd><kbd class="kc L k2">⇧</kbd><kbd class="kc L k3" id="tourKey">L</kbd></div>
      <div class="float L a-pop" style="flex:1;align-self:stretch">
        <div style="display:flex;align-items:center;gap:6px;height:30px;padding:0 8px;background:var(--bg);font-size:10.5px;color:var(--fg-2)"><span class="mono" style="padding:2px 5px;border-radius:var(--r-sm);background:var(--raised);color:var(--fg)">example.com</span>Search</div>
        <div style="padding:8px 10px">${popupTop()}<div class="key p" style="margin-top:8px;height:28px">Fill login<kbd>↵</kbd></div></div>
      </div>
    </div>`,
  support: `
    <div class="abs" style="inset:0;padding:20px 24px">
      <span class="L a-press" style="display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border-radius:var(--r-sm);box-shadow:inset 0 0 0 1px var(--love);font-size:13px;font-weight:500">${HEART}Donate</span>
      <div class="float abs L a-on2" style="left:24px;right:24px;bottom:16px;padding:12px">
        <div class="host" style="font-size:10px">usepassbridge.com/donate</div>
        <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin-top:8px;font-weight:500;text-align:center">
          <span style="padding:6px 0;border-radius:var(--r-sm);box-shadow:inset 0 0 0 1px var(--line-2)">£3</span><span style="padding:6px 0;border-radius:var(--r-sm);box-shadow:inset 0 0 0 2px var(--fg)">£5</span><span style="padding:6px 0;border-radius:var(--r-sm);box-shadow:inset 0 0 0 1px var(--line-2)">£10</span><span style="padding:6px 0;border-radius:var(--r-sm);box-shadow:inset 0 0 0 1px var(--line-2)">Other</span></div>
      </div>
    </div>`,
  uninstall: `
    <div class="abs" style="left:20px;right:20px;top:12px">
      ${[["01", "Give Chrome its prompts back", "t1"], ["02", "Remove Passbridge Helper", "t2"], ["03", "Remove the extension", "t3"]].map(([n, t, c]) =>
        `<div style="height:44px;display:flex;align-items:center;gap:10px;border-bottom:1px solid var(--line);font-weight:500"><b class="mono" style="font-weight:500;font-size:10.5px;color:var(--fg-2)">${n}</b><span style="flex:1">${t}</span><span class="tk L ${c}"></span></div>`).join("")}
      <p style="margin:10px 0 0;font-size:12px;color:var(--fg-2)">Your passwords stay in Apple Passwords.</p>
    </div>`,
  end: `
    <div class="abs" style="inset:0;display:grid;place-items:center;text-align:center;padding:0 32px;color:var(--fg-2)">
      <span><span class="tk" style="display:inline-grid;width:32px;height:32px;animation:tk .9s var(--ease) both"></span>
      <span style="display:block;margin-top:10px">Run it again any time from <b style="color:var(--fg);font-weight:500">Tour</b> in the index.</span></span>
    </div>`,
};

const STOPS = [
  { id: "filling", title: "Your logins, under the field", text: "Click a login field and pick a login. Passbridge fills the username and password." },
  { id: "saving", title: "Save new passwords", text: "After you sign up or change a password, a bar at the bottom offers to save it to Apple Passwords." },
  { id: "security", title: "Locking and the clipboard", text: "Passbridge clears copied passwords after a minute, and can lock when your Mac locks." },
  { id: "checks", title: "Weak, reused and leaked", text: "Logins with a weak, reused or leaked password are marked in the popup." },
  { id: "look", title: "Dark or light", text: "Follows your Mac, or pick one." },
  { id: "keys", title: "Shortcuts", text: "Open Passbridge on any page with a shortcut. You can change the keys in Chrome." },
  { id: "support", title: "Donate", text: "Passbridge is free. If it saves you time, you can chip in from here." },
  { id: "uninstall", title: "Uninstall", text: "Three steps, in any order. Chrome gets its own password prompts back." },
  { id: null, clip: "end", title: "That's everything", text: "Settings save as you change them. Nothing here needs changing to get started." },
];

const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
let card = null;
let at = -1;
let onKey = null;
let onResize = null;

function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

function build() {
  card = el("div", "tour");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "Settings tour");
  card.tabIndex = -1;
  const top = el("div", "t-top");
  top.append(el("span", "lbl t-count"), Object.assign(el("button", "t-skip", "Skip tour"), { type: "button", onclick: () => show(STOPS.length - 1) }));
  const foot = el("div", "t-foot");
  const dots = el("span", "t-dots");
  for (let k = 0; k < STOPS.length - 1; k++) dots.append(el("i"));
  const back = Object.assign(el("button", "btn ghost t-back", "Back"), { type: "button", onclick: () => show(at - 1) });
  const next = Object.assign(el("button", "btn primary t-next", "Next"), { type: "button", onclick: () => (at === STOPS.length - 1 ? end() : show(at + 1)) });
  foot.append(dots, back, next);
  card.append(top, el("h3", "t-title"), el("p", "t-text"), el("div", "clip"), foot);
  document.body.append(card);
}

// Where the card goes: beside the group if there's room, else above or below it.
function place(group) {
  const r = group?.getBoundingClientRect();
  const w = card.offsetWidth, h = card.offsetHeight, gap = 24, vw = document.documentElement.clientWidth;
  let x, y;
  if (!group) { x = (vw - w) / 2; y = scrollY + Math.max(40, (innerHeight - h) / 3); }
  else if (vw - r.right >= w + gap + 16) { x = r.right + gap; y = scrollY + r.top; }
  else if (r.left >= w + gap + 16) { x = r.left - gap - w; y = scrollY + r.top; }
  else { x = Math.max(16, Math.min(r.right - w, vw - w - 16)); y = scrollY + (r.top >= h + gap ? r.top - gap - h : r.bottom + gap); }
  // keep it on screen
  y = Math.max(scrollY + 16, Math.min(y, scrollY + innerHeight - h - 16));
  card.style.left = `${Math.round(x)}px`;
  card.style.top = `${Math.round(y)}px`;
}

function scrollTo(group) {
  return new Promise((resolve) => {
    if (!group) return resolve();
    const r = group.getBoundingClientRect();
    const vw = document.documentElement.clientWidth, w = card.offsetWidth, h = card.offsetHeight;
    // No room beside a wide group: scroll so the card fits above it.
    const wide = vw - r.right < w + 40 && r.left < w + 40;
    const target = wide ? scrollY + r.top - h - 40 : scrollY + r.top - Math.max(24, (innerHeight - Math.max(r.height, 420)) / 2);
    const top = Math.max(0, Math.min(target, document.documentElement.scrollHeight - innerHeight));
    if (Math.abs(top - scrollY) < 2) return resolve();
    let done = false;
    const finish = () => { if (!done) { done = true; removeEventListener("scrollend", finish); resolve(); } };
    addEventListener("scrollend", finish);
    setTimeout(finish, 700);
    window.scrollTo({ top, behavior: reduce() ? "auto" : "smooth" });
  });
}

async function show(i) {
  i = Math.max(0, Math.min(STOPS.length - 1, i));
  at = i;
  const stop = STOPS[i];
  const last = i === STOPS.length - 1;
  const group = stop.id ? document.getElementById(stop.id) : null;
  document.querySelectorAll(".grp.lit").forEach((g) => g.classList.remove("lit"));
  group?.classList.add("lit");
  document.body.classList.toggle("tour-end", last);

  card.querySelector(".t-count").textContent = last ? "Done" : `${i + 1} of ${STOPS.length - 1}`;
  card.querySelector(".t-title").textContent = stop.title;
  card.querySelector(".t-text").textContent = stop.text;
  card.querySelector(".clip").innerHTML = CLIPS[stop.clip ?? stop.id]; // static markup from this file only
  if (stop.id === "keys") {
    const shown = document.getElementById("shortcut")?.textContent?.trim();
    const k = card.querySelector("#tourKey");
    if (k && shown && /^⌘⇧[A-Z0-9]$/.test(shown)) k.textContent = shown.slice(-1);
    if (shown && shown !== "Not set") card.querySelector(".t-text").textContent = `Open Passbridge on any page with ${shown}. You can change the keys in Chrome.`;
  }
  card.querySelector(".t-skip").hidden = last;
  card.querySelector(".t-back").hidden = i === 0 || last;
  card.querySelector(".t-next").textContent = last ? "Close" : i === STOPS.length - 2 ? "Finish" : "Next";
  card.querySelectorAll(".t-dots i").forEach((d, k) => { d.className = k < i || last ? "done" : k === i ? "now" : ""; });

  card.style.visibility = "hidden";
  card.classList.remove("enter");
  await scrollTo(group);
  if (at !== i) return;
  place(group);
  card.style.visibility = "";
  if (!reduce()) { void card.offsetWidth; card.classList.add("enter"); }
  card.focus({ preventScroll: true });
}

export function startTour() {
  if (card) return show(0);
  build();
  document.body.classList.add("touring");
  onKey = (e) => {
    if (e.key === "Escape") { e.preventDefault(); end(); }
    else if (e.key === "ArrowRight" && !e.target.closest?.("input, select, textarea")) { e.preventDefault(); if (at < STOPS.length - 1) show(at + 1); }
    else if (e.key === "ArrowLeft" && !e.target.closest?.("input, select, textarea")) { e.preventDefault(); if (at > 0) show(at - 1); }
  };
  onResize = () => place(STOPS[at]?.id ? document.getElementById(STOPS[at].id) : null);
  addEventListener("keydown", onKey);
  addEventListener("resize", onResize);
  chrome.storage.local.set({ tourSeen: true });
  return show(0);
}

export function end() {
  removeEventListener("keydown", onKey);
  removeEventListener("resize", onResize);
  document.querySelectorAll(".grp.lit").forEach((g) => g.classList.remove("lit"));
  document.body.classList.remove("touring", "tour-end");
  card?.remove();
  card = null;
  at = -1;
  if (location.hash === "#tour") history.replaceState(null, "", location.pathname);
}
