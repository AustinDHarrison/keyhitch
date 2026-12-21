// Donate page: Ko-fi's donation panel loads inside the card as soon as the page opens.
(async () => {
  const $ = (id) => document.getElementById(id);
  let cfg = {};
  try { cfg = await (await fetch("/api/config")).json(); } catch {}
  if (!cfg.kofi || !/^[A-Za-z0-9_]{1,50}$/.test(cfg.kofi)) { $("soon").hidden = false; $("kofiPanel").hidden = true; return; }

  const page = `https://ko-fi.com/${cfg.kofi}`;
  const frame = document.createElement("iframe");
  frame.src = `${page}/?hidefeed=true&widget=true&embed=true&preview=true`;
  frame.title = "Donate to Keyhitch through Ko-fi";
  frame.referrerPolicy = "strict-origin-when-cross-origin";
  $("kofiPanel").append(frame);
  $("kofiTab").href = page; $("kofiAlt").hidden = false;
})();
