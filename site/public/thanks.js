// Return page after Stripe checkout: show the result, never any payment details.
(async () => {
  const id = new URLSearchParams(location.search).get("session_id");
  const title = document.getElementById("tTitle"), lead = document.getElementById("tLead");
  let status = null;
  try { if (id) status = (await (await fetch(`/api/donate/status?session_id=${encodeURIComponent(id)}`)).json()).status; } catch {}
  if (status === "complete") {
    title.textContent = "Thank you.";
    lead.textContent = "Your donation went through. Stripe emails you a receipt.";
  } else if (status === "open") {
    location.replace("/donate");
  } else {
    title.textContent = "We couldn't confirm that payment.";
    lead.textContent = "If you were charged, Stripe has emailed you a receipt. Otherwise you can try again from the donate page.";
  }
})();
