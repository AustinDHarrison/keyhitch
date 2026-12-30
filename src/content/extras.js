// Content script, next to autofill.js: notices "Sign in with ..." buttons, says where a QR code
// was right-clicked, and describes a page's fields for a report (never what's typed in them).
(() => {
  if (window.__keyhitchExtras) return;
  window.__keyhitchExtras = true;
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  if (!alive()) return;

  // ----- "Sign in with ..." -----
  const NAMES = [["Google", /google/i], ["Apple", /\bapple\b/i], ["Facebook", /facebook/i], ["Microsoft", /microsoft|office 365|outlook/i],
    ["GitHub", /github/i], ["LinkedIn", /linkedin/i], ["X", /twitter|\bwith x\b/i], ["Amazon", /amazon/i], ["Slack", /slack/i],
    ["Discord", /discord/i], ["GitLab", /gitlab/i], ["PayPal", /paypal/i], ["Yahoo", /yahoo/i]];
  const VERB = /\b(sign|log|signin|login|continue|connect|register|join)\b[\s\S]{0,24}\b(with|using|via)\b/i;
  const BUTTON = "button, a, [role=button], input[type=submit], input[type=button]";
  const labelOf = (el) => `${el.innerText ?? ""} ${el.value ?? ""} ${el.getAttribute("aria-label") ?? ""} ${el.title ?? ""}`.trim().slice(0, 200);
  // Google's own button is an iframe from accounts.google.com, whose label may be another language.
  const googleFrame = location.hostname === "accounts.google.com" && location.pathname.startsWith("/gsi/button") && window.top !== window;
  function providerOf(el) {
    const text = labelOf(el);
    if (text.length > 120 || !VERB.test(text)) return null;
    return NAMES.find(([, re]) => re.test(text))?.[0] ?? null;
  }
  document.addEventListener("click", (e) => {
    if (!e.isTrusted || !alive()) return;
    const btn = e.composedPath().find((el) => el instanceof Element && el.matches(BUTTON));
    const provider = googleFrame ? "Google" : btn ? providerOf(btn) : null;
    if (provider) chrome.runtime.sendMessage({ type: "providerUsed", provider }).catch(() => {});
  }, true);

  // Points at the button; pressing it stays yours.
  function showProvider(provider) {
    const el = [...document.querySelectorAll(BUTTON)].find((b) => b.getClientRects().length && providerOf(b) === provider) ??
      (provider === "Google" ? document.querySelector('iframe[src^="https://accounts.google.com/gsi/button"]') : null);
    if (!el) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
    el.focus({ preventScroll: true });
    const { outline, outlineOffset } = el.style;
    Object.assign(el.style, { outline: "3px solid #4A5A00", outlineOffset: "3px" });
    setTimeout(() => Object.assign(el.style, { outline, outlineOffset }), 2500);
  }

  // ----- QR code: where the right-click landed, in page pixels -----
  let spot = null;
  document.addEventListener("contextmenu", (e) => {
    if (!e.isTrusted) return;
    const el = e.composedPath()[0];
    spot = { x: e.clientX, y: e.clientY, el: el instanceof Element ? el.closest("svg") ?? el : null };
  }, true);
  function qrRect() {
    const s = spot;
    spot = null;
    if (!s) return null;
    const r = s.el?.getBoundingClientRect();
    const pic = r && r.width >= 60 && r.height >= 60 && r.width <= 900 && r.height <= 900;
    const box = pic ? { left: r.left, top: r.top, width: r.width, height: r.height }
      : { left: s.x - 250, top: s.y - 250, width: 500, height: 500 };
    return { ...box, viewWidth: innerWidth, viewHeight: innerHeight };
  }

  // ----- page report -----
  const clip = (s, n = 60) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  function describe() {
    const fields = [...document.querySelectorAll("input, select, textarea")].filter((el) => el.type !== "hidden").slice(0, 40).map((el) => {
      const r = el.getBoundingClientRect();
      const o = { tag: el.localName, type: el.type, name: clip(el.name), id: clip(el.id), autocomplete: clip(el.getAttribute("autocomplete")),
        placeholder: clip(el.placeholder), label: clip(el.labels?.[0]?.textContent || el.getAttribute("aria-label")),
        maxlength: el.maxLength > 0 ? el.maxLength : "", shown: r.width > 0 && r.height > 0, seenAs: window.__keyhitchKind?.(el) ?? "nothing" };
      return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== "" && v !== undefined));
    });
    return { forms: document.forms.length, fields };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type === "qr:rect") reply(qrRect());
    else if (msg.type === "report:describe") reply(describe());
    else if (msg.type === "signin:show") showProvider(msg.provider);
  });
})();
