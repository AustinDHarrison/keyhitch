// /download/mac: start the download once, shortly after the page shows, so the steps are on screen while it runs.
// ?start=0 turns it off. The button below still works either way.
(() => {
  const a = document.querySelector("a[data-auto]");
  if (!a || new URLSearchParams(location.search).get("start") === "0") return;
  try { if (sessionStorage.getItem("pb.dl." + location.pathname)) return; sessionStorage.setItem("pb.dl." + location.pathname, "1"); } catch {}
  setTimeout(() => {
    location.href = a.href;
    const lead = document.getElementById("dlLead");
    if (lead) lead.textContent = "Your download has started. If it didn't, use the button below.";
  }, 700);
})();
