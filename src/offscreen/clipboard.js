// Offscreen page that copies (when the popup has lost focus) and clears the clipboard after a
// copied password or code expires.
// It clears only if the clipboard still holds what Passbridge copied, so anything you
// copied since is left alone.

async function sha256(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

function readClipboard() {
  const t = document.getElementById("t");
  t.value = "";
  t.focus();
  document.execCommand("paste");
  return t.value;
}

function clearClipboard() {
  const onCopy = (e) => { e.clipboardData.setData("text/plain", ""); e.preventDefault(); };
  document.addEventListener("copy", onCopy, { once: true });
  document.execCommand("copy");
}

function writeClipboard(text) {
  const t = document.getElementById("t");
  t.value = text;
  t.select();
  const ok = document.execCommand("copy");
  t.value = "";
  return ok;
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === "offscreen:copy") { reply({ copied: writeClipboard(String(msg.text)) }); return false; }
  if (msg?.type !== "offscreen:clearClipboard") return false;
  (async () => {
    const current = readClipboard();
    if (current && (await sha256(current)) === msg.hash) { clearClipboard(); reply({ cleared: true }); }
    else reply({ cleared: false });
  })();
  return true;
});
