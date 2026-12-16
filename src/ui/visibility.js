// Clickjacking guard for the frames Passbridge puts inside web pages (inline chooser, save
// prompt). The page can't read these frames, but it could hide them (opacity, filters) or cover
// them and trick you into clicking "fill" or "Save". Chrome's IntersectionObserver v2 reports
// whether this frame is actually visible on screen, unobscured and without visual effects from
// the page. Until it has been visible for a moment, clicks and Enter/Space are ignored.

const MIN_VISIBLE_MS = 500;
let visibleSince = null;

export function guardClicks() {
  if (!("isVisible" in IntersectionObserverEntry.prototype)) return; // not Chromium: no guard available
  const io = new IntersectionObserver((entries) => {
    const e = entries[entries.length - 1];
    if (e.isVisible) visibleSince ??= performance.now();
    else visibleSince = null;
  }, { trackVisibility: true, delay: 100, threshold: [0, 1] });
  io.observe(document.documentElement);

  const ok = () => visibleSince !== null && performance.now() - visibleSince >= MIN_VISIBLE_MS;
  const block = (e) => {
    if (ok()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  addEventListener("click", block, true);
  addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") block(e); }, true);
}
