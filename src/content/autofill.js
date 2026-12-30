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
    try { close(); } catch { /* ignore */ }
  }
  function send(msg) {
    if (dead || !alive()) { shutDown(); return Promise.resolve(null); }
    try { return chrome.runtime.sendMessage(msg).catch((e) => { if (!alive()) shutDown(); else throw e; }); }
    catch { shutDown(); return Promise.resolve(null); }
  }
  let lastField = null;
  let host = null, frame = null, frameKind = null, token = null, navigating = false, filling = false, openId = 0;
  // Fields seen as passwords. "Show password" buttons turn them into text fields; they're still passwords.
  const secrets = new WeakSet();
  const noteSecret = (el) => { if (isPassword(el)) secrets.add(el); };
  let siteOff = false, quiet = false; // the list is off on this site / shows as an icon first
  let forced = null;                  // { el, part }: a field picked from the right-click menu
  let dot = null;                     // quiet mode's icon

  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
  };
  // A field you couldn't see on the page: transparent, tiny or parked off to the side. Some pages
  // hide extra fields like this to collect what a password manager fills.
  const hiddenFromYou = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || r.right + scrollX <= 0 || r.bottom + scrollY <= 0) return true;
    let o = 1;
    for (let n = el; n instanceof Element; n = n.parentElement ?? n.getRootNode().host) {
      const cs = getComputedStyle(n);
      o *= parseFloat(cs.opacity);
      if (o < 0.1 || /inset\((100|50)%/.test(cs.clipPath) || cs.clip === "rect(0px, 0px, 0px, 0px)") return true;
    }
    return false;
  };
  const hintOf = (el) => `${el.name} ${el.id} ${el.placeholder} ${el.getAttribute("aria-label") ?? ""} ${el.labels?.[0]?.textContent ?? ""}`;
  const textLike = (el) => el instanceof HTMLInputElement && ["text", "email", "tel", "number", ""].includes(el.type) && !secrets.has(el);

  const isPassword = (el) => el instanceof HTMLInputElement && el.type === "password";
  const isSecret = (el) => isPassword(el) || (el instanceof HTMLInputElement && el.type === "text" && secrets.has(el));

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

  // Whole words, so "design" or "blog" on a contact page doesn't count.
  const ACCOUNT_TEXT = /\b(sign|log)[\s-]?(in|on|into|up)\b|\blogin\b|\bregister\b|create (an |your )?account|einlogg|inlogg|logga in|zalog/i;
  const isUsername = (el) => {
    if (!textLike(el) || el.type === "number" || isOtp(el)) return false;
    const ac = (el.autocomplete || "").toLowerCase();
    if (ac.includes("username")) return true;
    // An email field counts as a login field only on a login form, so checkout, newsletter and
    // contact forms keep Chrome's own address suggestions.
    if (!ac.includes("email") && el.type !== "email" && !USER_HINT.test(hintOf(el))) return false;
    const scope = el.form ?? document;
    return !!scope.querySelector("input[type=password]") ||
      ACCOUNT_TEXT.test(`${scope.textContent?.slice(0, 2000) ?? ""} ${document.title}`);
  };

  const SIGN_IN = /\b(sign|log)[\s-]?(in|on|into)\b|\blogin\b/i;
  const SIGN_UP = /sign.?up|create (an |your |a )?(new )?account|\bregister\b|\bjoin\b|new password|(choose|set|change|reset|create) (a |your )?password/i;
  // The form's own words, without links and buttons: "No account? Sign up" sits on most sign-in forms.
  function ownText(scope) {
    const top = scope === document ? document.body : scope;
    if (!top) return "";
    const walk = document.createTreeWalker(top, NodeFilter.SHOW_TEXT);
    let out = "";
    for (let i = 0; i < 600 && out.length < 3000 && walk.nextNode(); i++) {
      if (!walk.currentNode.parentElement?.closest("a, button, [role=button], script, style, noscript")) out += `${walk.currentNode.data} `;
    }
    return out;
  }
  /** Is this field on a form for a new account or password? Unclear forms count as sign-in, which also offers emails. */
  function isSignUp(el) {
    const scope = el.form ?? document;
    if (scope.querySelector("input[autocomplete~='new-password']")) return true;
    if ([...scope.querySelectorAll("input[type=password]")].filter(visible).length >= 2) return true;
    if (scope.querySelector("input[autocomplete~='current-password']")) return false;
    if (SIGN_UP.test(hintOf(el))) return true;
    // The first button after the field that says either one.
    for (const b of scope.querySelectorAll("button, input[type=submit], [role=button]")) {
      if (!(el.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
      const text = `${b.textContent ?? ""} ${b.value ?? ""} ${b.getAttribute("aria-label") ?? ""}`;
      if (SIGN_IN.test(text)) return false;
      if (SIGN_UP.test(text)) return true;
    }
    const text = ownText(scope);
    return !SIGN_IN.test(text) && SIGN_UP.test(text);
  }
  function isNewPassword(el) {
    if (!isPassword(el)) return false;
    const ac = (el.autocomplete || "").toLowerCase();
    if (ac.includes("new-password")) return true;
    if (ac.includes("current-password")) return false;
    const scope = el.form ?? document;
    const pws = [...scope.querySelectorAll("input[type=password]")].filter(visible);
    if (pws.length >= 2) return pws.indexOf(el) > 0 || pws.length === 2; // sign-up (pw + confirm) or change (current, new, confirm)
    return isSignUp(el);
  }

  // Email fields on a sign-up form: Keyhitch offers your own email addresses instead of
  // saved logins. (Other email fields, like checkout forms, are left to Chrome.)
  const isEmailField = (el) => textLike(el) && el.type !== "number" && !isOtp(el) &&
    (el.type === "email" || /\bemail\b/i.test(el.autocomplete || "") || /e-?mail/i.test(hintOf(el)));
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
    const pws = [...scope.querySelectorAll("input[type=password]")].filter((i) => visible(i) && !i.disabled && !i.readOnly && (i === anchor || !hiddenFromYou(i)));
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
    // The field you picked is always used; any other one has to be visible to you.
    const inputs = [...scope.querySelectorAll("input")].filter((i) => visible(i) && !i.disabled && !i.readOnly && (i === anchor || !hiddenFromYou(i)));
    const passwords = inputs.filter(isSecret);
    const pw = anchor && isSecret(anchor) ? anchor : passwords[0] ?? null;
    let user = anchor && isUsername(anchor) ? anchor : null;
    if (!user) {
      const before = pw ? inputs.slice(0, inputs.indexOf(pw)) : inputs;
      user = before.reverse().find(isUsername) ??
        // Nothing says "username" (say, "Customer number"): the text field just before the password.
        (pw?.form ? before.find((i) => i.form === pw.form && textLike(i) && !isOtp(i) && !/captcha|search/i.test(hintOf(i))) : null) ?? null;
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
  let reportedLogin = null; // the address it was reported for (single-page sites change it without loading)
  const checkLoginPage = () => {
    const has = [...document.querySelectorAll("input")].some((i) => visible(i) && (isPassword(i) || isUsername(i) || (isEmailField(i) && isSignUp(i))));
    if (has && reportedLogin !== location.href) {
      reportedLogin = location.href;
      // Phishing warnings stay on where the list is off.
      send({ type: "guardPage" }).then((r) => { holdPastes = !!r?.data?.paste; holdForms = !!r?.data?.forms; }).catch(() => {});
      if (siteOff) return;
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
  new MutationObserver(() => { if (reportedLogin !== location.href) { clearTimeout(loginCheckTimer); loginCheckTimer = setTimeout(checkLoginPage, 250); } })
    .observe(document.documentElement, { subtree: true, childList: true });
  document.addEventListener("DOMContentLoaded", checkLoginPage);
  document.addEventListener("readystatechange", checkLoginPage);
  addEventListener("pageshow", checkLoginPage);
  document.addEventListener("focusin", (e) => { if (reportedLogin !== location.href && ["login", "new", "email"].includes(kindOf(e.composedPath()[0]))) checkLoginPage(); }, true);

  // ----- phishing warnings (see lib/guard.js) -----

  // A password pasted on a site you haven't used with Keyhitch is checked before the page sees it.
  let holdPastes = false, heldPaste = null, guardBar = null, guardToken = null;
  function insert({ el, text }) {
    if (!el.isConnected) return;
    el.focus({ preventScroll: true });
    if (!document.execCommand("insertText", false, text)) setValue(el, text); // keeps the caret, undo and maxlength
  }
  window.addEventListener("paste", async (e) => {
    const el = e.composedPath()[0];
    if (!holdPastes || dead || !e.isTrusted || !isSecret(el) || el.disabled || el.readOnly) return;
    const text = e.clipboardData?.getData("text/plain");
    if (!text) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const paste = { el, text };
    // If the check fails or is slow, paste as normal rather than losing it.
    const r = await Promise.race([send({ type: "guardPaste", text }).catch(() => null), new Promise((ok) => setTimeout(ok, 1500))]);
    if (!r?.data?.warn) return insert(paste);
    heldPaste = paste;
    setTimeout(() => { if (heldPaste === paste) heldPaste = null; }, 120000);
  }, true);

  // A sign-in form whose address is on another site: ask before the password goes there. Pages that
  // send the password with a script instead can't be seen from here.
  let holdForms = false, heldForm = null, passForm = null;
  const own = (proto, prop) => Object.getOwnPropertyDescriptor(proto, prop).get; // a field named "action" hides form.action
  window.addEventListener("submit", async (e) => {
    const form = e.target, btn = e.submitter;
    if (passForm === form) { passForm = null; return; }
    if (!holdForms || dead || !(form instanceof HTMLFormElement)) return;
    if (![...form.querySelectorAll("input")].some((i) => isSecret(i) && i.value)) return;
    const to = btn?.hasAttribute("formaction") ? btn.formAction : own(HTMLFormElement.prototype, "action").call(form);
    let dest;
    try { dest = new URL(to, location.href); } catch { return; }
    if (!dest.protocol.startsWith("http") || dest.hostname === location.hostname) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const held = { form, btn };
    const r = await Promise.race([send({ type: "guardForm", to: dest.origin }).catch(() => null), new Promise((ok) => setTimeout(ok, 1500))]);
    if (!r?.data?.warn) return submit(held);
    heldForm = held;
  }, true);
  function submit({ form, btn }) {
    if (!form.isConnected) return;
    passForm = form;
    try { HTMLFormElement.prototype.requestSubmit.call(form, btn?.isConnected ? btn : undefined); } finally { passForm = null; }
  }

  function closeGuard() { const b = guardBar; guardBar = guardToken = null; b?.remove(); }
  function showGuard(token) {
    if (!alive()) return shutDown();
    if (window.top !== window) return;
    closeGuard();
    const bar = document.createElement("keyhitch-guard");
    const f = document.createElement("iframe");
    f.src = chrome.runtime.getURL(`src/guard/guard.html?t=${encodeURIComponent(token)}`);
    Object.assign(f.style, { width: "100%", height: "64px", border: "0", borderRadius: "8px", display: "block", colorScheme: "normal",
      boxShadow: "0 0 0 1px rgba(0,0,0,.08), 0 20px 40px rgba(0,0,0,.18)", background: "transparent" });
    bar.attachShadow({ mode: "closed" }).append(f);
    Object.assign(bar.style, { position: "fixed", top: "12px", zIndex: "2147483647", display: "block",
      width: "min(720px, calc(100vw - 24px))", left: "max(12px, calc(50vw - 360px))" });
    protect(bar);
    bar.frame = f;
    guardBar = bar;
    guardToken = token;
    document.documentElement.append(bar);
    // Put it back if the page takes it out (some sites redraw everything). The toolbar badge stays either way.
    let tries = 0;
    const mo = new MutationObserver(() => {
      if (guardBar !== bar || ++tries > 200) return mo.disconnect();
      if (!bar.isConnected) document.documentElement.append(bar);
    });
    mo.observe(document.documentElement, { childList: true });
  }

  // ----- passkeys (see passkey-main.js) -----
  let passkeyReady = false;
  window.addEventListener("message", (e) => {
    if (e.source !== window || typeof e.data?.__keyhitch !== "string") return;
    if (e.data.__keyhitch === "passkey-ready") passkeyReady = true;
    else if (e.data.__keyhitch === "passkey-gone") passkeyReady = false;
  });
  // With the list off there is nowhere to offer the passkey, so Chrome keeps its own request.
  if (alive()) chrome.storage.sync.get({ passkeys: true, inlineSuggestions: true }).then(({ passkeys, inlineSuggestions }) => {
    if (!passkeys || !inlineSuggestions) window.postMessage({ __keyhitchCmd: "passkey-off" }, location.origin);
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
    clearTicks = 0;
    clearTimer = setInterval(() => {
      if (!host) { clearInterval(clearTimer); return; }
      // The field can go away or move without any event (next step of a sign-in, a banner loading).
      if (!lastField?.isConnected || !visible(lastField)) return close();
      position();
      const c = pageClear();
      // Send changes at once. Repeat often at first, so a frame that is still loading hears it
      // without delay, then every second.
      if (c !== lastClear || ++clearTicks < 14 || clearTicks % 7 === 0) { lastClear = c; send({ type: "inlineClear", token, clear: c }).catch(() => {}); }
    }, 150);
  }

  function position() {
    placeDot();
    if (!host || !lastField) return;
    const anchor = splitBoxes(lastField)?.[0] ?? lastField;
    const r = anchor.getBoundingClientRect();
    const under = window.innerHeight - r.bottom, need = Math.max(240, (frame?.offsetHeight ?? 0) + 12);
    const below = under > need || under >= r.top;
    const want = {
      left: `${Math.max(8, Math.min(r.left, window.innerWidth - 328))}px`,
      top: below ? `${r.bottom + 6}px` : "auto",
      bottom: below ? "auto" : `${window.innerHeight - r.top + 6}px`,
    };
    for (const [k, v] of Object.entries(want)) if (host.style[k] !== v) host.style[k] = v;
  }
  // The most height the list can use on either side of the field.
  const roomFor = (el) => { const r = el.getBoundingClientRect(); return Math.round(Math.max(120, Math.min(380, Math.max(window.innerHeight - r.bottom, r.top) - 12))); };

  function close() {
    hideDot();
    host?.remove();
    clearInterval(clearTimer);
    host = frame = frameKind = null;
    navigating = false;
    openId++; // drop an open() that is still waiting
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
    if (siteOff || dead) return;
    if (quiet) showDot(field, kind); else open(field, kind);
  };

  const isEmpty = (el) => (splitBoxes(el) ?? [el]).every((b) => !b.value);

  // `part`: asked for from the right-click menu, so it opens whatever the field holds or the settings say.
  async function open(field, kind, part = null) {
    if (dead || !alive()) return shutDown();
    hideDot();
    lastField = field;
    forced = part ? { el: field, part } : null;
    const variant = `${kind}${kind === "login" && isEmailField(field) ? "+e" : ""}${part ? "!" : ""}`;
    if (host && frameKind !== variant) close();
    if (!host) {
      // Ask every time: the setting may have changed, and the background forgets tokens when it restarts.
      const id = ++openId;
      const res = await send({ type: "inlineOpen", token, asked: !!part }).catch(() => null);
      if (res?.ok && res.data.off) siteOff = true;
      if (id !== openId || !res?.ok || !res.data.enabled || !field.isConnected || (!part && !isEmpty(field))) return;
      token = res.data.token;
      host = document.createElement("keyhitch-inline");
      const shadow = host.attachShadow({ mode: "closed" });
      frame = document.createElement("iframe");
      frame.src = chrome.runtime.getURL(`src/inline/inline.html?t=${encodeURIComponent(token)}&k=${kind}${passkeyReady && kind === "login" ? "&pk=1" : ""}${kind === "login" && isEmailField(field) ? "&e=1" : ""}&h=${roomFor(field)}${kind === "new" ? newRules(field) : ""}`);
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
    noteSecret(el);
    if (filling) return;
    if (host && forced?.el === el) return; // already showing what you asked for
    const kind = kindOf(el);
    if (kind) {
      lastField = el;
      if (isEmpty(el)) suggest(el, kind); else hideDot();
    } else if ((host || dot) && el !== host) close();
  }, true);

  document.addEventListener("pointerdown", (e) => {
    if (e.composedPath().includes(host)) return;
    const el = e.composedPath()[0], kind = kindOf(el);
    if (!kind) { if (host) close(); }
    // Clicking the field you're already in brings the list back (after Esc, for example).
    else if (!host && el.getRootNode().activeElement === el && isEmpty(el)) suggest(el, kind);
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
    noteSecret(e.composedPath()[0]);
    if (dot && e.composedPath()[0] === dot.field && dot.field.value) hideDot();
    if (host && e.composedPath()[0] === lastField && lastField.value && !navigating) close();
  }, true);
  window.__keyhitchKind = kindOf; // for content/extras.js (same isolated world; pages can't see it)
  window.addEventListener("scroll", position, { passive: true, capture: true });
  window.addEventListener("resize", position, { passive: true });

  // ----- noticing new / changed passwords -----

  function pickPassword(scope) {
    const pws = [...scope.querySelectorAll("input")].filter((i) => isSecret(i) && i.value);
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
    // Two-step sign-ins often keep the username in a hidden field for password managers.
    const username = user?.value || scope.querySelector("input[autocomplete~='username']")?.value || "";
    const key = `${username}\n${pw.value}`;
    if (key === lastSent) return;
    lastSent = key;
    send({ type: "capture", username, password: pw.value }).catch(() => {});
  }

  const SUBMIT_TEXT = /sign.?in|log.?in|continue|next|submit|create|register|sign.?up|save|update|change/i;
  document.addEventListener("submit", (e) => capture(e.target), true);
  document.addEventListener("click", (e) => {
    const btn = e.composedPath().find((el) => el instanceof HTMLElement &&
      (el.matches?.("button, input[type=submit], [role=button]")));
    if (!btn) return;
    const text = `${btn.textContent ?? ""} ${btn.value ?? ""} ${btn.getAttribute("aria-label") ?? ""}`;
    if ((btn.type === "submit" && btn.form) || SUBMIT_TEXT.test(text)) capture(btn);
  }, true);
  document.addEventListener("keydown", (e) => {
    const el = e.composedPath()[0];
    if (e.key === "Enter" && !navigating && el instanceof HTMLInputElement && (isSecret(el) || isUsername(el))) capture(el);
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
    if (msg.type === "guard:show") return showGuard(msg.token);
    if (msg.type === "guard:resize") { if (guardBar) guardBar.frame.style.height = `${Math.min(msg.height, 200)}px`; return; }
    if (msg.type === "guard:close") {
      if (msg.token === guardToken) closeGuard();
      return;
    }
    if (msg.type === "guard:paste") { const p = heldPaste; heldPaste = null; if (msg.go && p) insert(p); return; }
    if (msg.type === "guard:form") { const f = heldForm; heldForm = null; if (msg.go && f) submit(f); return; }
    if (msg.type === "fill") {
      if (location.hostname !== msg.hostname) return reply({ filled: false });
      filling = true; // moving between fields while filling must not reopen the list
      let filled = false;
      try { filled = msg.newPassword ? fillNewPassword(String(msg.newPassword)) : msg.code ? fillCode(String(msg.code)) : msg.email ? fillEmail(String(msg.email)) : fillLogin(msg); }
      finally { filling = false; }
      if (filled) close();
      reply({ filled });
    } else if (msg.type === "menu:open") reply({ opened: openFromMenu(msg.kind) });
    else if (msg.type === "passkey:use") usePasskey();
    else if (msg.type === "inline:close") close();
    else if (msg.type === "inline:resize" && frame) { frame.style.height = `${Math.min(msg.height, 380)}px`; position(); }
  });
})();
