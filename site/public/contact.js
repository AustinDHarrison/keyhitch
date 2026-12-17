// Contact form: Turnstile spam check, then POST /api/contact. Falls back to the email links when the form is off.
(async () => {
  const $ = (id) => document.getElementById(id);
  const form = $("cform"), msg = $("cMsg"), count = $("cCount"), err = $("cErr"), send = $("cSend");
  let max = 2000, token = "", widget = null;
  msg.addEventListener("input", () => { count.textContent = `${msg.value.length} / ${max}`; count.classList.toggle("bad", msg.value.length > max); });

  let cfg = {};
  try { cfg = await (await fetch("/api/config")).json(); } catch {}
  if (!cfg.contact || !cfg.turnstileSiteKey) { $("cOff").hidden = false; send.disabled = true; return; }
  max = cfg.messageMax || max; msg.maxLength = max; count.textContent = `0 / ${max}`;

  window.onTurnstileLoad = () => {
    widget = turnstile.render("#cTurnstile", { sitekey: cfg.turnstileSiteKey, theme: "auto", size: "flexible",
      callback: (t) => { token = t; }, "expired-callback": () => { token = ""; }, "error-callback": () => { token = ""; } });
  };
  const s = document.createElement("script");
  s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?onload=onTurnstileLoad&render=explicit"; s.async = true;
  document.head.appendChild(s);

  function fail(text) { err.textContent = text; err.hidden = false; }
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); err.hidden = true;
    const data = Object.fromEntries(new FormData(form));
    if (!data.topic) return fail("Choose a topic.");
    if (!$("cEmail").checkValidity() || !data.email) return fail("Enter a valid email address so we can reply.");
    if ((data.message || "").trim().length < 10) return fail("Your message is a little short.");
    if (!token) return fail("Please finish the spam check above the button.");
    send.disabled = true; send.textContent = "Sending…";
    try {
      const r = await fetch("/api/contact", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...data, token }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "Couldn't send your message. Please email us instead.");
      form.hidden = true; $("cSent").hidden = false;
    } catch (x) {
      fail(x.message);
      token = ""; if (widget !== null) turnstile.reset(widget);
    } finally { send.disabled = false; send.textContent = "Send message"; }
  });
})();
