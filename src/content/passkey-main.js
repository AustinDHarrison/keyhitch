// Runs in the page's own JavaScript world (manifest "world": "MAIN").
//
// Sites that support passkeys start a "conditional" WebAuthn request on page load, which makes
// Chrome put a passkey row in its own dropdown. Keyhitch holds that request instead and offers
// "Sign in with a passkey" in its chooser. When you pick it, the site's request is replayed as a
// normal one, so Chrome shows its passkey sheet (iCloud Keychain, Touch ID) and the site gets
// the result exactly as if Chrome's dropdown had been used. Keyhitch never sees or stores the
// passkey or its signature; Chrome and macOS do the cryptography.
(() => {
  const creds = navigator.credentials;
  if (!creds?.get || window.__keyhitchPasskey) return;
  window.__keyhitchPasskey = true;

  const originalGet = creds.get.bind(creds);
  let pending = null; // { options, resolve, reject }
  let enabled = true;
  const post = (type) => window.postMessage({ __keyhitch: type }, location.origin);

  creds.get = function (options) {
    if (!enabled || options?.mediation !== "conditional" || !options.publicKey) return originalGet(options);
    // Already cancelled: "abort" won't fire again, so answer now.
    if (options.signal?.aborted) return Promise.reject(options.signal.reason ?? new DOMException("Aborted", "AbortError"));
    if (pending) pending.reject(new DOMException("Superseded", "AbortError"));
    return new Promise((resolve, reject) => {
      pending = { options, resolve, reject };
      const signal = options.signal;
      signal?.addEventListener("abort", () => {
        if (pending?.options !== options) return;
        pending = null;
        reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
        post("passkey-gone");
      }, { once: true });
      post("passkey-ready");
    });
  };

  window.addEventListener("message", (e) => {
    if (e.source !== window || typeof e.data?.__keyhitchCmd !== "string") return;
    if (e.data.__keyhitchCmd === "passkey-off") {
      enabled = false;
      if (pending) { const p = pending; pending = null; originalGet(p.options).then(p.resolve, p.reject); }
    } else if (e.data.__keyhitchCmd === "passkey-use" && pending) {
      const p = pending;
      pending = null;
      const { mediation, ...rest } = p.options; // same request, shown as Chrome's normal passkey sheet
      originalGet(rest).then(p.resolve, (err) => {
        // The site gave up on its request (aborted it, or started another): pass that on.
        if (p.options.signal?.aborted || pending) return p.reject(err);
        // Cancelled: put the quiet request back so it can be offered again.
        pending = p;
        post("passkey-ready");
        if (err?.name !== "NotAllowedError") console.debug("[keyhitch] passkey:", err);
      });
    }
  });
})();
