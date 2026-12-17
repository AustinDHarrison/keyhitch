// Runs before paint: apply the visitor's saved theme, otherwise follow the system.
try { const t = localStorage.getItem("pb.site.theme"); if (t) document.documentElement.dataset.theme = t; } catch {}
