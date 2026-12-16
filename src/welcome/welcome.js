// Welcome: a short loop of Passbridge filling a login, then "Continue to setup".
const $ = (id) => document.getElementById(id);
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const user = document.querySelector(".f-user");
const opts = [...document.querySelectorAll(".opt")];
const EMAIL = "you@icloud.com";

function finalState() {
  $("userVal").textContent = EMAIL;
  $("passVal").textContent = "•".repeat(14);
  $("filled").classList.add("show");
}

async function play() {
  const stage = document.querySelector(".stage");
  for (;;) {
    stage.classList.remove("fade");
    $("userVal").textContent = ""; $("passVal").textContent = "";
    opts.forEach((o, i) => o.classList.toggle("sel", i === 1));
    await wait(900);
    user.classList.add("focus");                       // click into the field
    await wait(550);
    $("chooser").classList.add("open");                // Passbridge's list drops down
    await wait(800);
    opts.forEach((o, i) => o.classList.toggle("sel", i === 0)); // ↑ to the first login
    await wait(650);
    $("chooser").classList.remove("open");             // ↵
    for (let i = 1; i <= EMAIL.length; i++) { $("userVal").textContent = EMAIL.slice(0, i); await wait(14); }
    user.classList.remove("focus");
    for (let i = 1; i <= 14; i++) { $("passVal").textContent = "•".repeat(i); await wait(22); }
    await wait(180);
    $("filled").classList.add("show");
    await wait(2600);
    stage.classList.add("fade");
    await wait(600);
    $("filled").classList.remove("show");
    await wait(300);
  }
}

// Consent: setup only opens once the notice is accepted (stored with its version).
const NOTICE_VERSION = 1;
const accept = $("accept");
const go = $("go");
const quiet = document.querySelector(".quiet");
const sync = () => { go.setAttribute("aria-disabled", String(!accept.checked)); quiet.setAttribute("aria-disabled", String(!accept.checked)); };
chrome.storage.local.get("noticeAccepted").then(({ noticeAccepted }) => {
  accept.checked = noticeAccepted?.version === NOTICE_VERSION; sync();
});
accept.addEventListener("change", () => {
  sync();
  if (accept.checked) chrome.storage.local.set({ noticeAccepted: { version: NOTICE_VERSION, at: new Date().toISOString() } });
  else chrome.storage.local.remove("noticeAccepted");
});
sync();

// Let the page paint once before starting the entrance animation.
requestAnimationFrame(() => requestAnimationFrame(() => document.body.classList.add("ready")));
if (reduce) finalState(); else play();

