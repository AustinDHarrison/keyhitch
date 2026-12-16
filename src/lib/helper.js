// One long-lived native messaging port to Apple's helper.
//
// Why this matters for the 6-digit code: the helper keeps the paired session in its own
// process. If the port closes, the helper exits and the next request needs a new PIN.
// Since Chrome 105 an open connectNative() port keeps an MV3 service worker alive, so we
// open exactly one port, never close it on idle/suspend, and share it with every tab,
// window and popup.

import { Command, NATIVE_HOSTS } from "./protocol.js";

export class HelperPort extends EventTarget {
  port = null;
  host = null;
  #queue = Promise.resolve();
  #waiters = new Set();

  get connected() { return this.port !== null; }

  /** Opens the port (trying each host name) and returns helper capabilities. */
  async connect() {
    if (this.port) return;
    let lastError;
    for (const host of NATIVE_HOSTS) {
      try {
        this.#open(host);
        const res = await this.request(Command.GET_CAPABILITIES, {}, 4000);
        this.capabilities = res?.capabilities ?? {};
        return;
      } catch (e) {
        lastError = e;
        this.#drop();
      }
    }
    throw new Error(
      `Can't reach Apple's password helper (${lastError?.message ?? "unknown error"}). ` +
      "The setup guide shows how to connect it.");
  }

  #open(host) {
    const port = chrome.runtime.connectNative(host);
    this.port = port;
    this.host = host;
    port.onMessage.addListener((msg) => {
      if (port !== this.port) return;
      for (const w of this.#waiters) if (w.match(msg)) return;
      // Unsolicited message (e.g. RELOGIN_NEEDED, state changes) or a reply we didn't expect.
      console.info("[passbridge] helper message not matched to a request: cmd", msg?.cmd);
      this.dispatchEvent(new CustomEvent("push", { detail: msg }));
    });
    port.onDisconnect.addListener(() => {
      if (port !== this.port) return;
      const reason = chrome.runtime.lastError?.message ?? "Helper disconnected";
      this.#drop(new Error(reason));
      this.dispatchEvent(new CustomEvent("disconnect", { detail: reason }));
    });
  }

  #drop(err = new Error("Helper disconnected")) {
    try { this.port?.disconnect(); } catch {}
    this.port = null;
    this.host = null;
    for (const w of this.#waiters) w.fail(err);
    this.#waiters.clear();
  }

  /**
   * Sends one command and resolves with the first reply carrying the same cmd.
   * Requests are serialized: the helper answers one at a time and replies only carry cmd.
   */
  request(cmd, body = {}, timeoutMs = 8000, replyCmds = [cmd]) {
    const run = () => new Promise((resolve, reject) => {
      if (!this.port) return reject(new Error("Helper not connected"));
      let timer;
      const w = {
        match: (msg) => {
          if (!replyCmds.includes(msg?.cmd)) return false;
          done(); resolve(msg); return true;
        },
        fail: (e) => { done(); reject(e); },
      };
      const done = () => { clearTimeout(timer); this.#waiters.delete(w); };
      this.#waiters.add(w);
      if (timeoutMs) timer = setTimeout(() => { done(); reject(new Error("Helper timed out")); }, timeoutMs);
      this.port.postMessage({ cmd, ...body });
    });
    const p = this.#queue.then(run, run);
    this.#queue = p.catch(() => {});
    return p;
  }

  close() { this.#drop(); }
}
