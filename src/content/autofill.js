// Content script: finds login and verification-code fields, shows the inline chooser (an
// isolated extension iframe, so the page can't read your usernames or codes), and fills.
(() => {
  if (window.__keyhitch) return;
  window.__keyhitch = true;

  const USER_HINT = /user|login|email|e-mail|account|identifier|phone/i;
  const OTP_HINT = /one.?time|otp|totp|2fa|mfa|two.?factor|verification.?code|verify.?code|auth.?code|security.?code|passcode|token|\bcode\b/i;
  // After the extension is reloaded or updated, this copy keeps running on open tabs but can no
  // longer talk to the extension. Every call goes through send(), which then shuts it down quietly.
  const alive = () => { try { return !!chrome.runtime?.id; } catch { return false; } };
  let dead = false;
  function shutDown() {
    if (dead) return;
    dead = true;
    disabled = true;
    try { close(); } catch { /* ignore */ }
  }
  function send(msg) {
    if (dead || !alive()) { shutDown(); return Promise.resolve(null); }
    try { return chrome.runtime.sendMessage(msg).catch((e) => { if (!alive()) shutDown(); else throw e; }); }
    catch { shutDown(); return Promise.resolve(null); }
  }
  let lastField = null;
  let host = null, frame = null, frameKind = null, token = null, disabled = false, navigating = false;
  let siteOff = false, quiet = false; // the list is off on this site / shows as an icon first
  let askedToken = false;
  let forced = null;                  // { el, part }: a field picked from the right-click menu
  let dot = null;                     // quiet mode's icon

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
  };
  const hintOf = (el) => `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute("aria-label") ?? ""} ${el.labels?.[0]?.textContent ?? ""}`;
  const textLike = (el) => el instanceof HTMLInputElement && ["text", "email", "tel", "number", ""].includes(el.type);

  const isPassword = (el) => el instanceof HTMLInputElement && el.type === "password";

  // Codes that aren't sign-in codes: checkout, address and payment fields.
  const NOT_OTP_HINT = /zip|postal|post.?code|promo|coupon|discount|voucher|gift|redeem|referr|invit|country|area.?code|dial|sort.?code|swift|bic\b|iban|routing|tracking|product|sku|cvc|cvv|csc|captcha/i;
  const NOT_OTP_AC = /postal-code|country|tel|address|cc-|street|bday/;
  const isOtp = (el) => {
    if (!textLike(el)) return false;
    const ac = (el.autocomplete || "").toLowerCase();
    if (ac.includes("one-time-code")) return true;
    if (ac.includes("username") || ac.includes("email") || el.type === "email") return false;
    if (NOT_OTP_AC.test(ac) || NOT_OTP_HINT.test(hintOf(el))) return false;
    if (splitBoxes(el)) return true;
    const max = el.maxLength;
    return OTP_HINT.test(hintOf(el)) && (max <= 0 || (max >= 4 && max <= 10));
  };

  const isUsername = (el) => {
    if (!textLike(el) || el.type === "number" || isOtp(el)) return false;
    const ac = (el.autocomplete || "").toLowerCase();
    if (ac.includes("username")) return true;
    // An email field counts as a login field only on a login form, so checkout, newsletter and
    // contact forms keep Chrome's own address suggestions.
    if (!ac.includes("email") && el.type !== "email" && !USER_HINT.test(hintOf(el))) return false;
    const scope = el.form ?? document;
    return !!scope.querySelector("input[type=password]") ||
      /sign|log/i.test(`${scope.textContent?.slice(0, 2000) ?? ""} ${document.title}`);
  };

  const NEW_HINT = /sign.?up|create (an |your )?account|register|join|new password|choose a password|set a password|change password|reset password/i;
  function isNewPassword(el) {
    if (!isPassword(el)) return false;
    const ac = (el.autocomplete || "").toLowerCase();
    if (ac.includes("new-password")) return true;
    if (ac.includes("current-password")) return false;
    const scope = el.form ?? document;
    const pws = [...scope.querySelectorAll("input[type=password]")].filter(visible);
    if (pws.length >= 2) return pws.indexOf(el) > 0 || pws.length === 2; // sign-up (pw + confirm) or change (current, new, confirm)
    return NEW_HINT.test(`${hintOf(el)} ${(scope.textContent ?? "").slice(0, 3000)}`);
  }

  // Email fields on a sign-up form: Keyhitch offers your own email addresses instead of
  // saved logins. (Other email fields, like checkout forms, are left to Chrome.)
  const isEmailField = (el) => textLike(el) && el.type !== "number" && !isOtp(el) &&
    (el.type === "email" || /\bemail\b/i.test(el.autocomplete || "") || /e-?mail/i.test(hintOf(el)));
  const isSignUp = (el) => {
    const scope = el.form ?? document;
    if (scope.querySelector("input[autocomplete~='new-password']")) return true;
    const pws = [...scope.querySelectorAll("input[type=password]")].filter(visible);
    if (pws.length >= 2) return true;
    return /sign.?up|create (an |your )?account|register|join/i.test(`${hintOf(el)} ${(scope.textContent ?? "").slice(0, 3000)}`);
  };
  const kindOf = (el) => (isOtp(el) ? "otp" : isNewPassword(el) ? "new" :
    isEmailField(el) && isSignUp(el) ? "email" :
    isPassword(el) || isUsername(el) ? "login" : null);

  function fillEmail(email) {
    const target = lastField?.isConnected && (forced?.el === lastField || isEmailField(lastField) || isUsername(lastField)) ? lastField : null;
    if (!target) return false;
    setValue(target, email);
    return true;
  }

  // Fill a generated password into the new-password field(s) near the anchor (and its confirm box).
  function fillNewPassword(password) {
    if (forced?.part === "new" && forced.el.isConnected && !isPassword(forced.el)) { setValue(forced.el, password); return true; }
    const anchor = lastField?.isConnected && isPassword(lastField) ? lastField : null;
    const scope = anchor?.form ?? document;
    const pws = [...scope.querySelectorAll("input[type=password]")].filter((i) => visible(i) && !i.disabled && !i.readOnly);
    let targets = pws.filter((i) => (i.autocomplete || "").includes("new-password"));
    if (!targets.length) targets = pws.length === 3 ? pws.slice(1) : pws.length === 2 ? pws : anchor ? [anchor] : pws.slice(0, 1);
    if (!targets.length) return false;
    targets.forEach((t) => setValue(t, password));
    return true;
  }

  // 4–8 adjacent single-character inputs, the common "split" code UI.
  function splitBoxes(el) {
    if (!(el instanceof HTMLInputElement) || el.maxLength !== 1) return null;
    const scope = el.form ?? el.parentElement?.parentElement ?? document;
    const boxes = [...scope.querySelectorAll("input")].filter((i) => i.maxLength === 1 && textLike(i) && visible(i));
    return boxes.length >= 4 && boxes.length <= 8 && boxes.includes(el) ? boxes : null;
  }

  function fieldsNear(anchor) {
    const scope = anchor?.form ?? document;
    const inputs = [...scope.querySelectorAll("input")].filter((i) => visible(i) && !i.disabled && !i.readOnly);
    const passwords = inputs.filter(isPassword);
    const pw = anchor && isPassword(anchor) ? anchor : passwords[0] ?? null;
    let user = anchor && isUsername(anchor) ? anchor : null;
    if (!user) {
      const before = pw ? inputs.slice(0, inputs.indexOf(pw)) : inputs;
      user = before.reverse().find(isUsername) ?? null;
    }
    return { user, pw };
  }

  // Works with React/Vue/Angular controlled inputs.
  function setValue(el, value) {
    el.focus({ preventScroll: true });
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    setter.call(el, value);
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: value }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  // A field you picked yourself is filled even when Keyhitch wouldn't have recognised it.
  function fillForced({ username, password }) {
    const { el, part } = forced;
    if (part === "password" || isPassword(el)) {
      if (part !== "password" && username) { const { user } = fieldsNear(el); if (user) setValue(user, username); }
      setValue(el, password);
      return true;
    }
    if (username) setValue(el, username);
    const scope = el.form ?? document;
    const pw = [...scope.querySelectorAll("input[type=password]")].find((i) => visible(i) && !i.disabled && !i.readOnly);
    if (pw && password) setValue(pw, password);
    return true;
  }

  function fillLogin({ username, password }) {
    if (forced?.el === lastField && forced?.el.isConnected) return fillForced({ username, password });
    const anchor = lastField?.isConnected && ["login", "new"].includes(kindOf(lastField)) ? lastField : null;
    const { user, pw } = fieldsNear(anchor);
    if (!user && !pw) return false;
    if (user && username) setValue(user, username);
    if (pw && password) setValue(pw, password);
    (pw ?? user).blur?.();
    return true;
  }

  function fillCode(code) {
    let target = lastField?.isConnected && (isOtp(lastField) || (forced?.el === lastField && forced?.part === "otp")) ? lastField : null;
    target ??= [...document.querySelectorAll("input")].find((i) => visible(i) && isOtp(i)) ?? null;
    if (!target) return false;
    const boxes = splitBoxes(target);
    if (boxes && boxes.length === code.length) code.split("").forEach((d, i) => setValue(boxes[i], d));
    else setValue(target, code);
    return true;
  }

  // ----- keep Chrome's own menu out of the way -----
  //
  // Sites that support passkeys mark login fields with autocomplete="... webauthn", which makes
  // Chrome open its own passkey/password menu right where Keyhitch's chooser goes. With the
  // setting on (default), Keyhitch removes just that token. The site's own "Sign in with
  // passkey" button still works; only Chrome's dropdown on the field goes away.
  // (Not on sites where you've turned Keyhitch's list off: Chrome's menu is all you have there.)
  let hideChromeMenu = false;
  const myKey = location.hostname.toLowerCase().replace(/^www\./, "");
  if (alive()) Promise.all([chrome.storage.sync.get({ hideChromeMenu: true, quietList: false }), chrome.storage.local.get({ offSites: [] })]).then(([s, l]) => {
    siteOff = l.offSites.includes(myKey);
    quiet = s.quietList;
    hideChromeMenu = s.hideChromeMenu && !siteOff;
    if (hideChromeMenu) stripAll();
    if (siteOff) { close(); window.postMessage({ __keyhitchCmd: "passkey-off" }, location.origin); }
  }).catch(() => {});
  try {
    chrome.storage.onChanged.addListener((c, area) => {
      if (area === "sync" && c.quietList) { quiet = c.quietList.newValue === true; hideDot(); }
      if (area !== "local" || !c.offSites) return;
      siteOff = (c.offSites.newValue ?? []).includes(myKey);
      token = null; // ask the background again: it also knows the page around this frame
      close();
    });
  } catch { /* the extension was reloaded */ }
  function strip(el) {
    if (!hideChromeMenu || !(el instanceof HTMLInputElement)) return;
    const ac = el.getAttribute("autocomplete");
    if (ac && /\bwebauthn\b/i.test(ac)) {
      const rest = ac.replace(/\bwebauthn\b/ig, "").replace(/\s+/g, " ").trim();
      el.setAttribute("autocomplete", rest || "username");
    }
  }
  function stripAll(root = document) { root.querySelectorAll?.("input[autocomplete*=webauthn i]").forEach(strip); }
  new MutationObserver((muts) => {
    if (!hideChromeMenu) return;
    for (const m of muts) {
      if (m.type === "attributes") strip(m.target);
      else m.addedNodes.forEach((n) => { if (n.nodeType === 1) { strip(n); stripAll(n); } });
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["autocomplete"] });

  // ----- tell the background whether this page has a login form -----
  // (Used only to switch Chrome's address/email suggestions off on login pages.)
  let reportedLogin = false;
  const checkLoginPage = () => {
    if (siteOff) return;
    const has = [...document.querySelectorAll("input")].some((i) => visible(i) && (isPassword(i) || isUsername(i) || (isEmailField(i) && isSignUp(i))));
    if (has && !reportedLogin) {
      reportedLogin = true;
      send({ type: "loginPage", has: true }).then((r) => {
        // Sites often focus the email field on load, before Chrome's address menu was switched
        // off, so Chrome may already be showing it. Re-focus the field to dismiss it.
        const el = document.activeElement;
        if (r?.ok && r.data.changed && el instanceof HTMLInputElement && kindOf(el)) {
          el.blur();
          setTimeout(() => el.focus({ preventScroll: true }), 30);
        }
      }).catch(() => {});
    }
  };
  let loginCheckTimer = null;
  new MutationObserver(() => { if (!reportedLogin) { clearTimeout(loginCheckTimer); loginCheckTimer = setTimeout(checkLoginPage, 250); } })
    .observe(document.documentElement, { subtree: true, childList: true });
  document.addEventListener("DOMContentLoaded", checkLoginPage);
  document.addEventListener("readystatechange", checkLoginPage);
  addEventListener("pageshow", checkLoginPage);
  document.addEventListener("focusin", (e) => { if (!reportedLogin && ["login", "new", "email"].includes(kindOf(e.composedPath()[0]))) checkLoginPage(); }, true);

  // ----- passkeys (see passkey-main.js) -----
  let passkeyReady = false;
  window.addEventListener("message", (e) => {
    if (e.source !== window || typeof e.data?.__keyhitch !== "string") return;
    if (e.data.__keyhitch === "passkey-ready") passkeyReady = true;
    else if (e.data.__keyhitch === "passkey-gone") passkeyReady = false;
  });
  if (alive()) chrome.storage.sync.get({ passkeys: true }).then(({ passkeys }) => {
    if (!passkeys) window.postMessage({ __keyhitchCmd: "passkey-off" }, location.origin);
  }).catch(() => {});
  function usePasskey() {
    close();
    // WebAuthn needs the page itself focused, not our frame.
    (lastField?.isConnected ? lastField : document.body)?.focus?.({ preventScroll: true });
    window.focus();
    setTimeout(() => window.postMessage({ __keyhitchCmd: "passkey-use" }, location.origin), 50);
  }

  // ----- inline chooser -----

  // Page stylesheets can't hide or fade our frames (inline !important beats them). Page scripts
  // still could, so the frames themselves also refuse clicks unless they're really visible
  // (see ui/visibility.js).
  function protect(el) {
    for (const [k, v] of Object.entries({ opacity: "1", filter: "none", transform: "none", "clip-path": "none",
      mask: "none", "mix-blend-mode": "normal", visibility: "visible", "pointer-events": "auto" })) {
      el.style.setProperty(k, v, "important");
    }
  }

  // Chrome's own visibility check (in the frame) fails on pages that wrap their sign-in form in
  // an iframe with fades or transforms, such as Apple's. So this page also reports, from here,
  // whether anything in it could hide or cover the chooser: the frame must be fully on screen,
  // the page root unfaded and unfiltered, our host the last thing in the page (it has the top
  // z-index, so nothing later can paint over it), and no dialog, popover or fullscreen element
  // above it. The frame accepts clicks when either check holds.
  const plain = (cs) => parseFloat(cs.opacity) >= 1 && cs.filter === "none" && cs.transform === "none" &&
    cs.visibility === "visible" && cs.mixBlendMode === "normal" && (!cs.clipPath || cs.clipPath === "none") &&
    (!cs.maskImage || cs.maskImage === "none") && cs.display !== "none";
  // A pseudo-element that draws something (it could paint over the chooser and let clicks through).
  const drawn = (el, pseudo) => { const c = getComputedStyle(el, pseudo).content; return !!c && c !== "none" && c !== "normal"; };
  function pageClear() {
    if (!host || !frame || host.parentNode !== document.documentElement || host.nextSibling) return false;
    if (document.fullscreenElement || document.querySelector(":modal, :popover-open")) return false;
    // The page's own scripts can restyle our host element (not the frame inside its closed shadow root).
    if (!plain(getComputedStyle(document.documentElement)) || !plain(getComputedStyle(host)) || !plain(getComputedStyle(frame))) return false;
    if (drawn(document.documentElement, "::after") || drawn(host, "::before") || drawn(host, "::after")) return false;
    const r = frame.getBoundingClientRect();
    return r.width >= 300 && r.height >= 20 && r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth
      && !document.hidden;
  }
  let lastClear = null, clearTimer = null, clearTicks = 0;
  function watchClear() {
    clearInterval(clearTimer);
    lastClear = null;
    clearTimer = setInterval(() => {
      if (!host) { clearInterval(clearTimer); return; }
      const c = pageClear();
      // Send changes at once, and repeat every second so a frame that just loaded hears it.
      if (c !== lastClear || ++clearTicks % 7 === 0) { lastClear = c; send({ type: "inlineClear", token, clear: c }).catch(() => {}); }
    }, 150);
  }

  function position() {
    placeDot();
    if (!host || !lastField) return;
    const anchor = splitBoxes(lastField)?.[0] ?? lastField;
    const r = anchor.getBoundingClientRect();
    const below = window.innerHeight - r.bottom > 240 || r.top < 240;
    Object.assign(host.style, {
      left: `${Math.max(8, Math.min(r.left, window.innerWidth - 328))}px`,
      top: below ? `${r.bottom + 6}px` : "auto",
      bottom: below ? "auto" : `${window.innerHeight - r.top + 6}px`,
    });
  }

  function close() {
    hideDot();
    host?.remove();
    clearInterval(clearTimer);
    host = frame = frameKind = null;
    navigating = false;
  }

  // Quiet mode: a small icon at the end of the field. It holds nothing private, so it lives in
  // the page (in a closed shadow root); the list still opens in Keyhitch's own frame.
  function hideDot() { dot?.host.remove(); dot = null; }
  function placeDot() {
    if (!dot) return;
    if (!dot.field.isConnected || !visible(dot.field)) return hideDot();
    const r = dot.field.getBoundingClientRect();
    const y = r.top + r.height / 2;
    // Step left past the site's own icon (a "show password" eye) if one is there.
    let x = r.right - 26;
    for (let i = 0; i < 2; i++) {
      const at = document.elementsFromPoint(x + 10, y).find((el) => el !== dot.host);
      if (!at || at === dot.field || at.contains(dot.field) || x - 26 < r.left) break;
      x -= 28;
    }
    Object.assign(dot.host.style, { left: `${x}px`, top: `${y - 10}px` });
  }
  function showDot(field, kind) {
    close();
    lastField = field;
    const el = document.createElement("keyhitch-dot");
    const b = document.createElement("button");
    b.type = "button"; b.tabIndex = -1; b.title = "Show Keyhitch (or press ↓)"; b.setAttribute("aria-label", "Show Keyhitch");
    b.style.cssText = "all:initial;display:grid;place-items:center;width:20px;height:20px;border-radius:4px;background:#D7F55B;color:#12130F;cursor:pointer;box-shadow:0 0 0 1px rgba(0,0,0,.12)";
    b.innerHTML = '<svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 5h20v15h-5.5v-3.5a4.5 4.5 0 0 0-9 0V20H2z" fill="currentColor"/></svg>';
    b.addEventListener("pointerdown", (e) => { if (!e.isTrusted) return; e.preventDefault(); e.stopPropagation(); hideDot(); open(field, kind); });
    el.attachShadow({ mode: "closed" }).append(b);
    Object.assign(el.style, { position: "fixed", zIndex: "2147483646", display: "block", width: "20px", height: "20px" });
    dot = { host: el, field, kind };
    document.documentElement.append(el);
    placeDot();
  }
  const suggest = (field, kind) => {
    if (siteOff || disabled) return;
    if (quiet) showDot(field, kind); else open(field, kind);
  };

  async function open(field, kind, part = null) {
    if ((disabled && !part) || !alive()) return shutDown();
    lastField = field;
    forced = part ? { el: field, part } : null;
    if (askedToken && !part) token = null; // that one came from the menu; the list may be off here
    if (!token) {
      try {
        const res = await send({ type: "inlineOpen", asked: !!part });
        if (res?.ok && res.data.off) { siteOff = true; return; }
        if (!res?.ok || !res.data.enabled) { disabled = true; return; }
        token = res.data.token;
        askedToken = !!part;
      } catch { disabled = true; return; }
      if (lastField !== field) return; // you've moved on
    }
    const variant = `${kind}${kind === "login" && isEmailField(field) ? "+e" : ""}${part ? "!" : ""}`;
    if (host && frameKind !== variant) close();
    if (!host) {
      host = document.createElement("keyhitch-inline");
      const shadow = host.attachShadow({ mode: "closed" });
      frame = document.createElement("iframe");
      frame.src = chrome.runtime.getURL(`src/inline/inline.html?t=${encodeURIComponent(token)}&k=${kind}${passkeyReady && kind === "login" ? "&pk=1" : ""}${kind === "login" && isEmailField(field) ? "&e=1" : ""}${kind === "new" ? newRules(field) : ""}`);
      frameKind = variant;
      Object.assign(frame.style, {
        width: "320px", height: "60px", border: "0", borderRadius: "6px", colorScheme: "normal", display: "block",
        boxShadow: "0 0 0 1px rgba(0,0,0,.08), 0 20px 40px rgba(0,0,0,.14)", background: "transparent",
      });
      shadow.append(frame);
      Object.assign(host.style, { position: "fixed", zIndex: "2147483647", display: "block" });
      protect(host);
      document.documentElement.append(host);
      watchClear();
    }
    position();
  }

  // What the site says about new passwords, for the generator.
  function newRules(field) {
    const rules = (field.getAttribute("passwordrules") ?? "").slice(0, 300);
    return `${rules ? `&pr=${encodeURIComponent(rules)}` : ""}${field.maxLength > 0 ? `&ml=${field.maxLength}` : ""}`;
  }

  // Right-click menu: open the list on the field under the menu.
  let menuField = null;
  document.addEventListener("contextmenu", (e) => { if (e.isTrusted) menuField = e.composedPath()[0]; }, true);
  function openFromMenu(part) {
    const ok = (el) => el instanceof HTMLInputElement && el.isConnected && !el.disabled && !el.readOnly && (isPassword(el) || textLike(el));
    const deep = () => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a; };
    const el = ok(menuField) ? menuField : ok(deep()) ? deep() : null;
    if (!el || !["login", "password", "otp", "new"].includes(part)) return false;
    close();
    el.focus({ preventScroll: true });
    open(el, part === "password" ? "login" : part, part);
    return true;
  }

  document.addEventListener("focusin", (e) => {
    const el = e.composedPath()[0];
    strip(el);
    if (forced?.el === el) return; // the list you asked for is already on its way
    const kind = kindOf(el);
    if (kind) {
      lastField = el;
      const boxes = kind === "otp" ? splitBoxes(el) : null;
      const empty = boxes ? boxes.every((b) => !b.value) : !el.value;
      if (empty) suggest(el, kind); else hideDot();
    } else if ((host || dot) && el !== host) close();
  }, true);

  document.addEventListener("pointerdown", (e) => {
    if (host && !e.composedPath().includes(host) && !kindOf(e.composedPath()[0])) close();
  }, true);

  // Keyboard: ↓/↑ to move through the chooser, ↵ to pick (only after you've moved), Esc to close.
  // Only real key presses: a page can dispatch synthetic keydown events on its own field, and
  // without this check it could pick a row and read what Keyhitch fills.
  document.addEventListener("keydown", (e) => {
    if (dot && !host && e.isTrusted && e.key === "ArrowDown" && e.composedPath()[0] === dot.field) {
      const { field, kind } = dot;
      e.preventDefault();
      hideDot();
      return void open(field, kind);
    }
    if (dot && e.isTrusted && e.key === "Escape") hideDot();
    if (!host || !e.isTrusted) return;
    if (e.key === "Escape") return close();
    if (e.composedPath()[0] !== lastField) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") navigating = true;
    else if (e.key !== "Enter" || !navigating) return;
    e.preventDefault();
    e.stopPropagation();
    send({ type: "inlineKey", token, key: e.key }).catch(() => {});
  }, true);

  document.addEventListener("input", (e) => {
    if (dot && e.composedPath()[0] === dot.field && dot.field.value) hideDot();
    if (host && e.composedPath()[0] === lastField && lastField.value && !navigating) close();
  }, true);
  window.__keyhitchKind = kindOf; // for content/extras.js (same isolated world; pages can't see it)
  window.addEventListener("scroll", position, { passive: true, capture: true });
  window.addEventListener("resize", position, { passive: true });

  // ----- noticing new / changed passwords -----

  function pickPassword(scope) {
    const pws = [...scope.querySelectorAll("input[type=password]")].filter((i) => i.value);
    if (!pws.length) return null;
    const fresh = pws.find((i) => (i.autocomplete || "").includes("new-password"));
    if (fresh) return fresh;
    if (pws.length === 3) return pws[1];                       // current, new, confirm
    if (pws.length === 2) return pws[0].value === pws[1].value ? pws[0] : pws[1]; // sign-up confirm, or current+new
    return pws[0];
  }

  let lastSent = "";
  function capture(origin) {
    const scope = origin?.closest?.("form") ?? origin?.form ?? document;
    const pw = pickPassword(scope) ?? (scope !== document ? pickPassword(document) : null);
    if (!pw) {
      // Username-only step of a multi-step login.
      const user = [...scope.querySelectorAll("input")].find((i) => visible(i) && isUsername(i) && i.value);
      if (user) send({ type: "stage1", username: user.value }).catch(() => {});
      return;
    }
    const { user } = fieldsNear(pw);
    const key = `${user?.value ?? ""}\n${pw.value}`;
    if (key === lastSent) return;
    lastSent = key;
    send({ type: "capture", username: user?.value ?? "", password: pw.value }).catch(() => {});
  }

  const SUBMIT_TEXT = /sign.?in|log.?in|continue|next|submit|create|register|sign.?up|save|update|change/i;
  document.addEventListener("submit", (e) => capture(e.target), true);
  document.addEventListener("click", (e) => {
    const btn = e.composedPath().find((el) => el instanceof HTMLElement &&
      (el.matches?.("button, input[type=submit], [role=button]")));
    if (!btn) return;
    const text = `${btn.textContent ?? ""} ${btn.value ?? ""} ${btn.getAttribute("aria-label") ?? ""}`;
    if (btn.type === "submit" || SUBMIT_TEXT.test(text)) capture(btn);
  }, true);
  document.addEventListener("keydown", (e) => {
    const el = e.composedPath()[0];
    if (e.key === "Enter" && !navigating && el instanceof HTMLInputElement && (isPassword(el) || isUsername(el))) capture(el);
  }, true);

  // ----- save prompt (top frame only) -----

  let saveHost = null;
  function showSave(token) {
    if (!alive()) return shutDown();
    if (window.top !== window) return;
    saveHost?.remove();
    saveHost = document.createElement("keyhitch-save");
    const shadow = saveHost.attachShadow({ mode: "closed" });
    const f = document.createElement("iframe");
    f.src = chrome.runtime.getURL(`src/save/save.html?t=${encodeURIComponent(token)}`);
    Object.assign(f.style, {
      width: "100%", height: "56px", border: "0", borderRadius: "8px", display: "block", colorScheme: "normal",
      boxShadow: "0 0 0 1px rgba(0,0,0,.08), 0 20px 40px rgba(0,0,0,.18)", background: "transparent",
    });
    shadow.append(f);
    // A bar along the bottom centre of the window. No transform: protect() pins it to none.
    Object.assign(saveHost.style, { position: "fixed", bottom: "20px", zIndex: "2147483647", display: "block",
      width: "min(620px, calc(100vw - 24px))", left: "max(12px, calc(50vw - 310px))" });
    protect(saveHost);
    saveHost.frame = f;
    document.documentElement.append(saveHost);
  }
  if (window.top === window) {
    send({ type: "savePending" }).then((r) => r?.ok && r.data.token && showSave(r.data.token)).catch(() => {});
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg.type === "save:show") return showSave(msg.token);
    if (msg.type === "save:close") { saveHost?.remove(); saveHost = null; return; }
    if (msg.type === "save:resize" && saveHost) { saveHost.frame.style.height = `${Math.min(msg.height, 260)}px`; return; }
    if (msg.type === "fill") {
      if (location.hostname !== msg.hostname) return reply({ filled: false });
      reply({ filled: msg.newPassword ? fillNewPassword(String(msg.newPassword)) : msg.code ? fillCode(String(msg.code)) : msg.email ? fillEmail(String(msg.email)) : fillLogin(msg) });
    } else if (msg.type === "menu:open") reply({ opened: openFromMenu(msg.kind) });
    else if (msg.type === "passkey:use") usePasskey();
    else if (msg.type === "inline:close") close();
    else if (msg.type === "inline:resize" && frame) { frame.style.height = `${Math.min(msg.height, 380)}px`; position(); }
  });
})();
