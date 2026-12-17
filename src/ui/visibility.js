// Clickjacking guard for the frames Passbridge puts inside web pages (inline chooser, save
// prompt). The page can't read these frames, but it could hide them (opacity, filters) or cover
// them and trick you into clicking "fill" or "Save". Chrome's IntersectionObserver v2 reports
// whether this frame is actually visible on screen, unobscured and without visual effects from
// the page. Until it has been visible for a moment, clicks and Enter/Space are ignored.

const MIN_VISIBLE_MS = 500;
let visibleSince = null;
let guarded = false;

/** True when the frame has been visible long enough to accept a click (or no guard is running). */
export const visibleNow = () => !guarded || (visibleSince !== null && performance.now() - visibleSince >= MIN_VISIBLE_MS);

/** @param {(e: Event) => void} [onBlocked] called when a click or key is ignored */
export function guardClicks(onBlocked) {
  if (!("isVisible" in IntersectionObserverEntry.prototype)) return; // not Chromium: no guard available
  guarded = true;
  const io = new IntersectionObserver((entries) => {
    const e = entries[entries.length - 1];
    if (e.isVisible) visibleSince ??= performance.now();
    else visibleSince = null;
  }, { trackVisibility: true, delay: 100, threshold: [0, 1] });
  io.observe(document.documentElement);

  const block = (e) => {
    if (visibleNow()) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.isTrusted) onBlocked?.(e);
  };
  addEventListener("click", block, true);
  addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") block(e); }, true);
}
