// Finds the QR code in a picture of the tab, and hands its setup link to Apple Passwords.
// Everything happens in this window: the picture and the key are gone when it closes.
import { h, rpc } from "../ui/rpc.js";
import { parseSetup } from "../lib/otpauth.js";

const main = document.getElementById("main");

/** Reads one area (in image pixels), scaled so a code of any size has a fair chance. */
function read(img, x, y, w, ht, scale) {
  const c = new OffscreenCanvas(Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(ht * scale)));
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, x, y, w, ht, 0, 0, c.width, c.height);
  const d = ctx.getImageData(0, 0, c.width, c.height);
  return self.jsQR(d.data, c.width, c.height, { inversionAttempts: "attemptBoth" })?.data || null;
}

function find(img, rect) {
  const tries = [];
  if (rect) { // around the thing that was right-clicked, with a margin for the white border
    const k = img.width / rect.viewWidth, m = 24;
    const x = Math.max(0, (rect.left - m) * k), y = Math.max(0, (rect.top - m) * k);
    const w = Math.min(img.width - x, (rect.width + 2 * m) * k), ht = Math.min(img.height - y, (rect.height + 2 * m) * k);
    if (w > 20 && ht > 20) for (const size of [600, 1000, 300]) tries.push([x, y, w, ht, Math.min(2, size / Math.max(w, ht))]);
  }
  tries.push([0, 0, img.width, img.height, Math.min(1, 1600 / img.width)], [0, 0, img.width, img.height, 1]);
  // Then in overlapping quarters, for a small code on a big page.
  for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1], [.5, .5]]) tries.push([i * img.width * .4, j * img.height * .4, img.width * .6, img.height * .6, 1]);
  for (const t of tries) { const text = read(img, ...t); if (text) return text; }
  return null;
}

function show(title, ...kids) { main.replaceChildren(h("h1", {}, title), ...kids); }
const done = () => h("button", { class: "btn", onclick: () => window.close() }, "Close");

try {
  const job = await rpc("qrJob", { token: new URLSearchParams(location.search).get("t") });
  if (job.error) throw new Error(job.error);
  const img = await createImageBitmap(await (await fetch(job.image)).blob());
  const text = find(img, job.rect);
  if (!text) throw new Error("Keyhitch couldn't find a QR code. Scroll so the whole code is showing, then try again.");
  const s = parseSetup(text);
  const note = h("p", { hidden: true, role: "status" });
  const say = (t) => { note.textContent = t; note.hidden = false; };
  show("Add this code to Apple Passwords",
    h("dl", {}, h("dt", {}, "Page"), h("dd", {}, job.hostname), h("dt", {}, "For"), h("dd", {}, s.issuer || "Not given"),
      ...(s.account ? [h("dt", {}, "Account"), h("dd", {}, s.account)] : [])),
    h("p", {}, "Chrome asks to open Passwords. Pick the login the code belongs to, then type the first code on the site to finish."),
    h("div", { class: "acts" },
      h("a", { class: "btn primary", href: s.link, onclick: () => say("Nothing opened? Copy the setup key, then in Passwords choose the login, Edit, Set Up Code.") }, "Open Passwords"),
      h("button", { class: "btn", onclick: async () => {
        await navigator.clipboard.writeText(s.secret);
        const { clearAfter } = await rpc("clipboardCopied", { text: s.secret }).catch(() => ({}));
        say(`Setup key copied.${clearAfter ? ` It's cleared from the clipboard after ${clearAfter} seconds.` : ""}`);
      } }, "Copy setup key")),
    h("div", { style: "height:12px" }), note);
} catch (e) {
  show("No verification code found", h("p", { class: "bad" }, e.message), h("div", { class: "acts" }, done()));
}
