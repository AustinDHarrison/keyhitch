// The thank-you email sent after a Ko-fi payment. Design B, "Ink band" (approved 2026-12-17), moved here from the
// site when Stripe was removed. Table layout and inline styles so it renders in Gmail, Outlook and Apple Mail.
const C = { paper: "#F4F3EE", surface: "#FBFAF7", ink: "#12130F", ink2: "#585B51", line: "#DCDBD4", accent: "#D7F55B", accentInk: "#4A5A00" };
const DISPLAY = `'Archivo Expanded', 'Helvetica Neue', Helvetica, Arial, sans-serif`;
const BODY = `'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif`;
const MONO = `'IBM Plex Mono', ui-monospace, Menlo, Consolas, monospace`;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export function thanksEmail(site, { name, amount, currency, monthly = false, tier = "", when = new Date() }) {
  const first = name ? String(name).trim().split(/\s+/)[0] : "";
  const money = new Intl.NumberFormat("en-GB", { style: "currency", currency: currency.toUpperCase() }).format(amount / 100);
  const date = when.toLocaleDateString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "long", year: "numeric" });
  const kind = monthly ? `Monthly on Ko-fi${tier ? `, ${tier}` : ""}. Manage or cancel it on Ko-fi` : "One-off, nothing repeats";
  const title = first ? `Thank you, ${first}.` : "Thank you.";
  const subject = `Thank you for supporting Keyhitch`;
  const lines = [
    `Your ${money} ${monthly ? "monthly support" : "donation"} came through, and I'm genuinely grateful. Keyhitch is free and has no ads, so support like yours is what keeps it going and lets me keep improving it.`,
    "Ko-fi sends your receipt separately. If anything about the payment looks wrong, just reply to this email.",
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
      <a href="${site}/" style="text-decoration:none;"><img src="${site}/img/email-logo-dark.png" width="86" height="17" alt="Keyhitch" style="display:block;border:0;"></a>
      <h1 class="h1" style="margin:56px 0 0;font:700 52px/0.98 ${DISPLAY};font-stretch:125%;letter-spacing:-0.03em;color:#ECEDE6;">${esc(title)}</h1>
    </td></tr>
    <tr><td class="pad" style="padding:40px 56px 48px;">
      <p style="margin:0 0 16px;font:400 16px/1.6 ${BODY};color:${C.ink};">${esc(lines[0])}</p>
      <p style="margin:0 0 32px;font:400 16px/1.6 ${BODY};color:${C.ink2};">${esc(lines[1])}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
        ${row("Amount", esc(money))}${row("Date", `<span style="font-family:${MONO};font-size:14px;">${esc(date)}</span>`)}${row("Type", esc(kind), true)}
      </table>
      <p style="margin:32px 0 0;font:400 16px/1.65 ${BODY};color:${C.ink};">Thank you,<br>Austin</p>
      <p style="margin:40px 0 0;font:400 13px/1.6 ${BODY};color:${C.ink2};"><a href="${site}/" style="color:${C.ink2};">keyhitch.com</a> &nbsp;·&nbsp; <a href="${site}/privacy" style="color:${C.ink2};">Privacy</a></p>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
  const text = `${title}\n\n${lines.join("\n\n")}\n\nAmount: ${money}\nDate: ${date}\nType: ${kind}\n\nThank you,\nAustin\n\n${site}/  ·  ${site}/privacy`;
  return { subject, html, text };
}
