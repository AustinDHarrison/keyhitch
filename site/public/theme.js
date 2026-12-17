// Runs before paint: apply the visitor's saved theme, otherwise follow the system.
try { const t = localStorage.getItem("pb.site.theme"); if (t) document.documentElement.dataset.theme = t; } catch {}
// Scroll-in motion only when the visitor hasn't asked for less. site.js reveals the content;
// if it never runs, drop the class so nothing stays hidden.
if (matchMedia("(prefers-reduced-motion: no-preference)").matches && "IntersectionObserver" in window) {
  document.documentElement.classList.add("mo");
  setTimeout(() => { if (!window.pbMotion) document.documentElement.classList.remove("mo"); }, 2500);
}
