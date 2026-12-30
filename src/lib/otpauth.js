// Reads the setup link inside a "scan this with your authenticator app" QR code, and turns it
// into the link Apple Passwords opens (apple-otpauth:, documented by Apple under "Securing
// Logins with iCloud Keychain Verification Codes").

/** @returns {{ issuer: string, account: string, secret: string, link: string }} */
export function parseSetup(text) {
  let u;
  try { u = new URL(String(text ?? "").trim()); } catch { throw new Error("That QR code isn't for verification codes."); }
  if (u.protocol === "otpauth-migration:") throw new Error("That's an export from Google Authenticator, which Apple Passwords can't read. Use the site's own QR code.");
  if (u.protocol !== "otpauth:" && u.protocol !== "apple-otpauth:") throw new Error("That QR code isn't for verification codes.");
  const m = /^(?:apple-)?otpauth:\/\/([^/?]+)\/?([^?]*)/i.exec(u.href);
  if (m?.[1].toLowerCase() !== "totp") throw new Error("This site uses a kind of code Apple Passwords doesn't support.");
  const q = u.searchParams;
  const secret = (q.get("secret") ?? "").replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  if (!/^[A-Z2-7]{8,512}$/.test(secret)) throw new Error("That QR code has no usable setup key.");
  let label = m[2];
  try { label = decodeURIComponent(label); } catch { /* keep it as written */ }
  const colon = label.indexOf(":");
  const issuer = (q.get("issuer") || (colon > 0 ? label.slice(0, colon) : "")).trim().slice(0, 100);
  const account = (colon >= 0 ? label.slice(colon + 1) : label).trim().slice(0, 200);
  // Rebuilt from the parts we understand, so nothing else in the QR code is passed on.
  const p = new URLSearchParams({ secret });
  if (issuer) p.set("issuer", issuer);
  if (["6", "8"].includes(q.get("digits"))) p.set("digits", q.get("digits"));
  if (/^\d{1,3}$/.test(q.get("period") ?? "")) p.set("period", q.get("period"));
  if (/^SHA(1|256|512)$/i.test(q.get("algorithm") ?? "")) p.set("algorithm", q.get("algorithm").toUpperCase());
  const path = [issuer, account].filter(Boolean).map(encodeURIComponent).join(":") || "account";
  return { issuer, account, secret, link: `apple-otpauth://totp/${path}?${p.toString().replace(/\+/g, "%20")}` };
}
