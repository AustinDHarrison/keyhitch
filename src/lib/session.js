// Session manager: owns the helper port + SRP session and exposes a small API.

import { bigToBytes, bytesToBig, fromUtf8, fromBase64, toBase64, utf8 } from "./bytes.js";
import { HelperPort } from "./helper.js";
import { SRPSession } from "./srp.js";
import {
  Action, BROWSER_NAME, Command, MSG, PROTOCOL_VERSION, QueryStatus,
  SecretSessionVersion, SessionInvalidError, statusError,
} from "./protocol.js";

const STORE_KEY = "srpSession";

/** @typedef {"offline"|"locked"|"awaiting-pin"|"ready"|"error"} State */

export class SessionManager extends EventTarget {
  helper = new HelperPort();
  /** @type {SRPSession|null} */ srp = null;
  /** @type {State} */ state = "offline";
  error = null;
  #connecting = null;

  constructor() {
    super();
    this.helper.addEventListener("disconnect", () => this.#set("offline"));
    this.helper.addEventListener("push", (e) => this.#onPush(e.detail));
  }

  #set(state, error = null) {
    this.state = state;
    this.error = error;
    this.dispatchEvent(new CustomEvent("state", { detail: { state, error } }));
  }

  status() {
    return { state: this.state, error: this.error, host: this.helper.host };
  }

  /** Connect if needed, and silently resume a cached session if the helper still accepts it. */
  ensure() {
    if (this.helper.connected && this.state !== "offline") return Promise.resolve(this.status());
    this.#connecting ??= (async () => {
      try {
        await this.helper.connect();
        const caps = this.helper.capabilities;
        if (caps.secretSessionVersion !== undefined &&
            caps.secretSessionVersion !== SecretSessionVersion.SRP_WITH_RFC_VERIFICATION) {
          throw new Error("This helper version uses an unsupported pairing protocol.");
        }
        if (await this.#tryResume()) this.#set("ready");
        else {
          this.srp = new SRPSession({ base64: !!caps.shouldUseBase64 });
          this.#set("locked");
        }
      } catch (e) {
        this.#set("error", e.message);
      } finally {
        this.#connecting = null;
      }
      return this.status();
    })();
    return this.#connecting;
  }

  // Best-effort resume. chrome.storage.session keeps the key in memory only (never on
  // disk, gone at browser quit) and content scripts can't read it. If the helper still
  // accepts the key, no PIN is needed. In practice a new port usually means a new helper
  // process, which rejects the old key, so the real win is keeping the port open (see
  // helper.js). We never try to skip, store or guess the PIN itself.
  async #tryResume() {
    const { [STORE_KEY]: saved } = await chrome.storage.session.get(STORE_KEY);
    if (!saved?.K) return false;
    const srp = SRPSession.fromJSON(saved);
    if (srp.base64 !== !!this.helper.capabilities.shouldUseBase64) return false;
    this.srp = srp;
    try {
      await this.#query(Command.GET_LOGIN_NAMES_FOR_URL, "CmdGetLoginNames4URL",
        { ACT: Action.GHOST_SEARCH, URL: "example.invalid" }, { url: "example.invalid" });
      return true;
    } catch {
      await this.#forget();
      return false;
    }
  }

  async #forget() {
    this.srp = this.helper.capabilities ? new SRPSession({ base64: !!this.helper.capabilities.shouldUseBase64 }) : null;
    await chrome.storage.session.remove(STORE_KEY);
  }

  #onPush(msg) {
    if (msg?.cmd === Command.RELOGIN_NEEDED || msg?.cmd === Command.PASSWORDS_DISABLED) {
      this.#forget().then(() => this.#set("locked",
        msg.cmd === Command.PASSWORDS_DISABLED ? "iCloud Passwords is turned off on this Mac." : null));
    }
  }

  /** Step 1: ask the helper to show a PIN (macOS notification / iCloud for Windows dialog). */
  // One pairing request at a time. Popup and inline frames can both ask; they share it. A code
  // shown in the last 30 s is reused instead of asking the helper again (a second request
  // while Apple's dialog is still open can leave the helper silent).
  #pinRequest = null;
  #pinShownAt = 0;
  requestPin({ force = false } = {}) {
    if (!force && this.state === "awaiting-pin" && Date.now() - this.#pinShownAt < 30000) return Promise.resolve();
    this.#pinRequest ??= this.#requestPin().finally(() => { this.#pinRequest = null; });
    return this.#pinRequest;
  }

  async #requestPin() {
    await this.ensure();
    if (!this.helper.connected) throw new Error(this.error ?? "Helper not available");
    this.srp = new SRPSession({ base64: !!this.helper.capabilities.shouldUseBase64 });
    const srp = this.srp;
    let reply;
    try {
      reply = await this.helper.request(Command.HANDSHAKE, {
      msg: {
        QID: "m0",
        PAKE: toBase64(utf8(JSON.stringify({
          TID: srp.username,
          MSG: MSG.CLIENT_KEY_EXCHANGE,
          A: srp.serialize(bigToBytes(srp.A)),
          VER: PROTOCOL_VERSION,
          PROTO: [SecretSessionVersion.SRP_WITH_RFC_VERIFICATION],
        }))),
        HSTBRSR: BROWSER_NAME,
      },
    }, 10000);
    } catch (e) {
      // A helper that doesn't answer is usually wedged on an earlier dialog. Drop it; the next
      // attempt starts a fresh helper process.
      console.warn("[keyhitch] pairing request failed:", e.message);
      this.helper.close();
      this.#set("offline");
      throw new Error("Your Mac didn't show a code. Close any open AutoFill dialog and try again.");
    }
    const pake = parsePake(reply.payload);
    if (pake.TID !== srp.username) throw new Error("Pairing reply was for another session");
    if (pake.ErrCode !== undefined) throw new Error(`Pairing refused (code ${pake.ErrCode})`);
    if (String(pake.MSG) !== String(MSG.SERVER_KEY_EXCHANGE)) throw new Error("Unexpected pairing reply");
    if (pake.PROTO !== SecretSessionVersion.SRP_WITH_RFC_VERIFICATION) throw new Error("Unsupported pairing protocol");
    srp.setServerHello(bytesToBig(srp.deserialize(pake.B)), bytesToBig(srp.deserialize(pake.s)));
    this.#pinShownAt = Date.now();
    this.#set("awaiting-pin");
  }

  /** Step 2: prove knowledge of the PIN; on success the session key is cached in memory. */
  // One at a time: the code can be typed and filled in by the Mac helper at the same moment, and
  // a second try after the first one worked would throw the new session away.
  #submitting = null;
  async submitPin(pin) {
    if (!/^\d{6}$/.test(pin)) throw new Error("Enter the 6-digit code");
    while (this.#submitting) await this.#submitting.catch(() => {});
    if (this.state === "ready") return;
    this.#submitting = this.#submitPin(pin).finally(() => { this.#submitting = null; });
    return this.#submitting;
  }

  async #submitPin(pin) {
    const srp = this.srp;
    if (!srp?.B) throw new Error("Request a code first");
    try {
      await srp.deriveKey(pin);
      const M = await srp.computeM();
      const { payload } = await this.helper.request(Command.HANDSHAKE, {
        msg: {
          QID: "m2",
          PAKE: toBase64(utf8(JSON.stringify({
            TID: srp.username, MSG: MSG.CLIENT_VERIFICATION, M: srp.serialize(M, false),
          }))),
        },
      });
      const pake = parsePake(payload);
      if (pake.TID !== srp.username) throw new Error("Verification reply was for another session");
      if (String(pake.MSG) !== String(MSG.SERVER_VERIFICATION)) throw new Error("Unexpected verification reply");
      if (pake.ErrCode === 1) throw new Error("That code didn't match. Try again.");
      if (pake.ErrCode !== 0) throw new Error(`Verification failed (code ${pake.ErrCode})`);
      if (!(await srp.verifyHAMK(M, srp.deserialize(pake.HAMK)))) throw new Error("Helper proof mismatch");
      if (this.srp !== srp) throw new Error("A newer code was requested. Enter that one.");
    } catch (e) {
      srp.K = undefined;
      throw e;
    }
    await chrome.storage.session.set({ [STORE_KEY]: srp.toJSON() });
    this.#set("ready");
  }

  async lock() {
    await this.#forget();
    if (this.helper.connected) this.#set("locked");
  }

  async #query(cmd, qid, body, extra) {
    const srp = this.srp;
    if (!srp?.hasKey) throw new SessionInvalidError("Locked");
    const sdata = srp.serialize(await srp.encrypt(body));
    const msg = {
      tabId: extra.tabId ?? -1,
      frameId: extra.frameId ?? 0,
      url: extra.url,
      payload: { QID: qid, SMSG: JSON.stringify({ TID: srp.username, SDATA: sdata }) },
    };
    if (extra.url === undefined) delete msg.url;
    const reply = await this.helper.request(cmd, msg, extra.timeout ?? 8000, extra.replyCmds ?? [cmd]);
    let payload = reply.payload;
    if (!payload) return { STATUS: reply.STATUS ?? QueryStatus.NO_RESULTS };
    if (typeof payload === "string") payload = JSON.parse(payload);
    const smsg = typeof payload.SMSG === "string" ? JSON.parse(payload.SMSG) : payload.SMSG;
    if (!smsg) return { STATUS: payload.STATUS ?? reply.STATUS ?? QueryStatus.GENERIC_ERROR };
    if (smsg.TID !== srp.username) throw new SessionInvalidError("Reply was for another session");
    let res;
    try { res = await srp.decrypt(srp.deserialize(smsg.SDATA)); }
    catch { throw new SessionInvalidError("Couldn't decrypt reply"); }
    return res;
  }

  async #guarded(fn) {
    if (this.state !== "ready") throw new SessionInvalidError("Locked");
    try { return await fn(); }
    catch (e) {
      if (e instanceof SessionInvalidError) { await this.#forget(); this.#set("locked"); }
      throw e;
    }
  }

  /** Usernames saved for a hostname. Passwords are not included. */
  loginNames(hostname, ctx = {}) {
    return this.#guarded(async () => {
      const res = await this.#query(Command.GET_LOGIN_NAMES_FOR_URL, "CmdGetLoginNames4URL",
        { ACT: Action.GHOST_SEARCH, URL: hostname }, { ...ctx, url: hostname });
      if (res.STATUS === QueryStatus.NO_RESULTS) return [];
      if (res.STATUS !== QueryStatus.SUCCESS) throw statusError(res.STATUS);
      return (res.Entries ?? []).map(({ USR, sites }) => ({ username: USR, sites: sites ?? [] }));
    });
  }

  /** Password for one username. Only call right before filling/copying. */
  password(hostname, login, ctx = {}) {
    return this.#guarded(async () => {
      const res = await this.#query(Command.GET_PASSWORD_FOR_LOGIN_NAME, "CmdGetPassword4LoginName",
        { ACT: Action.SEARCH, URL: hostname, USR: login.username },
        // May wait on Touch ID / system prompt, so no short timeout.
        { ...ctx, url: login.sites?.[0] ?? hostname, timeout: 120000 });
      if (res.STATUS !== QueryStatus.SUCCESS) throw statusError(res.STATUS);
      const e = res.Entries?.[0];
      if (!e) throw new Error("No password returned");
      // After a request timed out (say, Touch ID left waiting), its reply can turn up as the answer
      // to this one. Never hand over another login's password.
      if (this.helper.overdue.has(Command.GET_PASSWORD_FOR_LOGIN_NAME) && !sameEntry(e, login)) {
        throw new Error("That was the answer to an earlier request. Try again.");
      }
      return { username: e.USR, password: e.PWD };
    });
  }

  /**
   * Save a new login, or update the password of an existing one, in iCloud Keychain.
   * Message shape per public work (bendews/apw, Apple's own extension): cmd 6 with the old
   * values in URL/USR/PWD and the new ones in NURL/NUSR/NPWD. The helper answers as cmd 4.
   * macOS may ask you to confirm with Touch ID or your password.
   */
  savePassword(hostname, { username, password }, previous = null, ctx = {}) {
    return this.#guarded(async () => {
      const body = previous
        ? { ACT: Action.UPDATE, URL: hostname, USR: previous.username, PWD: previous.password,
            NURL: hostname, NUSR: username, NPWD: password }
        : { ACT: Action.MAYBE_ADD, URL: "", USR: "", PWD: "", NURL: hostname, NUSR: username, NPWD: password };
      const res = await this.#query(Command.SET_PASSWORD_FOR_LOGIN_NAME_AND_URL, "CmdSetPassword4LoginName_URL",
        body, { ...ctx, url: hostname, timeout: 120000,
          replyCmds: [Command.SET_PASSWORD_FOR_LOGIN_NAME_AND_URL, Command.GET_LOGIN_NAMES_FOR_URL] });
      if (res.STATUS !== undefined && res.STATUS !== QueryStatus.SUCCESS) throw statusError(res.STATUS);
      return { saved: true, updated: !!previous };
    });
  }

  /**
   * Verification-code (TOTP) accounts saved for a site. Codes are not included.
   * Protocol per public work (bendews/apw): cmd 16, TYPE "oneTimeCodes", frameURLs.
   */
  // Matches Apple's extension: cmd 16, QID "CmdGetOneTimeCodes", no url field, the page's
  // frame URLs, and the real tab id. The reply's entries carry the current code.
  oneTimeCodeAccounts(hostname, ctx = {}) {
    return this.#guarded(async () => {
      const res = await this.#query(Command.GET_ONE_TIME_CODES, "CmdGetOneTimeCodes",
        { ACT: Action.GHOST_SEARCH, TYPE: "oneTimeCodes", frameURLs: ctx.frameURLs ?? [`https://${hostname}/`] },
        { ...ctx, timeout: ctx.timeout ?? 6000 });
      return entriesOf(res).map(toOtp);
    });
  }

  /**
   * Every current code for a site, for the popup's "reveal" (one approval, ideally). Asks for
   * the first account with cmd 17; if that reply already carries other accounts' codes they're
   * used as-is, otherwise the rest are asked for one by one (macOS may or may not ask for Touch
   * ID again; the timings are logged so we can tell). Returns { codes, prompts }.
   */
  oneTimeCodesAll(hostname, ctx = {}) {
    return this.#guarded(async () => {
      const key = (e) => `${(e.username ?? "").toLowerCase()}|${e.domain ?? ""}`;
      const frameURLs = ctx.frameURLs ?? [`https://${hostname}/`];
      const listed = entriesOf(await this.#query(Command.GET_ONE_TIME_CODES, "CmdGetOneTimeCodes",
        { ACT: Action.GHOST_SEARCH, TYPE: "oneTimeCodes", frameURLs }, { ...ctx, timeout: 8000 })).map(toOtp);
      const got = new Map(listed.filter((e) => e.code).map((e) => [key(e), e]));
      const timings = [];
      for (const entry of listed) {
        if (got.has(key(entry))) continue;
        const t0 = Date.now();
        const res = await this.#query(Command.DID_FILL_ONE_TIME_CODE, "CmdDidFillOneTimeCode",
          { ACT: Action.SEARCH, TYPE: "oneTimeCodes", frameURLs, username: entry.username },
          { ...ctx, timeout: 120000, replyCmds: [Command.DID_FILL_ONE_TIME_CODE, Command.GET_ONE_TIME_CODES] });
        const inReply = entriesOf(res).map(toOtp).filter((e) => e.code && listed.some((l) => key(l) === key(e)));
        inReply.forEach((e) => got.set(key(e), e));
        timings.push({ ms: Date.now() - t0, codesInReply: inReply.length });
      }
      console.info("[keyhitch] reveal codes", JSON.stringify({ accounts: listed.length, requests: timings }));
      return { codes: listed.map((l) => got.get(key(l))).filter(Boolean), at: Date.now() };
    });
  }

  /**
   * Current verification code for one account. Lists (cmd 16) never include the digits while
   * the reply says RequiresUserAuthenticationToFill; like Apple's extension, ask with cmd 17
   * ("did fill", ACT 2) and the account's username. macOS asks for Touch ID, then the reply
   * carries the code.
   */
  oneTimeCode(hostname, username, ctx = {}) {
    return this.#guarded(async () => {
      const same = (a, b) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
      const frameURLs = ctx.frameURLs ?? [`https://${hostname}/`];
      // A code that arrived some other way (e.g. by message) is already in the list.
      const listed = entriesOf(await this.#query(Command.GET_ONE_TIME_CODES, "CmdGetOneTimeCodes",
        { ACT: Action.GHOST_SEARCH, TYPE: "oneTimeCodes", frameURLs }, { ...ctx, timeout: 8000 })).map(toOtp);
      const entry = username ? listed.find((e) => same(e.username, username)) : listed[0];
      if (!entry) throw new Error(username ? `No verification code saved for ${username}` : "No verification code saved for this site");
      if (entry.code) return entry;
      const res = await this.#query(Command.DID_FILL_ONE_TIME_CODE, "CmdDidFillOneTimeCode",
        { ACT: Action.SEARCH, TYPE: "oneTimeCodes", frameURLs, username: entry.username },
        { ...ctx, timeout: 120000, replyCmds: [Command.DID_FILL_ONE_TIME_CODE, Command.GET_ONE_TIME_CODES] });
      // Only the entry for the account asked for, so a late reply for another account is refused.
      const hit = entriesOf(res).map(toOtp).find((e) => e.code && same(e.username, entry.username) &&
        (!entry.domain || !e.domain || e.domain === entry.domain));
      if (!hit) {
        console.info("[keyhitch] code fill reply had no code", JSON.stringify({ wanted: entry.username, status: res.STATUS }));
        throw new Error("Couldn't get the code. If macOS asked for Touch ID, try again and approve it.");
      }
      return hit;
    });
  }


}

function sameEntry(e, login) {
  if ((e.USR ?? "").toLowerCase() !== (login.username ?? "").toLowerCase()) return false;
  return !e.sites?.length || !login.sites?.length || e.sites.some((s) => login.sites.includes(s));
}

// Replies carry either an Entries array or Entry_0, Entry_1, ... keys.
function entriesOf(res) {
  if (res.STATUS === QueryStatus.NO_RESULTS) return [];
  if (res.STATUS !== undefined && res.STATUS !== QueryStatus.SUCCESS) throw statusError(res.STATUS);
  if (Array.isArray(res.Entries)) return res.Entries;
  return Object.keys(res).filter((k) => k.startsWith("Entry_"))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map((k) => res[k]);
}

const toOtp = (e) => ({
  username: e.username ?? e.USR ?? "",
  domain: e.domain ?? e.sites?.[0] ?? "",
  source: e.source,
  code: e.code ?? e.CODE,
});


function parsePake(payload) {
  try { return JSON.parse(fromUtf8(fromBase64(payload.PAKE))); }
  catch { throw new Error("Malformed reply from helper"); }
}
