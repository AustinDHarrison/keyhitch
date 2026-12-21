// Donate page: Ko-fi's donation panel opens inside the card. Nothing is fetched from Ko-fi until the visitor presses Donate.
(async () => {
  const $ = (id) => document.getElementById(id);
  let cfg = {};
  try { cfg = await (await fetch("/api/config")).json(); } catch {}
  if (!cfg.kofi || !/^[A-Za-z0-9_]{1,50}$/.test(cfg.kofi)) { $("soon").hidden = false; return; }

  const page = `https://ko-fi.com/${cfg.kofi}`;
  $("kofiLink").href = page; $("kofiTab").href = page; $("kofiNote").hidden = false;
  const go = $("kofiGo"); go.removeAttribute("aria-disabled");
  let frame = null;
  go.addEventListener("click", () => {
    if (!frame) {
      frame = document.createElement("iframe");
      frame.src = `${page}/?hidefeed=true&widget=true&embed=true&preview=true`;
      frame.title = "Donate to Keyhitch through Ko-fi";
      frame.referrerPolicy = "strict-origin-when-cross-origin";
      $("kofiPanel").append(frame);
    }
    $("pick").hidden = true; $("kofiPanel").hidden = false; $("kofiAlt").hidden = false; $("back").hidden = false;
  });
  $("back").addEventListener("click", () => {
    $("kofiPanel").hidden = true; $("kofiAlt").hidden = true; $("back").hidden = true; $("pick").hidden = false; go.focus();
  });
})();
