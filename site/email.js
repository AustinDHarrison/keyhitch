// Emails sent by the contact form, styled like usepassbridge.com.
// Table layout and inline styles so they render in Gmail, Outlook and Apple Mail.
// The confirmation never repeats the visitor's message, so the form can't be used to send spam to someone else.

const C = { paper: "#F4F3EE", surface: "#FBFAF7", ink: "#12130F", ink2: "#585B51", line: "#DCDBD4", accent: "#D7F55B", accentInk: "#4A5A00" };
const DISPLAY = `'Archivo Expanded', 'Helvetica Neue', Helvetica, Arial, sans-serif`;
const BODY = `'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif`;
const MONO = `'IBM Plex Mono', ui-monospace, Menlo, Consolas, monospace`;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function layout(site, { preheader, eyebrow, title, body }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<title>${esc(title)}</title>
<style>
@font-face { font-family: 'Archivo Expanded'; src: url('${site}/fonts/archivo-expanded-700.woff2') format('woff2'); font-weight: 700; font-stretch: 125%; }
@font-face { font-family: 'IBM Plex Sans'; src: url('${site}/fonts/plex-sans.woff2') format('woff2'); font-weight: 100 700; }
@font-face { font-family: 'IBM Plex Mono'; src: url('${site}/fonts/plex-mono-500.woff2') format('woff2'); font-weight: 500; }
a { color: ${C.ink}; }
@media (max-width: 600px) { .pad { padding-left: 24px !important; padding-right: 24px !important; } .h1 { font-size: 30px !important; } }
</style></head>
<body style="margin:0;padding:0;background:${C.paper};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.paper};">
<tr><td align="center" style="padding:40px 12px;">
  <table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;">
    <tr><td class="pad" style="padding:0 40px 28px;">
      <a href="${site}/" style="text-decoration:none;"><img src="${site}/img/email-logo.png" width="121" height="20" alt="Passbridge" style="display:block;border:0;"></a>
    </td></tr>
    <tr><td style="background:${C.surface};border:1px solid ${C.line};border-radius:8px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        <tr><td style="height:4px;line-height:4px;font-size:0;background:${C.accent};border-radius:8px 8px 0 0;">&nbsp;</td></tr>
        <tr><td class="pad" style="padding:36px 40px 40px;">
          <p style="margin:0 0 14px;font:500 11px/1.4 ${MONO};letter-spacing:.08em;text-transform:uppercase;color:${C.accentInk};">${esc(eyebrow)}</p>
          <h1 class="h1" style="margin:0 0 20px;font:700 34px/1.04 ${DISPLAY};font-stretch:125%;letter-spacing:-0.03em;color:${C.ink};">${esc(title)}</h1>
          ${body}
        </td></tr>
      </table>
    </td></tr>
    <tr><td class="pad" style="padding:24px 40px 0;font:400 12px/1.6 ${BODY};color:${C.ink2};">
      <a href="${site}/" style="color:${C.ink2};">usepassbridge.com</a> &nbsp;·&nbsp; <a href="${site}/privacy" style="color:${C.ink2};">Privacy policy</a><br>
      Passbridge is not affiliated with Apple.
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

const p = (html) => `<p style="margin:0 0 16px;font:400 16px/1.6 ${BODY};color:${C.ink2};">${html}</p>`;

function row(label, value) {
  return `<tr><td style="padding:12px 0;border-top:1px solid ${C.line};font:500 11px/1.5 ${MONO};letter-spacing:.08em;text-transform:uppercase;color:${C.ink2};width:120px;vertical-align:top;">${esc(label)}</td>
  <td style="padding:12px 0;border-top:1px solid ${C.line};font:500 15px/1.5 ${BODY};color:${C.ink};vertical-align:top;">${value}</td></tr>`;
}

// Direction A, "Letter" (approved 2026-12-17): a plain note signed by Austin. No boxes or banners,
// one small reference line at the bottom. Barely uses the display font, so it looks the same in Gmail.
export function confirmationEmail(site, { name, topicLabel, when = new Date() }) {
  const first = name ? name.split(/\s+/)[0] : "";
  const hi = first ? `Hi ${first},` : "Hi,";
  const about = { "Help with setup": "about setup", "Bug report": "about a bug", "Privacy or data request": "about your data",
    "Donation or refund": "about a donation", "Something else": "" }[topicLabel] ?? "";
  const received = when.toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const lines = [
    `Thanks for writing in. Your message${about ? " " + about : ""} has arrived, and I'll read it myself and reply here, usually within a few days.`,
    "If you remember anything else, just reply to this email. Please don't send passwords or verification codes, even to me.",
  ];
  const ignore = "If you didn't use the form on usepassbridge.com, ignore this. Nothing else will be sent.";
  const subject = "Got your message · Passbridge";
  const para = (t, color = C.ink) => `<p style="margin:0 0 18px;font:400 16px/1.65 ${BODY};color:${color};">${esc(t)}</p>`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<title>${esc(subject)}</title>
<style>
@font-face { font-family: 'IBM Plex Sans'; src: url('${site}/fonts/plex-sans.woff2') format('woff2'); font-weight: 100 700; }
@font-face { font-family: 'IBM Plex Mono'; src: url('${site}/fonts/plex-mono-500.woff2') format('woff2'); font-weight: 500; }
@media (max-width: 600px) { .pad { padding: 40px 24px !important; } }
</style></head>
<body style="margin:0;padding:0;background:${C.paper};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your message has arrived. I'll reply here, usually within a few days.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.paper};">
<tr><td align="left" class="pad" style="padding:56px 64px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:512px;">
    <tr><td style="padding:0 0 44px;"><a href="${site}/" style="text-decoration:none;"><img src="${site}/img/email-logo.png" width="104" height="17" alt="Passbridge" style="display:block;border:0;"></a></td></tr>
    <tr><td>
      ${para(hi)}${lines.map((l) => para(l)).join("")}${para(ignore, C.ink2)}
      <p style="margin:28px 0 0;font:400 16px/1.65 ${BODY};color:${C.ink};">Austin<br><span style="color:${C.ink2};">Passbridge</span></p>
    </td></tr>
    <tr><td style="padding:52px 0 0;">
      <p style="margin:0;padding-top:14px;border-top:1px solid ${C.line};font:500 12px/1.7 ${MONO};color:${C.ink2};">${esc(topicLabel)} &nbsp;·&nbsp; Received ${esc(received)} &nbsp;·&nbsp; <a href="${site}/privacy" style="color:${C.ink2};">Privacy</a></p>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
  const text = `${hi}\n\n${lines.join("\n\n")}\n\n${ignore}\n\nAustin\nPassbridge\n\n--\n${topicLabel} · Received ${received} · ${site}/privacy`;
  return { subject, html, text };
}

export function notificationEmail(site, { name, email, topicLabel, message }) {
  const subject = `[Passbridge] ${topicLabel}${name ? ` from ${name}` : ""}`;
  const html = layout(site, {
    preheader: message.slice(0, 120), eyebrow: "Contact form", title: topicLabel,
    body: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 20px;">${row("From", esc(name || "No name given"))}${row("Email", `<a href="mailto:${esc(email)}">${esc(email)}</a>`)}</table>` +
      `<div style="padding:18px 20px;background:${C.paper};border-left:3px solid ${C.accentInk};border-radius:4px;font:400 15px/1.6 ${BODY};color:${C.ink};white-space:pre-wrap;">${esc(message)}</div>` +
      `<p style="margin:20px 0 0;font:400 13px/1.6 ${BODY};color:${C.ink2};">Reply to this email to answer them. The site kept no copy.</p>`,
  });
  const text = `Topic: ${topicLabel}\nFrom: ${name || "(no name)"} <${email}>\n\n${message}\n\nSent from ${site}/contact. Reply to this email to answer them.`;
  return { subject, html, text };
}

// Direction B, "Ink band" (approved for event emails 2026-12-17): a dark top band with the mark and a
// display-font line, then plain text and a short ruled table. Sent once per donation from the Stripe webhook.
export function donationThanksEmail(site, { name, amount, currency, when = new Date() }) {
  const first = name ? String(name).trim().split(/\s+/)[0] : "";
  const money = new Intl.NumberFormat("en-GB", { style: "currency", currency: currency.toUpperCase() }).format(amount / 100);
  const date = when.toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" });
  const title = first ? `Thank you, ${first}.` : "Thank you.";
  const subject = `Thank you for supporting Passbridge`;
  const lines = [
    `Your ${money} donation came through, and I'm genuinely grateful. Passbridge is free and has no ads, so support like yours is what keeps it going and lets me keep improving it.`,
    "Stripe sends your receipt separately. If anything about the payment looks wrong, just reply to this email.",
  ];
  const row = (k, v, last) => `<tr><td style="padding:13px 0;border-top:1px solid ${C.line};${last ? `border-bottom:1px solid ${C.line};` : ""}font:400 15px/1.5 ${BODY};color:${C.ink2};width:140px;">${esc(k)}</td><td style="padding:13px 0;border-top:1px solid ${C.line};${last ? `border-bottom:1px solid ${C.line};` : ""}font:500 15px/1.5 ${BODY};color:${C.ink};">${v}</td></tr>`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<title>${esc(subject)}</title>
<style>
@font-face { font-family: 'Archivo Expanded'; src: url('${site}/fonts/archivo-expanded-700.woff2') format('woff2'); font-weight: 700; font-stretch: 125%; }
@font-face { font-family: 'IBM Plex Sans'; src: url('${site}/fonts/plex-sans.woff2') format('woff2'); font-weight: 100 700; }
@font-face { font-family: 'IBM Plex Mono'; src: url('${site}/fonts/plex-mono-500.woff2') format('woff2'); font-weight: 500; }
@media (max-width: 600px) { .pad { padding-left: 24px !important; padding-right: 24px !important; } .h1 { font-size: 38px !important; } }
</style></head>
<body style="margin:0;padding:0;background:${C.paper};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your ${esc(money)} donation came through. Thank you.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.paper};">
<tr><td align="center">
  <table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:640px;">
    <tr><td class="pad" bgcolor="#0D0E0B" style="background:#0D0E0B;padding:40px 56px 44px;">
      <a href="${site}/" style="text-decoration:none;"><img src="${site}/img/email-logo-dark.png" width="104" height="17" alt="Passbridge" style="display:block;border:0;"></a>
      <h1 class="h1" style="margin:56px 0 0;font:700 52px/0.98 ${DISPLAY};font-stretch:125%;letter-spacing:-0.03em;color:#ECEDE6;">${esc(title)}</h1>
    </td></tr>
    <tr><td class="pad" style="padding:40px 56px 48px;">
      <p style="margin:0 0 16px;font:400 16px/1.6 ${BODY};color:${C.ink};">${esc(lines[0])}</p>
      <p style="margin:0 0 32px;font:400 16px/1.6 ${BODY};color:${C.ink2};">${esc(lines[1])}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        ${row("Amount", esc(money))}${row("Date", `<span style="font-family:${MONO};font-size:14px;">${esc(date)}</span>`)}${row("Type", "One-off, nothing repeats", true)}
      </table>
      <p style="margin:32px 0 0;font:400 16px/1.65 ${BODY};color:${C.ink};">Thank you,<br>Austin</p>
      <p style="margin:40px 0 0;font:400 13px/1.6 ${BODY};color:${C.ink2};"><a href="${site}/" style="color:${C.ink2};">usepassbridge.com</a> &nbsp;·&nbsp; <a href="${site}/privacy" style="color:${C.ink2};">Privacy</a></p>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
  const text = `${title}\n\n${lines.join("\n\n")}\n\nAmount: ${money}\nDate: ${date}\nType: One-off, nothing repeats\n\nThank you,\nAustin\n\n${site}/  ·  ${site}/privacy`;
  return { subject, html, text };
}
