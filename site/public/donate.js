// Donate page: pick an amount, then Stripe's embedded checkout mounts in place.
(async () => {
  const $ = (id) => document.getElementById(id);
  const amounts = [...document.querySelectorAll(".amount")];
  const other = $("other"), go = $("go"), goLabel = $("goLabel"), err = $("err");
  let amount = 500, checkout = null;

  const fmt = (p) => "£" + (p % 100 ? (p / 100).toFixed(2) : p / 100);
  function choose(p, fromOther) {
    amount = p;
    amounts.forEach((b) => { const on = !fromOther && Number(b.dataset.amount) === p; b.classList.toggle("on", on); b.setAttribute("aria-checked", on); });
    goLabel.textContent = p ? `Donate ${fmt(p)}` : "Donate";
    go.toggleAttribute("disabled", !p);
  }
  amounts.forEach((b) => b.addEventListener("click", () => { other.value = ""; choose(Number(b.dataset.amount)); }));
  const hint = $("otherHint");
  other.addEventListener("input", () => {
    const v = Math.round(parseFloat(other.value) * 100);
    const ok = Number.isFinite(v) && v >= 100 && v <= 50000;
    choose(ok ? v : 0, true);
    hint.classList.toggle("bad", !!other.value && !ok);
    hint.textContent = !other.value || ok ? "Any amount from £1 to £500." : v < 100 ? "The smallest donation is £1." : "The largest donation is £500.";
    if (!other.value) choose(500);
  });

  let cfg = { enabled: false };
  try { cfg = await (await fetch("/api/config")).json(); } catch {}
  if (!cfg.enabled || typeof Stripe !== "function") { $("soon").hidden = false; go.setAttribute("aria-disabled", "true"); return; }
  const stripe = Stripe(cfg.publishableKey);

  go.addEventListener("click", async () => {
    if (!amount) return;
    err.hidden = true; go.setAttribute("aria-disabled", "true");
    try {
      checkout = await stripe.createEmbeddedCheckoutPage({
        fetchClientSecret: async () => {
          const r = await fetch("/api/donate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount }) });
          const d = await r.json();
          if (!r.ok) throw new Error(d.error || "Couldn't start the payment.");
          return d.clientSecret;
        },
      });
      $("pick").hidden = true; $("checkout").hidden = false; $("back").hidden = false;
      checkout.mount("#checkout");
    } catch (e) {
      err.textContent = e.message || "Couldn't start the payment. Try again."; err.hidden = false;
    } finally { go.removeAttribute("aria-disabled"); }
  });

  $("back").addEventListener("click", () => {
    checkout?.destroy(); checkout = null;
    $("checkout").hidden = true; $("back").hidden = true; $("pick").hidden = false;
  });
})();
