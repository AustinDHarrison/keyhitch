// Appearance: follows the system unless Settings › Appearance picks Dark or Light.
// Loaded first on every page so the right colours paint immediately.
const KEY = "pb.theme";
const apply = (v) => {
  if (v === "dark" || v === "light") document.documentElement.dataset.theme = v;
  else delete document.documentElement.dataset.theme;
};
try {
  apply(localStorage.getItem(KEY));
  chrome.storage?.local.get(KEY).then((r) => { apply(r[KEY]); localStorage.setItem(KEY, r[KEY] ?? "system"); });
  chrome.storage?.onChanged.addListener((c, area) => { if (area === "local" && c[KEY]) apply(c[KEY].newValue); });
} catch { /* not an extension page */ }
