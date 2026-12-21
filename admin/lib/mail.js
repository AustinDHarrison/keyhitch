// The Keyhitch mailboxes, read over IMAP and answered over SMTP (iCloud Mail by default).
//
// One iCloud account can hold personal mail as well as the Keyhitch addresses, so by default the admin
// only ever lists or opens messages sent to (or, in Sent, from) an address on MAIL_ADDRESSES.
// MAIL_SCOPE=all turns that filter off.
import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import MailComposer from "nodemailer/lib/mail-composer/index.js";

const BOXES = { inbox: null, sent: "\\Sent", archive: "\\Archive", junk: "\\Junk", trash: "\\Trash" };
const FALLBACK = { inbox: "INBOX", sent: "Sent Messages", archive: "Archive", junk: "Junk", trash: "Deleted Messages" };
export const BOX_NAMES = Object.keys(BOXES);

export function mailConfig(env = process.env) {
  // Entries like "@keyhitch.com" cover every address at that domain; full addresses are also the ones you can send from.
  const entries = String(env.MAIL_ADDRESSES || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const addresses = entries.filter((e) => !e.startsWith("@"));
  const domains = entries.filter((e) => /^@[a-z0-9.-]+\.[a-z]{2,}$/.test(e));
  const imap = { host: env.IMAP_HOST || "imap.mail.me.com", port: Number(env.IMAP_PORT || 993), user: env.IMAP_USER || env.SMTP_USER || "", pass: env.IMAP_PASS || env.SMTP_PASS || "" };
  const smtp = { host: env.SMTP_HOST || "smtp.mail.me.com", port: Number(env.SMTP_PORT || 587), user: env.SMTP_USER || imap.user, pass: env.SMTP_PASS || imap.pass };
  return { addresses, domains, imap, smtp, scopeAll: env.MAIL_SCOPE === "all", signature: (env.MAIL_SIGNATURE || "").replace(/\\n/g, "\n"),
    fromName: env.MAIL_FROM_NAME || "Austin at Keyhitch", enabled: !!((addresses.length || domains.length) && imap.user && imap.pass && smtp.user && smtp.pass) };
}

const addrList = (a) => (a?.value || []).map((x) => ({ name: x.name || "", address: String(x.address || "").toLowerCase() }));
const envList = (a) => (a || []).map((x) => ({ name: x.name || "", address: String(x.address || "").toLowerCase() }));
const clean = (s, n = 998) => String(s ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, n);
export const EMAIL_RE = /^[^\s@<>"(),;:]{1,64}@[^\s@<>"(),;:]{1,190}\.[^\s@<>"(),;:]{2,}$/;

export function replySubject(s) { s = clean(s, 400); return /^re:/i.test(s) ? s : `Re: ${s}`; }
export function quote(text, from, date) {
  const who = from?.name ? `${from.name} <${from.address}>` : from?.address || "they";
  const when = date ? new Date(date).toUTCString().replace(" GMT", " UTC") : "";
  return `\n\nOn ${when}, ${who} wrote:\n` + String(text || "").trim().split("\n").slice(0, 400).map((l) => `> ${l}`).join("\n");
}

export class Mail {
  constructor(cfg) {
    this.cfg = cfg;
    this.client = null; this.connecting = null; this.paths = null;
    this.transport = cfg.enabled ? nodemailer.createTransport({ host: cfg.smtp.host, port: cfg.smtp.port, secure: cfg.smtp.port === 465,
      auth: { user: cfg.smtp.user, pass: cfg.smtp.pass } }) : null;
  }

  async imap() {
    if (this.client?.usable) return this.client;
    if (this.connecting) return this.connecting;
    this.connecting = (async () => {
      const c = new ImapFlow({ host: this.cfg.imap.host, port: this.cfg.imap.port, secure: true, logger: false,
        auth: { user: this.cfg.imap.user, pass: this.cfg.imap.pass }, socketTimeout: 5 * 60e3 });
      c.on("error", (e) => console.error("imap:", e?.code || e?.message));
      await c.connect();
      this.client = c;
      if (!this.paths) {
        const list = await c.list();
        this.paths = {};
        for (const [name, use] of Object.entries(BOXES)) {
          const hit = use ? list.find((b) => b.specialUse === use) : list.find((b) => b.path.toUpperCase() === "INBOX");
          this.paths[name] = hit?.path || FALLBACK[name];
        }
      }
      return c;
    })();
    try { return await this.connecting; } finally { this.connecting = null; }
  }

  async withBox(box, fn) {
    if (!BOX_NAMES.includes(box)) throw Object.assign(new Error("unknown mailbox"), { status: 400 });
    const c = await this.imap();
    const lock = await c.getMailboxLock(this.paths[box]);
    try { return await fn(c, this.paths[box]); } finally { lock.release(); }
  }

  isOurs(address) {
    address = String(address || "").toLowerCase();
    return this.cfg.addresses.includes(address) || this.cfg.domains.some((d) => address.endsWith(d));
  }

  // Is this message one of ours? Sent mail is ours if it came from one of the addresses; anything else if it was sent to one.
  ours(box, { from, to, cc }) {
    if (this.cfg.scopeAll) return true;
    const list = box === "sent" ? from : [...to, ...cc];
    return list.some((a) => this.isOurs(a.address));
  }

  searchQuery(box, only) {
    if (this.cfg.scopeAll && !only) return { all: true };
    // a domain entry needs no address of its own: IMAP searches match part of the address
    const addrs = only ? [only] : [...this.cfg.domains, ...this.cfg.addresses.filter((a) => !this.cfg.domains.some((d) => a.endsWith(d)))];
    const terms = box === "sent" ? addrs.map((a) => ({ from: a })) : addrs.flatMap((a) => [{ to: a }, { cc: a }]);
    return terms.length === 1 ? terms[0] : { or: terms };
  }

  async list(box = "inbox", { page = 0, per = 40, only = "", query = "" } = {}) {
    if (only && !this.cfg.addresses.includes(only) && !this.cfg.domains.includes(only)) throw Object.assign(new Error("unknown address"), { status: 400 });
    return this.withBox(box, async (c) => {
      let q = this.searchQuery(box, only);
      if (query) q = { ...q, text: clean(query, 100) }; // top-level keys are ANDed with the address filter
      const uids = ((await c.search(q, { uid: true })) || []).sort((a, b) => b - a);
      const slice = uids.slice(page * per, page * per + per);
      const items = [];
      if (slice.length) {
        for await (const m of c.fetch(slice.join(","), { uid: true, envelope: true, flags: true, internalDate: true, size: true, bodyStructure: true }, { uid: true })) {
          const e = m.envelope || {};
          const msg = { from: envList(e.from), to: envList(e.to), cc: envList(e.cc) };
          if (!this.ours(box, msg)) continue;
          items.push({ uid: m.uid, ...msg, subject: clean(e.subject, 300), date: (e.date || m.internalDate)?.toISOString?.() || null,
            seen: m.flags?.has("\\Seen") || false, flagged: m.flags?.has("\\Flagged") || false, answered: m.flags?.has("\\Answered") || false,
            size: m.size || 0, attachments: hasAttachment(m.bodyStructure) });
        }
      }
      items.sort((a, b) => b.uid - a.uid);
      return { box, total: uids.length, page, per, items };
    });
  }

  async unreadCounts() {
    const out = {};
    for (const a of [...this.cfg.addresses, ...this.cfg.domains]) {
      out[a] = await this.withBox("inbox", async (c) => ((await c.search({ or: [{ to: a }, { cc: a }], seen: false }, { uid: true })) || []).length);
    }
    return out;
  }

  async raw(box, uid) {
    return this.withBox(box, async (c) => {
      const m = await c.fetchOne(String(uid), { source: true, flags: true }, { uid: true });
      if (!m?.source) throw Object.assign(new Error("message not found"), { status: 404 });
      return { source: m.source, flags: m.flags };
    });
  }

  async read(box, uid) {
    const { source, flags } = await this.raw(box, uid);
    const p = await simpleParser(source, { skipTextToHtml: true });
    const msg = { from: addrList(p.from), to: addrList(p.to), cc: addrList(p.cc), replyTo: addrList(p.replyTo) };
    if (!this.ours(box, msg)) throw Object.assign(new Error("message not found"), { status: 404 }); // don't reveal non-Keyhitch mail
    if (!flags?.has("\\Seen")) await this.setFlags(box, uid, "read").catch(() => {});
    return { uid: Number(uid), box, ...msg, subject: clean(p.subject, 500), date: p.date?.toISOString() || null, messageId: p.messageId || "",
      text: String(p.text || "").slice(0, 200_000), html: typeof p.html === "string" ? p.html.slice(0, 1_000_000) : "",
      attachments: (p.attachments || []).map((a, i) => ({ i, name: clean(a.filename || `attachment-${i + 1}`, 200), type: clean(a.contentType, 100), size: a.size || 0 })),
      flagged: flags?.has("\\Flagged") || false, answered: flags?.has("\\Answered") || false, _parsed: p };
  }

  async attachment(box, uid, i) {
    const m = await this.read(box, uid);
    const a = m._parsed.attachments?.[Number(i)];
    if (!a) throw Object.assign(new Error("attachment not found"), { status: 404 });
    return { name: clean(a.filename || `attachment-${Number(i) + 1}`, 200).replace(/["\\]/g, ""), content: a.content };
  }

  async setFlags(box, uid, action) {
    const moves = { archive: "archive", junk: "junk", trash: "trash", inbox: "inbox" };
    return this.withBox(box, async (c) => {
      const u = String(uid);
      switch (action) {
        case "read": return c.messageFlagsAdd(u, ["\\Seen"], { uid: true });
        case "unread": return c.messageFlagsRemove(u, ["\\Seen"], { uid: true });
        case "flag": return c.messageFlagsAdd(u, ["\\Flagged"], { uid: true });
        case "unflag": return c.messageFlagsRemove(u, ["\\Flagged"], { uid: true });
        default:
          if (!moves[action] || moves[action] === box) throw Object.assign(new Error("unknown action"), { status: 400 });
          return c.messageMove(u, this.paths[moves[action]], { uid: true });
      }
    });
  }

  checkFrom(from) {
    from = String(from || "").toLowerCase();
    if (!EMAIL_RE.test(from) || !this.isOurs(from)) throw Object.assign(new Error("Send from one of your Keyhitch addresses."), { status: 400 });
    return from;
  }

  // Builds the message once, sends those exact bytes over SMTP, and files a copy in Sent.
  async send({ from, to, cc = [], subject, text, html, fromName, inReplyTo, references }) {
    if (!this.transport) throw Object.assign(new Error("Mail isn't set up."), { status: 503 });
    from = this.checkFrom(from);
    const rcpt = [...to, ...cc];
    if (!rcpt.length || rcpt.length > 20 || rcpt.some((a) => !EMAIL_RE.test(a.address))) throw Object.assign(new Error("Check the recipients."), { status: 400 });
    const body = String(text || "").replace(/\r\n/g, "\n");
    if (!body.trim()) throw Object.assign(new Error("Write a message first."), { status: 400 });
    if (body.length > 100_000) throw Object.assign(new Error("That message is too long."), { status: 400 });
    const mail = new MailComposer({ from: { name: fromName || this.cfg.fromName, address: from }, to, cc: cc.length ? cc : undefined,
      subject: clean(subject, 400) || "(no subject)", text: body, html: html || undefined, inReplyTo: inReplyTo || undefined, references: references || undefined });
    const raw = await mail.compile().build();
    await this.transport.sendMail({ envelope: { from, to: rcpt.map((a) => a.address) }, raw });
    await this.withBox("sent", (c, path) => c.append(path, raw, ["\\Seen"])).catch((e) => console.error("copy to Sent failed:", e?.message));
    return { ok: true };
  }

  async reply(box, uid, { from, text, all = false }) {
    const m = await this.read(box, uid);
    const to = (m.replyTo.length ? m.replyTo : m.from).filter((a) => !this.isOurs(a.address));
    const cc = all ? [...m.to, ...m.cc].filter((a) => !this.isOurs(a.address) && !to.some((t) => t.address === a.address)) : [];
    if (!to.length) throw Object.assign(new Error("There's nobody to reply to."), { status: 400 });
    // Default From: the address this message was sent to.
    from = from || [...m.to, ...m.cc].find((a) => this.isOurs(a.address))?.address || this.cfg.addresses[0];
    const refs = [...(Array.isArray(m._parsed.references) ? m._parsed.references : m._parsed.references ? [m._parsed.references] : []), m.messageId].filter(Boolean);
    const body = String(text || "").trimEnd() + (this.cfg.signature ? `\n\n${this.cfg.signature}` : "") + quote(m.text, m.from[0], m.date);
    await this.send({ from, to, cc, subject: replySubject(m.subject), text: body, inReplyTo: m.messageId, references: refs.slice(-20) });
    await this.withBox(box, (c) => c.messageFlagsAdd(String(uid), ["\\Answered", "\\Seen"], { uid: true })).catch(() => {});
    return { ok: true, to: to.map((a) => a.address), cc: cc.map((a) => a.address) };
  }

  async close() { try { await this.client?.logout(); } catch {} }
}

function hasAttachment(node) {
  if (!node) return false;
  if (node.disposition === "attachment") return true;
  return (node.childNodes || []).some(hasAttachment);
}
