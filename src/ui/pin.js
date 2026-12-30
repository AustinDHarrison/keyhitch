// Six-box code entry. Paste-friendly, auto-advances, auto-submits on the 6th digit.
import { h, rpc } from "./rpc.js";
import { icon } from "./icons.js";

export function pinView({ onUnlocked, compact = false }) {
  const boxes = Array.from({ length: 6 }, (_, i) =>
    h("input", { class: "pin-box", inputmode: "numeric", maxlength: "1", autocomplete: "one-time-code", "aria-label": `Digit ${i + 1}` }));
  const SHOWN = "Your Mac is showing a 6-digit code, usually at the top right of the screen. Not there? Check Notification Center, or send a new code.";
  const msg = h("p", { class: "pin-msg" }, "Asking your Mac for a code…");
  const retry = h("button", { class: "link", type: "button", onclick: () => request(true) }, "Send a new code");
  const root = h("div", { class: `pin ${compact ? "compact" : ""}` },
    h("div", { class: "pin-icon" }, icon("lock", 22)),
    h("h2", {}, "Enter the code from your Mac"),
    msg,
    h("div", { class: "pin-row" }, boxes.slice(0, 3), h("span", { class: "gap" }), boxes.slice(3)),
    retry);

  let busy = false;
  const value = () => boxes.map((b) => b.value).join("");
  const clear = () => { boxes.forEach((b) => (b.value = "")); boxes[0].focus(); };

  async function request(force = false) {
    msg.textContent = "Asking your Mac for a code…";
    root.classList.remove("error");
    try {
      const { autoCode } = await rpc("requestPin", { force });
      msg.textContent = autoCode
        ? "Filling in the code from your Mac… (you can also type it)"
        : SHOWN;
    } catch (e) {
      msg.textContent = e.message;
      root.classList.add("error");
    }
    clear();
  }

  async function submit() {
    if (busy || value().length !== 6) return;
    busy = true;
    root.classList.add("busy");
    try {
      await rpc("submitPin", { pin: value() });
      if (!unlocked) { unlocked = true; chrome.runtime.onMessage.removeListener(onMsg); onUnlocked(); }
    } catch (e) {
      msg.textContent = e.message;
      root.classList.add("error", "shake");
      setTimeout(() => root.classList.remove("shake"), 400);
      clear();
    } finally {
      busy = false;
      root.classList.remove("busy");
    }
  }

  boxes.forEach((box, i) => {
    box.addEventListener("input", () => {
      const digits = box.value.replace(/\D/g, "");
      if (digits.length > 1) { // paste or autofill into one box
        digits.slice(0, 6 - i).split("").forEach((d, j) => (boxes[i + j].value = d));
      } else box.value = digits;
      const next = boxes.find((b) => !b.value);
      (next ?? boxes[5]).focus();
      submit();
    });
    box.addEventListener("keydown", (e) => {
      if (e.key === "Backspace" && !box.value && i > 0) { boxes[i - 1].value = ""; boxes[i - 1].focus(); e.preventDefault(); }
      if (e.key === "ArrowLeft" && i > 0) boxes[i - 1].focus();
      if (e.key === "ArrowRight" && i < 5) boxes[i + 1].focus();
    });
    box.addEventListener("paste", (e) => {
      const digits = (e.clipboardData?.getData("text") ?? "").replace(/\D/g, "").slice(0, 6);
      if (!digits) return;
      e.preventDefault();
      digits.split("").forEach((d, j) => (boxes[j].value = d));
      submit();
    });
  });

  // Unlocked in the background (Code Helper), or a Code Helper problem to show.
  let unlocked = false;
  const onMsg = (m) => {
    if (m.type === "state" && m.state === "ready" && !unlocked && root.isConnected) {
      unlocked = true; chrome.runtime.onMessage.removeListener(onMsg); onUnlocked();
    } else if (m.type === "autoCode" && root.isConnected) msg.textContent = m.error;
  };
  chrome.runtime.onMessage.addListener(onMsg);

  return { root, start: (alreadyRequested) => { if (!alreadyRequested) return request(); msg.textContent = SHOWN; clear(); } };
}
