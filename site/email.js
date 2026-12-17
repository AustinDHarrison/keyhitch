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

export function confirmationEmail(site, { name, topicLabel }) {
  const hi = name ? `Hi ${name.split(/\s+/)[0]},` : "Hi,";
  const subject = "We got your message · Passbridge";
  const html = layout(site, {
    preheader: "Thanks for getting in touch. A real person will reply, usually within a few days.",
    eyebrow: "Message received", title: "Thanks for getting in touch.",
    body: p(esc(hi)) +
      p("Your message reached us, and a real person will read it and reply to this address, usually within a few days.") +
      `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;">${row("Topic", esc(topicLabel))}${row("Reply time", "Usually within a few days")}</table>` +
      p(`If you think of anything else, just reply to this email. Please never send passwords or verification codes.`) +
      p(`If you didn't use the contact form on usepassbridge.com, you can ignore this email. Nothing else will be sent.`) +
      `<p style="margin:24px 0 0;font:400 16px/1.6 ${BODY};color:${C.ink};">Thank you,<br>Passbridge</p>`,
  });
  const text = `${hi}

Thanks for getting in touch. Your message reached us, and a real person will read it and reply to this address, usually within a few days.

Topic: ${topicLabel}

If you think of anything else, just reply to this email. Please never send passwords or verification codes.

If you didn't use the contact form on usepassbridge.com, you can ignore this email. Nothing else will be sent.

Thank you,
Passbridge
${site}/  ·  Privacy policy: ${site}/privacy`;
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
