// Browser run through the features in Settings, the right-click menu and the popup's site page:
// off on a site, quiet mode, shortcut, menu, QR codes, reports, generator, tips, pop-ups, Hide My Email.
//   node test/e2e/features.mjs [folder for screenshots]
// Menu clicks and the shortcut are sent to the extension directly, and iCloud is a pretend one.
import { execPath } from "node:process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright");
const here = dirname(fileURLToPath(import.meta.url)), root = join(here, "../..");
const dir = fs.mkdtempSync(join(tmpdir(), "keyhitch-features-")), shots = process.argv[2] ?? dir;

// A copy of the extension that may take a picture of the tab without a real menu click.
for (const f of ["src", "icons"]) fs.cpSync(join(root, f), `${dir}/ext/${f}`, { recursive: true });
const manifest = JSON.parse(fs.readFileSync(join(root, "manifest.json"), "utf8"));
manifest.host_permissions.push("<all_urls>");
fs.writeFileSync(`${dir}/ext/manifest.json`, JSON.stringify(manifest));
fs.writeFileSync(`${dir}/host.sh`, `#!/bin/sh\nexec "${execPath}" "${here}/fake-host.mjs" "${dir}"\n`, { mode: 0o755 });

let fails = 0; const ok = (c, n, x = "") => { console.log(c ? "ok  " : "FAIL", n, c ? "" : x); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t = Date.now(); let v; while (Date.now() - t < ms) { v = await fn().catch(() => null); if (v) return v; await wait(100); } return v; };
(async () => {
  const qr = `data:image/png;base64,${fs.readFileSync(join(here, "setup-code.png"), "base64")}`;
  const pages = {
    "/login": `<title>Sign in</title><form><input id=u type=text name=username><input id=p type=password name=pw autocomplete=current-password><button>Sign in</button></form><button id=g type=button onclick="return false">Continue with Google</button>`,
    "/odd": `<title>Odd</title><input id=a name=zz><input id=b name=yy>`,
    "/signup": `<title>Sign up</title><form>Create account<input id=e type=email><input id=n type=password autocomplete=new-password passwordrules="minlength: 12; maxlength: 14; required: digit; required: lower;"><button>Create</button></form>`,
    "/qr": `<title>2fa</title><p style="height:120px">Scan</p><img id=q src="${qr}">`,
  };
  const server = http.createServer((q, r) => {
    if (q.url.startsWith("/basic")) { if (q.headers.authorization !== "Basic " + Buffer.from("bob:hunter2").toString("base64")) { r.writeHead(401, { "WWW-Authenticate": 'Basic realm="x"' }); return r.end("no"); } r.end("welcome in"); return; }
    r.setHeader("content-type", "text/html"); r.end(pages[q.url] ?? "x");
  }).listen(0);
  const base = `http://localhost:${server.address().port}`;
  fs.mkdirSync(`${dir}/profile/NativeMessagingHosts`, { recursive: true });
  const ID = "nafclhgdbmcmhnmhkdmmcilioojcbpjm";
  fs.writeFileSync(`${dir}/profile/NativeMessagingHosts/dev.keyhitch.helper.json`, JSON.stringify({ name: "dev.keyhitch.helper", description: "x", path: `${dir}/host.sh`, type: "stdio", allowed_origins: [`chrome-extension://${ID}/`] }));
  const ctx = await chromium.launchPersistentContext(`${dir}/profile`, { headless: false, channel: "chromium", viewport: { width: 1000, height: 700 }, args: ["--headless=new", "--no-proxy-server", `--load-extension=${dir}/ext`, `--disable-extensions-except=${dir}/ext`] });
  const sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker", { timeout: 8000 });
  sw.on("console", (m) => /error|fail/i.test(m.text()) && console.log("  sw:", m.text()));
  await wait(1200);
  const ext = await ctx.newPage(); ext.on("pageerror", (e) => ok(false, "options page error", e.message));
  await ext.goto(`chrome-extension://${ID}/src/options/options.html`);
  const rpc = (type, a = {}) => ext.evaluate(([type, a]) => chrome.runtime.sendMessage({ type, ...a }), [type, a]);
  await rpc("requestPin"); ok((await rpc("submitPin", { pin: fs.readFileSync(`${dir}/pin`, "utf8") })).data?.state === "ready", "paired");
  await sw.evaluate(() => chrome.storage.local.set({ noticeAccepted: { version: 3 } }));
  await ext.evaluate(() => scrollTo(0, 0)); await ext.screenshot({ path: join(shots, "options.png"), fullPage: true });
  const pg = await ctx.newPage(); pg.on("pageerror", (e) => ok(false, "page error", e.message));
  const go = async (u) => { await pg.goto(base + u); await pg.bringToFront(); await wait(400); };
  const inline = () => pg.frames().find((f) => f.url().includes("/inline/inline.html"));
  const menu = (id) => sw.evaluate(async (id) => { const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); chrome.contextMenus.onClicked.dispatch({ menuItemId: id, frameId: 0 }, tab); }, id);
  const key = () => sw.evaluate(async () => { const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }); chrome.commands.onCommand.dispatch("fill-login", tab); });
  const val = (s) => pg.$eval(s, (e) => e.value);

  await go("/login"); await pg.focus("#u"); ok(await until(async () => inline() && (await inline().$$(".row")).length === 2), "list opens by itself");
  await pg.keyboard.press("Escape");
  await key(); ok(await until(async () => await val("#p") === "correct horse 1"), "shortcut fills first login", await val("#p"));
  await key(); ok(await until(async () => await val("#u") === "bob" && await val("#p") === "hunter2"), "shortcut again fills next");
  // provider
  await pg.click("#g"); await wait(300); await go("/login"); await pg.focus("#u");
  ok(await until(async () => (await inline().textContent("body")).includes("You used Google here last time")), "remembers Google");
  await pg.screenshot({ path: join(shots, "provider.png") });
  await pg.keyboard.press("Escape");
  // off
  await rpc("siteToggle", { hostname: "localhost", off: true }); await go("/login"); await pg.focus("#u"); await wait(900); ok(!inline(), "off on this site");
  await pg.click("#u", { button: "right" }); await menu("fill-login"); ok(await until(async () => inline() && (await inline().$$(".row")).length >= 2), "right-click menu works while off");
  await pg.keyboard.press("Escape"); await pg.focus("#p"); await wait(700); ok(!inline(), "still off afterwards");
  // phishing warnings stay on there: paste a password that belongs to another site
  const { health } = await sw.evaluate(() => chrome.storage.local.get("health"));
  const mine = Object.values(health).find((r) => r.hostname === "localhost");
  await sw.evaluate((r) => chrome.storage.local.set({ health: { "github.com|x": { ...r, hostname: "github.com", site: "github.com" } } }), mine);
  await ext.bringToFront(); await ext.evaluate(() => { const t = document.createElement("textarea"); t.value = "correct horse 1"; document.body.append(t); t.select(); document.execCommand("copy"); t.remove(); });
  await go("/login"); await pg.focus("#p"); await wait(300); await pg.keyboard.press("Control+V");
  ok(await until(async () => pg.frames().some((f) => f.url().includes("/guard/guard.html"))), "wrong-site paste is held where the list is off"); ok(await val("#p") === "", "the page didn't get it");
  await pg.screenshot({ path: join(shots, "guard.png") });
  await sw.evaluate((health) => chrome.storage.local.set({ health }), health);
  await rpc("siteToggle", { hostname: "localhost", off: false });
  // quiet
  await sw.evaluate(() => chrome.storage.sync.set({ quietList: true })); await go("/login"); await pg.focus("#u"); await wait(700);
  ok(!inline() && await pg.$("keyhitch-dot"), "quiet mode shows an icon only"); await pg.screenshot({ path: join(shots, "quiet.png") });
  const b = await (await pg.$("keyhitch-dot")).boundingBox(); await pg.mouse.click(b.x + 10, b.y + 10);
  ok(await until(async () => inline() && (await inline().$$(".row")).length >= 2), "icon click opens list"); await pg.keyboard.press("Escape");
  await pg.focus("#p"); await wait(300); await pg.keyboard.press("ArrowDown"); ok(await until(async () => inline() && (await inline().$$(".row")).length >= 2), "down arrow opens list");
  await wait(300); await pg.keyboard.press("ArrowDown"); await wait(150); await pg.keyboard.press("Enter"); ok(await until(async () => ["correct horse 1", "hunter2"].includes(await val("#p"))), "and Enter fills", await val("#p"));
  await sw.evaluate(() => chrome.storage.sync.set({ quietList: false }));
  // unrecognised fields
  await go("/odd"); await pg.click("#b", { button: "right" }); await menu("fill-password"); ok(await until(async () => inline() && (await inline().$$(".row")).length >= 2), "menu on unknown field");
  await wait(300); await pg.keyboard.press("ArrowDown"); await wait(150); await pg.keyboard.press("Enter"); ok(await until(async () => ["correct horse 1", "hunter2"].includes(await val("#b"))), "fills only the password", await val("#b")); ok(await val("#a") === "", "other field untouched");
  await pg.click("#a", { button: "right" }); await menu("fill-otp"); await until(async () => (await inline().$$(".row")).length); await wait(300); await pg.keyboard.press("ArrowDown"); await pg.keyboard.press("ArrowUp"); await wait(150); await pg.keyboard.press("Enter"); ok(await until(async () => /^\d{6}$/.test(await val("#a"))), "fills code in unknown field", await val("#a"));
  // generator
  await go("/signup"); await pg.focus("#n"); await until(async () => (await inline().$$(".row")).length); await wait(300); await pg.keyboard.press("ArrowDown"); await wait(150); await pg.keyboard.press("Enter");
  ok(await until(async () => /^[a-z2-9]{14}$/.test(await val("#n"))), "generator follows the page's rules", await val("#n"));
  // report
  await menu("report"); const rep = await until(async () => ctx.pages().find((p) => p.url().includes("/report/"))); await until(async () => (await rep.$eval("#details", (e) => e.value)).includes("Site:"));
  const rt = await rep.$eval("#details", (e) => e.value); ok(rt.includes("new-password") && rt.includes('seenAs="email"') && !rt.includes(await val("#n")), "report has fields, no values", rt); await rep.screenshot({ path: join(shots, "report.png") }); await rep.close();
  // qr
  await go("/qr"); await pg.click("#q", { button: "right" }); await menu("qr"); const qp = await until(async () => ctx.pages().find((p) => p.url().includes("/qr/qr.html")));
  await until(async () => (await qp.textContent("h1")) !== "Reading the QR code…"); const link = await qp.$eval("a.primary", (a) => a.href).catch(() => qp.textContent("body")); ok(link.startsWith("apple-otpauth://totp/Shop:me%40example.com?secret=JBSWY3DPEHPK3PXP"), "QR read", link); await qp.screenshot({ path: join(shots, "qr.png") }); await qp.close();
  // popup
  await go("/login"); const pop = await ctx.newPage(); pop.on("pageerror", (e) => ok(false, "popup error", e.message)); await pop.setViewportSize({ width: 400, height: 560 });
  // make popup think the login tab is active
  await pop.addInitScript(() => { const q = chrome.runtime.sendMessage.bind(chrome.runtime); chrome.runtime.sendMessage = async (m) => (m.type === "currentSite" ? { ok: true, data: { hostname: "localhost", secure: true, tabId: 1 } } : q(m)); });
  await pop.goto(`chrome-extension://${ID}/src/popup/popup.html`); await wait(700);
  await pop.click("#more"); await wait(400); await pop.screenshot({ path: join(shots, "popup-site.png") });
  await pop.click("#gen"); await wait(500); await pop.screenshot({ path: join(shots, "popup-gen.png") }); await pop.click(".seg button:nth-child(2)"); await wait(200); ok((await pop.textContent(".pw")).split("-").length >= 5, "word password"); await pop.screenshot({ path: join(shots, "popup-words.png") });
  await sw.evaluate(() => chrome.storage.local.set({ health: { "github.com|me": { hostname: "github.com", site: "github.com", username: "me", weak: false, reasons: [], fp: "aa", breached: 0 }, "envato.com|me": { hostname: "envato.com", site: "envato.com", username: "me", weak: false, reasons: [], fp: "bb", breached: 0 }, "themeforest.net|me": { hostname: "themeforest.net", site: "themeforest.net", username: "me", weak: false, reasons: [], fp: "bb", breached: 0 } } }));
  const hs = (await rpc("healthSummary")).data; ok(!hs.issues.length, "shared sites aren't reuse", JSON.stringify(hs.issues)); ok(hs.tips.some((t) => t.site === "github.com" && t.passkey), "tips");
  await pop.click("#health"); await wait(400); await pop.screenshot({ path: join(shots, "popup-tips.png") }); await pop.close();
  // basic auth
  const nav = pg.goto(base + "/basic").catch((e) => e); const ap = await until(async () => ctx.pages().find((p) => p.url().includes("/auth/auth.html")));
  ok(!!ap, "sign-in window opens"); if (ap) { await ap.waitForSelector(".row"); await ap.screenshot({ path: join(shots, "auth.png") }); await ap.click(".row:has-text('bob')").catch(() => {}); } await nav; ok((await pg.textContent("body")) === "welcome in", "basic auth filled");
  // hme, against a pretend iCloud
  await sw.evaluate(() => { const f = fetch; self.calls = []; self.fetch = async (u, o) => { if (!String(u).includes("icloud.com")) return f(u, o); calls.push([String(u), o.body]); const j = (x) => new Response(JSON.stringify(x)); if (u.includes("validate")) return self.signedOut ? new Response("", { status: 421 }) : j({ webservices: { premiummailsettings: { url: "https://p1-maildomainws.icloud.com:443" } } }); if (u.includes("generate")) return j({ success: true, result: { hme: "quiet.fox_0a@icloud.com" } }); return j({ success: true, result: {} }); }; self.signedOut = true; });
  await ext.bringToFront(); await ext.click("#hideMyEmail"); ok(await until(async () => (await ext.textContent("#hmeNote")).includes("signed out")), "signed-out message"); ok(!(await ext.isChecked("#hideMyEmail")), "stays off");
  await sw.evaluate(() => { signedOut = false; }); await ext.click("#hideMyEmail"); ok(await until(async () => (await ext.textContent("#hmeNote")).includes("Ready")), "hme on");
  ok((await sw.evaluate(() => chrome.declarativeNetRequest.getSessionRules())).length === 1, "origin rule accepted by Chrome");
  await go("/signup"); await pg.focus("#e"); await until(async () => (await inline().textContent("body")).includes("Hide My Email")); await wait(300);
  await pg.keyboard.press("ArrowDown"); await pg.keyboard.press("ArrowDown"); await wait(150); await pg.keyboard.press("Enter"); await until(async () => (await inline().textContent("body")).includes("quiet.fox")); await pg.screenshot({ path: join(shots, "hme.png") });
  ok(!(await sw.evaluate(() => calls.some((c) => c[0].includes("reserve")))), "not created until used"); await pg.keyboard.press("Enter"); ok(await until(async () => await val("#e") === "quiet.fox_0a@icloud.com"), "private address filled", await val("#e"));
  console.log(fails ? `${fails} FAILED` : "ALL OK"); await ctx.close(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH", e); process.exit(2); });
