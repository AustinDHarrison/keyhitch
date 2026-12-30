// Browser tests: the real extension in Chromium, with a fake Apple helper as its native host.
//   node test/e2e/run.mjs [name filter]
// Needs Playwright with its Chromium (not a dependency of this repo). EXT=<folder> tests another copy.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const { chromium } = createRequire(import.meta.url)("playwright");

const here = dirname(fileURLToPath(import.meta.url)), root = join(here, "../..");
const EXT = process.env.EXT ?? root;
const ID = "nafclhgdbmcmhnmhkdmmcilioojcbpjm";

// ---------- pages ----------
const login = `<h1>Welcome</h1><form action="/home"><input name="email" type="email"><input name="pw" type="password"><button>Log in</button></form>`;
const PAGES = {
  "/login": login,
  // The usual "no account? sign up" link inside the sign-in form, and no autocomplete hints.
  "/login-link": login.replace("</form>", `<p>Don't have an account? <a href="/x">Sign up</a> or <a href="/y">join now</a></p></form>`),
  "/email-first": `<form action="/login"><h1>Sign in or create account</h1><input name="email" type="email"><button>Continue</button></form>`,
  "/signup": `<form action="/home"><h1>Create your account</h1><input name="email" type="email"><input name="pw" type="password"><button>Create account</button><p>Already a member? <a href="/l">Log in</a></p></form>`,
  "/contact": `<title>Design blog</title><form><h1>Contact us</h1><input name="email" type="email"><textarea></textarea><button>Send</button></form>`,
  "/customer": `<form action="/home"><label>Customer number <input name="cust" type="text"></label><input name="pw" type="password"><button>Log in</button></form>`,
  "/change": `<form action="/home"><input name="a" type="password"><input name="b" type="password"><input name="c" type="password"><button>Change password</button></form>`,
  "/bottom": `<div style="height:calc(100vh - 330px)"></div>` + login.replace("<h1>Welcome</h1>", ""),
  "/shift": `<div id="gap"></div>${login}`,
  "/passkey": login + `<script>window.r="pending";navigator.credentials.get({mediation:"conditional",publicKey:{challenge:new Uint8Array(16)}}).then(()=>r="ok",e=>r=e.name)</script>`,
  "/aborted": `<script>const c=new AbortController();c.abort();window.r="pending";navigator.credentials.get({mediation:"conditional",signal:c.signal,publicKey:{challenge:new Uint8Array(16)}}).then(()=>r="ok",e=>r=e.name)</script>`,
  "/home": `<h1>Home</h1><input id="q" name="q" autofocus>`,
  "/otp": `<form><label>Verification code <input name="otp" autocomplete="one-time-code"></label></form>`,
};
const server = createServer((q, r) => {
  r.setHeader("content-type", "text/html");
  const page = PAGES[q.url.split("?")[0]] ?? "";
  r.end(`<!doctype html>${page.includes("<title>") ? "" : "<title>Test</title>"}<style>input{display:block}</style>${page}`);
}).listen(0);
const url = (p) => `http://localhost:${server.address().port}${p}`;

// ---------- browser ----------
async function launch({ helper = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "keyhitch-e2e-"));
  if (helper) {
    writeFileSync(`${dir}/host.sh`, `#!/bin/sh\nexec "${process.execPath}" "${here}/fake-host.mjs" "${dir}"\n`);
    chmodSync(`${dir}/host.sh`, 0o755);
    mkdirSync(`${dir}/profile/NativeMessagingHosts`, { recursive: true });
    writeFileSync(`${dir}/profile/NativeMessagingHosts/dev.keyhitch.helper.json`, JSON.stringify({
      name: "dev.keyhitch.helper", description: "fake", path: `${dir}/host.sh`, type: "stdio", allowed_origins: [`chrome-extension://${ID}/`] }));
  }
  const ctx = await chromium.launchPersistentContext(`${dir}/profile`, { channel: "chromium", headless: true, viewport: { width: 1000, height: 700 },
    args: ["--no-proxy-server", `--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`] });
  const ext = await ctx.newPage();
  await ext.goto(`chrome-extension://${ID}/src/legal/legal.html`);
  const rpc = async (type, args = {}) => {
    const r = await ext.evaluate((m) => chrome.runtime.sendMessage(m), { type, ...args });
    if (!r?.ok) throw new Error(r?.error ?? "no reply");
    return r.data;
  };
  const t = {
    ctx, ext, rpc, dir,
    set: (o) => ext.evaluate((x) => chrome.storage.sync.set(x), o),
    local: (k) => ext.evaluate((x) => chrome.storage.local.get(x), k),
    pair: async () => { await rpc("requestPin", {}); await rpc("submitPin", { pin: readFileSync(`${dir}/pin`, "utf8") }); },
    saved: () => (existsSync(`${dir}/saved`) ? readFileSync(`${dir}/saved`, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []),
    open: async (p) => { const page = await ctx.newPage(); await page.goto(url(p)); return page; },
    close: async () => { await ctx.close(); rmSync(dir, { recursive: true, force: true }); },
  };
  return t;
}
const until = async (fn, what, ms = 5000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};
const frame = (page, kind = "inline") => until(() => page.frames().find((f) => f.url().includes(`/${kind}.html`)), `${kind} frame`);
const gone = (page, kind = "inline") => until(() => !page.frames().some((f) => f.url().includes(`/${kind}.html`)), `${kind} frame to close`);
const kind = async (page) => new URL((await frame(page)).url()).searchParams.get("k");
// The clickjacking guard ignores clicks until a frame has been visible for 500 ms.
const pick = async (page, text) => { const row = (await frame(page)).locator(".row", { hasText: text }).first(); await row.waitFor(); await pause(700); await row.click(); };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- tests ----------
const tests = [];
const test = (name, fn, opts = {}) => tests.push({ name, fn, opts });

test("click fills the login", async (t) => {
  await t.pair();
  const page = await t.open("/login");
  await page.focus("[name=email]");
  await pick(page, "bob");
  await until(() => page.inputValue("[name=pw]"), "password");
  assert.equal(await page.inputValue("[name=email]"), "bob");
  assert.equal(await page.inputValue("[name=pw]"), "hunter2");
  await gone(page);
});
test("a click 700 ms after the list appears is accepted, every time", async (t) => {
  await t.pair();
  let ok = 0;
  for (let i = 0; i < 8; i++) {
    const page = await t.open("/login");
    await page.focus("[name=email]");
    const row = (await frame(page)).locator(".row", { hasText: "bob" });
    await row.waitFor();
    await pause(700);
    await row.click();
    await pause(500);
    if ((await page.inputValue("[name=pw]")) === "hunter2") ok++;
    await page.close();
  }
  assert.equal(ok, 8);
});
test("same, on a page that fades its sign-in form", async (t) => {
  await t.pair();
  let ok = 0;
  for (let i = 0; i < 5; i++) {
    const page = await t.open("/login");
    await page.evaluate(() => { document.body.style.opacity = ".99"; document.body.style.transform = "translateZ(0)"; });
    await page.focus("[name=email]");
    const row = (await frame(page)).locator(".row", { hasText: "bob" });
    await row.waitFor();
    await pause(700);
    await row.click();
    await pause(500);
    if ((await page.inputValue("[name=pw]")) === "hunter2") ok++;
    await page.close();
  }
  assert.equal(ok, 5);
});
test("keyboard picks a login", async (t) => {
  await t.pair();
  const page = await t.open("/login");
  await page.focus("[name=email]");
  await (await frame(page)).locator(".row").first().waitFor();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await until(() => page.inputValue("[name=pw]"), "password");
  assert.equal(await page.inputValue("[name=email]"), "bob");
});
test("sign-in form with a sign-up link still offers logins", async (t) => {
  await t.pair();
  const page = await t.open("/login-link");
  await page.focus("[name=email]");
  assert.equal(await kind(page), "login");
  await page.keyboard.press("Escape");
  await gone(page);
  await page.focus("[name=pw]");
  assert.equal(await kind(page), "login");
});
test("'sign in or create account' email step offers logins", async (t) => {
  await t.pair();
  const page = await t.open("/email-first");
  await page.focus("[name=email]");
  assert.equal(await kind(page), "login");
});
test("sign-up form offers email and a new password", async (t) => {
  await t.pair();
  await t.set({ myEmails: ["me@example.com"] });
  const page = await t.open("/signup");
  await page.focus("[name=email]");
  assert.equal(await kind(page), "email");
  await page.keyboard.press("Escape");
  await gone(page);
  await page.focus("[name=pw]");
  assert.equal(await kind(page), "new");
  await pick(page, "Use strong password");
  await until(() => page.inputValue("[name=pw]"), "generated password");
});
test("contact form is left alone", async (t) => {
  await t.pair();
  const page = await t.open("/contact");
  await page.focus("[name=email]");
  await pause(600);
  assert.ok(!page.frames().some((f) => f.url().includes("inline.html")));
});
test("verification code fills", async (t) => {
  await t.pair();
  const page = await t.open("/otp");
  await page.focus("[name=otp]");
  await pick(page, "second");
  assert.equal(await until(() => page.inputValue("[name=otp]"), "code"), "654321");
});
test("the list still opens after the background restarts", async (t) => {
  await t.set({ myEmails: ["me@example.com"] });
  const page = await t.open("/signup");
  await page.focus("[name=email]");
  await (await frame(page)).locator(".row").waitFor();
  await page.keyboard.press("Escape");
  await gone(page);
  const cdp = await t.ctx.browser()?.newBrowserCDPSession?.() ?? await t.ctx.newCDPSession(t.ext);
  const { targetInfos } = await cdp.send("Target.getTargets");
  const sw = targetInfos.find((x) => x.type === "service_worker");
  assert.ok(sw, "found the background");
  await cdp.send("Target.closeTarget", { targetId: sw.targetId });
  await pause(500);
  await page.focus("[name=pw]");
  await page.focus("[name=email]");
  await (await frame(page)).locator(".row").waitFor({ timeout: 3000 });
}, { helper: false });
test("turning the list off and on works without reloading the page", async (t) => {
  await t.pair();
  await t.set({ inlineSuggestions: false });
  const page = await t.open("/login");
  await page.focus("[name=email]");
  await pause(400);
  assert.ok(!page.frames().some((f) => f.url().includes("inline.html")), "off");
  await t.set({ inlineSuggestions: true });
  await page.focus("[name=pw]");
  await frame(page);
  await page.keyboard.press("Escape");
  await gone(page);
  await t.set({ inlineSuggestions: false });
  await page.focus("[name=email]");
  await pause(400);
  assert.ok(!page.frames().some((f) => f.url().includes("inline.html")), "off again");
});
test("clicking the focused field reopens the list after Esc", async (t) => {
  await t.pair();
  const page = await t.open("/login");
  await page.click("[name=email]");
  await frame(page);
  await page.keyboard.press("Escape");
  await gone(page);
  await page.click("[name=email]");
  await frame(page);
});
test("the list closes when its field goes away, and follows it when the page shifts", async (t) => {
  await t.pair();
  const page = await t.open("/shift");
  await page.focus("[name=email]");
  await (await frame(page)).locator(".row").first().waitFor();
  const top = () => page.evaluate(() => document.querySelector("keyhitch-inline").getBoundingClientRect().top - document.querySelector("[name=email]").getBoundingClientRect().bottom);
  const a = await top();
  await page.evaluate(() => { document.getElementById("gap").style.height = "100px"; });
  await pause(400);
  assert.equal(Math.round(await top()), Math.round(a));
  await page.evaluate(() => document.querySelector("form").remove());
  await gone(page);
});
test("the list fits on screen near the bottom of the window", async (t) => {
  await t.pair();
  await t.ext.evaluate(() => 0);
  const page = await t.open("/bottom");
  await page.setViewportSize({ width: 1000, height: 420 });
  await page.focus("[name=email]");
  await (await frame(page)).locator(".row").first().waitFor();
  await pause(400);
  const r = await page.evaluate(() => { const b = document.querySelector("keyhitch-inline").getBoundingClientRect(); return [b.top, b.bottom, innerHeight]; });
  assert.ok(r[0] >= 0 && r[1] <= r[2], JSON.stringify(r));
});
test("new login: prompt appears after submit, saves, and doesn't take focus", async (t) => {
  await t.pair();
  const page = await t.open("/login");
  await page.fill("[name=email]", "new@example.com");
  await page.fill("[name=pw]", "Sup3r-secret-x");
  await page.click("button");
  await page.waitForURL("**/home*");
  const f = await frame(page, "save");
  await f.locator("button.primary").waitFor();
  await page.focus("#q");
  await pause(200);
  await page.keyboard.type("hello");
  assert.equal(await page.inputValue("#q"), "hello");
  await pause(600);
  await f.locator("button.primary").click();
  await until(() => t.saved().length, "save");
  assert.equal(t.saved()[0].NUSR, "new@example.com");
  assert.equal(t.saved()[0].NPWD, "Sup3r-secret-x");
});
test("the save prompt leaves the page's focus alone while it loads", async (t) => {
  await t.pair();
  const page = await t.open("/login");
  await page.fill("[name=email]", "new@example.com");
  await page.fill("[name=pw]", "Sup3r-secret-x");
  await page.click("button");
  await page.waitForURL("**/home*");
  await page.evaluate(() => document.getElementById("q").focus());
  await (await frame(page, "save")).locator("button.primary").waitFor();
  await pause(300);
  assert.equal(await page.evaluate(() => document.activeElement.id), "q");
});
test("same login in another letter case updates it, not a second copy", async (t) => {
  await t.pair();
  const page = await t.open("/login");
  await page.fill("[name=email]", "ann@example.com");
  await page.fill("[name=pw]", "Changed-pass-99");
  await page.click("button");
  const f = await frame(page, "save");
  await f.getByText("Update the saved password").waitFor({ timeout: 3000 });
});
test("password shown as text is still offered for saving", async (t) => {
  await t.pair();
  const page = await t.open("/login");
  await page.fill("[name=email]", "new@example.com");
  await page.click("[name=pw]");
  await page.keyboard.type("Sup3r-secret-x");
  await page.evaluate(() => { document.querySelector("[name=pw]").type = "text"; });
  await page.click("button");
  await (await frame(page, "save")).locator(".user").waitFor();
});
test("a username field with an unusual name is filled and saved", async (t) => {
  await t.pair();
  const page = await t.open("/customer");
  await page.fill("[name=cust]", "4411223");
  await page.fill("[name=pw]", "Sup3r-secret-x");
  await page.click("button");
  const user = (await frame(page, "save")).locator(".user");
  await user.waitFor();
  assert.equal(await user.inputValue(), "4411223");
});
test("change-password form without a username updates the login just used", async (t) => {
  await t.pair();
  const p1 = await t.open("/login");
  await p1.focus("[name=email]");
  await pick(p1, "bob");
  await until(() => p1.inputValue("[name=pw]"), "password");
  const page = await t.open("/change");
  await page.fill("[name=a]", "hunter2");
  await page.fill("[name=b]", "Brand-new-77x");
  await page.fill("[name=c]", "Brand-new-77x");
  await page.click("button");
  const f = await frame(page, "save");
  await f.getByText("Update the saved password").waitFor({ timeout: 3000 });
  assert.match(await f.locator("#root").innerText(), /bob/);
});
test("save prompt offers unlock if Keyhitch locks while it is open", async (t) => {
  await t.pair();
  const page = await t.open("/login");
  await page.fill("[name=email]", "new@example.com");
  await page.fill("[name=pw]", "Sup3r-secret-x");
  await page.click("button");
  const f = await frame(page, "save");
  await f.locator("button.primary").waitFor();
  await t.rpc("lock");
  await pause(700);
  await f.locator("button.primary").click();
  await f.getByRole("button", { name: "Unlock" }).waitFor({ timeout: 3000 });
});
test("passkey isn't held back when the list is turned off", async (t) => {
  await t.set({ inlineSuggestions: false });
  const page = await t.open("/passkey");
  // Chrome's own request now runs; it is no longer waiting in Keyhitch.
  const held = await page.evaluate(() => new Promise((res) => {
    addEventListener("message", (e) => { if (e.data?.__keyhitch === "passkey-ready") res(true); });
    setTimeout(() => res(false), 300);
    navigator.credentials.get({ mediation: "conditional", publicKey: { challenge: new Uint8Array(16) } }).catch(() => {});
  }));
  assert.equal(held, false);
});
test("passkey row shows while locked and without a helper", async (t) => {
  const page = await t.open("/passkey");
  await page.focus("[name=email]");
  await (await frame(page)).getByText("Sign in with a passkey").waitFor({ timeout: 3000 });
}, { helper: false });
test("passkey row shows while locked", async (t) => {
  const page = await t.open("/passkey");
  await page.focus("[name=email]");
  await (await frame(page)).getByText("Sign in with a passkey").waitFor({ timeout: 3000 });
});
test("an already cancelled passkey request is rejected at once", async (t) => {
  const page = await t.open("/aborted");
  assert.equal(await until(() => page.evaluate(() => (window.r === "pending" ? null : window.r)), "rejection", 2000), "AbortError");
});
test("popup: generator keys work, and the code screen says what to do", async (t) => {
  const pop = await t.ctx.newPage();
  await pop.goto(`chrome-extension://${ID}/src/popup/popup.html`);
  await pop.getByText("Your Mac is showing a 6-digit code").waitFor({ timeout: 5000 });
  await pop.reload();
  await pop.locator(".pin-box").first().waitFor();
  await pop.getByText("Your Mac is showing a 6-digit code").waitFor({ timeout: 2000 });
  await t.ctx.grantPermissions(["clipboard-read", "clipboard-write"]);
  await pop.keyboard.press("Control+g");
  const pw = (await pop.locator(".pw").innerText()).trim();
  await pop.keyboard.press("Control+c");
  await pop.getByText(/Copied/).waitFor({ timeout: 2000 });
  assert.equal(await pop.evaluate(() => navigator.clipboard.readText()), pw);
});
test("a password changed on www clears the old warning for the same login", async (t) => {
  await t.set({ breachCheck: false });
  await t.pair();
  await t.rpc("healthCheckSite", { hostname: "localhost" });
  const before = (await t.local("health")).health;
  assert.ok(before["localhost|bob"].weak);
  // As if an older version had recorded it under the page's own host.
  await t.ext.evaluate((h) => { h["www.localhost|bob"] = { ...h["localhost|bob"], hostname: "www.localhost" }; return chrome.storage.local.set({ health: h }); }, before);
  await t.rpc("healthCheckSite", { hostname: "localhost" });
  assert.deepEqual(Object.keys((await t.local("health")).health).filter((k) => k.endsWith("|bob")), ["localhost|bob"]);
});
test("security: a page that hides the list can't get a click through", async (t) => {
  await t.pair();
  const page = await t.open("/login");
  await page.focus("[name=email]");
  const row = (await frame(page)).locator(".row", { hasText: "bob" });
  await row.waitFor();
  await page.evaluate(() => document.querySelector("keyhitch-inline").style.setProperty("opacity", "0.01", "important"));
  await pause(900);
  await row.click();
  await pause(500);
  assert.equal(await page.inputValue("[name=pw]"), "");
});
test("security: a page can't pick a login with faked key presses", async (t) => {
  await t.pair();
  const page = await t.open("/login");
  await page.focus("[name=email]");
  await (await frame(page)).locator(".row").first().waitFor();
  await pause(700);
  await page.evaluate(() => { for (const key of ["ArrowDown", "Enter"]) document.querySelector("[name=email]").dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, composed: true })); });
  await pause(500);
  assert.equal(await page.inputValue("[name=pw]"), "");
});
test("unlocking from the list, then filling", async (t) => {
  const page = await t.open("/login");
  await page.focus("[name=email]");
  const f = await frame(page);
  await f.getByRole("button", { name: "Unlock to fill" }).waitFor();
  await pause(700);
  await f.getByRole("button", { name: "Unlock to fill" }).click();
  await f.getByText("Your Mac is showing").waitFor();
  await f.locator(".pin-box").first().click();
  await page.keyboard.type(readFileSync(`${t.dir}/pin`, "utf8"));
  await pick(page, "bob");
  assert.equal(await until(() => page.inputValue("[name=pw]"), "password"), "hunter2");
});
test("popup fill reaches the page and refuses another site", async (t) => {
  await t.pair();
  const page = await t.open("/login");
  const tabId = await t.ext.evaluate(async (u) => (await chrome.tabs.query({})).find((x) => x.url === u).id, page.url());
  const login = { username: "bob", sites: ["localhost"] };
  await assert.rejects(t.rpc("fill", { tabId, hostname: "example.com", login }), /page changed/);
  await t.rpc("fill", { tabId, hostname: "localhost", login });
  assert.equal(await page.inputValue("[name=pw]"), "hunter2");
  await page.click("button");
  await pause(800);
  assert.ok(!page.frames().some((x) => x.url().includes("save.html")), "no save prompt for a filled login");
});
test("saving without asking still asks when the account is a guess", async (t) => {
  await t.pair();
  await t.set({ saveWithoutAsking: true });
  const page = await t.open("/login");
  await page.fill("[name=email]", "auto@example.com");
  await page.fill("[name=pw]", "Sup3r-secret-x");
  await page.click("button");
  await until(() => t.saved().length === 1, "automatic save");
  const p2 = await t.open("/change");
  await p2.fill("[name=a]", "hunter2");
  await p2.fill("[name=b]", "Brand-new-77x");
  await p2.fill("[name=c]", "Brand-new-77x");
  await p2.click("button");
  await (await frame(p2, "save")).locator("button.primary").waitFor();
  assert.equal(t.saved().length, 1);
});
test("settings, setup and legal pages load without errors", async (t) => {
  for (const p of ["options/options.html", "setup/setup.html", "legal/legal.html", "popup/popup.html"]) {
    const page = await t.ctx.newPage(), errs = [];
    page.on("pageerror", (e) => errs.push(e.message));
    page.on("console", (m) => m.type() === "error" && errs.push(m.text()));
    await page.goto(`chrome-extension://${ID}/src/${p}`);
    await pause(800);
    assert.deepEqual(errs, [], p);
    await page.close();
  }
});

let failed = 0;
const only = process.argv[2];
for (const { name, fn, opts } of tests) {
  if (only && !name.includes(only)) continue;
  const t = await launch(opts);
  try { await fn(t); console.log("ok    ", name); }
  catch (e) { failed++; console.log("FAILED", name, "\n       ", e.message.split("\n").slice(0, 4).join(" | ")); }
  await t.close();
}
server.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
