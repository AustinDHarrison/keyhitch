// Return page after Stripe checkout: show the result, never any payment details.
(async () => {
  const id = new URLSearchParams(location.search).get("session_id");
  const title = document.getElementById("tTitle"), lead = document.getElementById("tLead");
  const note = document.getElementById("tNote"), heart = document.getElementById("tHeart");
  let status = null;
  try { if (id) status = (await (await fetch(`/api/donate/status?session_id=${encodeURIComponent(id)}`)).json()).status; } catch {}
  if (status === "complete") {
    title.textContent = "Thank you so much.";
    lead.textContent = "Your donation went through, and it really does make a difference. It keeps this site running and buys the time to fix Passbridge whenever Apple changes something. Thank you for backing it.";
    note.textContent = "Stripe has emailed you a receipt.";
    note.hidden = false;
    heart.removeAttribute("hidden");
  } else if (status === "open") {
    location.replace("/donate");
  } else {
    title.textContent = "We couldn't confirm that payment.";
    lead.textContent = "If you were charged, Stripe has emailed you a receipt. Otherwise you can try again from the donate page.";
  }
})();
