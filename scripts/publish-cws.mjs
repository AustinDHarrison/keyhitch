#!/usr/bin/env node
// Uploads a package to the Chrome Web Store and submits it for review/publishing (API v2).
//   node scripts/publish-cws.mjs dist/passbridge-0.5.0.zip
// Environment (set as GitHub Actions secrets):
//   CWS_PUBLISHER_ID   your publisher ID (Developer Dashboard > Account)
//   CWS_EXTENSION_ID   the Web Store item's ID
//   and either
//   CWS_SERVICE_ACCOUNT_JSON   the service account's JSON key (recommended)
//   or CWS_CLIENT_ID + CWS_CLIENT_SECRET + CWS_REFRESH_TOKEN   (OAuth)
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

const SCOPE = "https://www.googleapis.com/auth/chromewebstore";
const env = (k) => process.env[k]?.trim();
const file = process.argv[2];
const publisher = env("CWS_PUBLISHER_ID"), item = env("CWS_EXTENSION_ID");
if (!file || !publisher || !item) {
  console.error("Usage: CWS_PUBLISHER_ID=… CWS_EXTENSION_ID=… node scripts/publish-cws.mjs <zip>");
  process.exit(2);
}

const b64url = (b) => Buffer.from(b).toString("base64url");
async function token() {
  let body;
  if (env("CWS_SERVICE_ACCOUNT_JSON")) {
    const sa = JSON.parse(env("CWS_SERVICE_ACCOUNT_JSON"));
    const now = Math.floor(Date.now() / 1000);
    const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claims = b64url(JSON.stringify({ iss: sa.client_email, scope: SCOPE, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
    const sig = createSign("RSA-SHA256").update(`${head}.${claims}`).sign(sa.private_key, "base64url");
    body = { grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claims}.${sig}` };
  } else {
    body = { grant_type: "refresh_token", client_id: env("CWS_CLIENT_ID"), client_secret: env("CWS_CLIENT_SECRET"), refresh_token: env("CWS_REFRESH_TOKEN") };
    if (!body.client_id || !body.refresh_token) throw new Error("No Web Store credentials: set CWS_SERVICE_ACCOUNT_JSON or the CWS_CLIENT_* secrets");
  }
  const res = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams(body) });
  const j = await res.json();
  if (!res.ok) throw new Error(`Token request failed: ${j.error_description ?? j.error ?? res.status}`);
  return j.access_token;
}

async function call(method, url, auth, body, headers = {}) {
  const res = await fetch(url, { method, body, headers: { Authorization: `Bearer ${auth}`, ...headers } });
  const text = await res.text();
  let j; try { j = JSON.parse(text); } catch { j = { raw: text }; }
  if (!res.ok) throw new Error(`${method} ${url.split("/items/")[1] ?? url} failed (${res.status}): ${text.slice(0, 500)}`);
  return j;
}

const base = `https://chromewebstore.googleapis.com/v2/publishers/${publisher}/items/${item}`;
const auth = await token();
console.log(`Uploading ${file}…`);
let up;
try {
  up = await call("POST", `https://chromewebstore.googleapis.com/upload/v2/publishers/${publisher}/items/${item}:upload`,
    auth, readFileSync(file), { "Content-Type": "application/zip" });
} catch (e) {
  // The store refuses new uploads while an earlier version is still being reviewed. That's
  // expected, not a broken release: say so and finish green. Push a new tag after approval.
  if (/NOT_UPDATEABLE|in review/i.test(e.message)) {
    console.log("::warning::The Chrome Web Store is still reviewing an earlier version, so this one wasn't uploaded. Push a new tag once it's approved.");
    process.exit(0);
  }
  throw e;
}
console.log(JSON.stringify(up));
for (let i = 0; up.uploadState === "IN_PROGRESS" && i < 30; i++) {
  await new Promise((r) => setTimeout(r, 10000));
  const st = await call("GET", `${base}:fetchStatus`, auth);
  up = { uploadState: st.lastAsyncUploadState ?? st.uploadState ?? "IN_PROGRESS", ...st };
  console.log(`status: ${up.uploadState}`);
}
if (up.uploadState && !["SUCCEEDED", "SUCCESS"].includes(up.uploadState)) throw new Error(`Upload ended as ${up.uploadState}`);
const pub = await call("POST", `${base}:publish`, auth);
console.log("Submitted for review:", JSON.stringify(pub));
