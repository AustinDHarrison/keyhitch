// usepassbridge.com: theme toggle and the try-it sign-in. No cookies; the only third-party script is Cloudflare's cookieless analytics beacon.
const root = document.documentElement;
const mq = matchMedia("(prefers-color-scheme: dark)");
const isDark = () => (root.dataset.theme || (mq.matches ? "dark" : "light")) === "dark";
const modeBtn = document.getElementById("mode");
const shot = document.getElementById("popShot");
function paint() {
  modeBtn.textContent = isDark() ? "Light" : "Dark";
  if (shot) shot.src = isDark() ? "/img/popup-dark.png" : "/img/popup-light.png";
}
modeBtn.addEventListener("click", () => {
  root.dataset.theme = isDark() ? "light" : "dark";
  try { localStorage.setItem("pb.site.theme", root.dataset.theme); } catch {}
  paint();
});
mq.addEventListener("change", paint);
paint();

// Try it: click the field, pick a login, both fields fill.
if (document.getElementById("try")) {
document.getElementById("try").addEventListener("submit", (e) => e.preventDefault());
const user = document.getElementById("tryUser");
const pass = document.getElementById("tryPass");
const list = document.getElementById("tryList");
const note = document.getElementById("tryNote");
const go = document.getElementById("tryGo");
const rows = [...list.querySelectorAll("button")];
let sel = 0;
function mark() { rows.forEach((r, i) => r.classList.toggle("sel", i === sel)); }
function open() { list.hidden = false; sel = 0; mark(); note.textContent = "Pick a login. Arrow keys and Enter work too."; }
function close() { list.hidden = true; }
function pick(r) {
  user.value = r.dataset.u;
  pass.value = "sample-password";
  close(); go.disabled = false;
  note.textContent = "Filled. In Chrome, this comes from Apple Passwords on your Mac.";
}
user.addEventListener("focus", open);
user.addEventListener("click", open);
user.addEventListener("keydown", (e) => {
  if (list.hidden) return;
  if (e.key === "ArrowDown") { sel = (sel + 1) % rows.length; mark(); e.preventDefault(); }
  else if (e.key === "ArrowUp") { sel = (sel - 1 + rows.length) % rows.length; mark(); e.preventDefault(); }
  else if (e.key === "Enter") { pick(rows[sel]); e.preventDefault(); }
  else if (e.key === "Escape") close();
});
rows.forEach((r, i) => {
  r.addEventListener("mousedown", (e) => e.preventDefault());
  r.addEventListener("mouseenter", () => { sel = i; mark(); });
  r.addEventListener("click", () => pick(r));
});
user.addEventListener("blur", () => setTimeout(close, 120));
go.addEventListener("click", () => { note.textContent = "That's it. No real sign-in happens here."; });
}

// Privacy policy: highlight the index entry for the section in view.
const toc = document.querySelector(".toc");
if (toc && "IntersectionObserver" in window) {
  const links = new Map([...toc.querySelectorAll("a")].map((a) => [a.getAttribute("href").slice(1), a]));
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) {
      links.forEach((a) => a.classList.remove("on"));
      links.get(e.target.id)?.classList.add("on");
    }
  }, { rootMargin: "-20% 0px -70% 0px" });
  document.querySelectorAll(".doc section[id]").forEach((s) => io.observe(s));
}
