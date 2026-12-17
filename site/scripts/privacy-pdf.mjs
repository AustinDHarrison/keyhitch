// Builds public/privacy.pdf from public/privacy.html, so the PDF always says what the page says.
// Run after any change to the policy: npm run pdf  (needs Playwright with Chromium: npm i -g playwright && npx playwright install chromium)
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const pub = fileURLToPath(new URL("../public/", import.meta.url));
const SITE = "https://usepassbridge.com";
const src = await readFile(pub + "privacy.html", "utf8");

const pick = (re, what) => { const m = src.match(re); if (!m) throw new Error(`privacy.html: couldn't find ${what}`); return m[1].trim(); };
const title = pick(/<h1[^>]*>([\s\S]*?)<\/h1>/, "the h1");
const lead = pick(/<p class="lead">([\s\S]*?)<\/p>/, "the lead");
const stamp = pick(/<p class="stamp">([\s\S]*?)<\/p>/, "the stamp");
const version = pick(/Version ([\d.]+)/, "the version");
const effective = pick(/Effective ([^·<]+)/, "the effective date");
const toc = pick(/<nav class="toc"[^>]*>([\s\S]*?)<\/nav>/, "the contents");
// Site links become absolute so they work from a downloaded file; in-page #anchors stay as PDF links.
const doc = pick(/<article class="doc">([\s\S]*?)<\/article>/, "the policy text")
  .replace(/href="\/(?!\/)/g, `href="${SITE}/`);

const css = await readFile(fileURLToPath(new URL("privacy-pdf.css", import.meta.url)), "utf8");
// Fonts go in as data URLs: a page set with setContent can't load file:// fonts. Plex Sans uses static cuts
// (scripts/fonts, made from the site's variable font) because Chromium embeds a variable font as blurry Type 3 glyphs.
const fontData = {};
for (const f of ["archivo-expanded-700.woff2", "plex-mono-500.woff2", "plex-mono-600.woff2"])
  fontData[f] = "data:font/woff2;base64," + (await readFile(pub + "fonts/" + f)).toString("base64");
for (const w of [400, 500, 600])
  fontData[w] = "data:font/woff2;base64," + (await readFile(fileURLToPath(new URL(`fonts/plex-sans-${w}.woff2`, import.meta.url)))).toString("base64");
const font = (f) => fontData[f];
const mark = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M2 5h20v15h-5.5v-3.5a4.5 4.5 0 0 0-9 0V20H2z"/></svg>`;

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8" />
<title>Passbridge privacy policy, version ${version}</title>
<meta name="author" content="Passbridge" />
<style>
@font-face { font-family: "Archivo Expanded"; src: url("${font("archivo-expanded-700.woff2")}"); font-weight: 700; font-stretch: 125%; }
@font-face { font-family: "IBM Plex Sans"; src: url("${font(400)}"); font-weight: 400; }
@font-face { font-family: "IBM Plex Sans"; src: url("${font(500)}"); font-weight: 500; }
@font-face { font-family: "IBM Plex Sans"; src: url("${font(600)}"); font-weight: 600; }
@font-face { font-family: "IBM Plex Mono"; src: url("${font("plex-mono-500.woff2")}"); font-weight: 500; }
@font-face { font-family: "IBM Plex Mono"; src: url("${font("plex-mono-600.woff2")}"); font-weight: 600; }
${css}
</style></head><body>
<section class="cover">
  <div class="band">
    <div class="brand">${mark}<span>Passbridge</span></div>
    <p class="eyebrow">Privacy policy</p>
    <h1>${title}</h1>
    <p class="lead">${lead}</p>
  </div>
  <div class="meta">
    <dl>
      <div><dt>Version</dt><dd>${version}</dd></div>
      <div><dt>Effective</dt><dd>${effective.trim()}</dd></div>
      <div><dt>Latest version</dt><dd><a href="${SITE}/privacy">usepassbridge.com/privacy</a></dd></div>
      <div><dt>Contact</dt><dd><a href="mailto:privacy@usepassbridge.com">privacy@usepassbridge.com</a></dd></div>
    </dl>
    <nav class="toc"><p class="eyebrow">Contents</p>${toc}</nav>
  </div>
</section>
<article class="doc">${doc}</article>
<p class="end">${stamp} · ${SITE}/privacy</p>
</body></html>`;

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = await import("playwright")); } catch { ({ chromium } = require(require.resolve("playwright", { paths: [process.execPath + "/../../lib/node_modules"] }))); }
const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html, { waitUntil: "load" });
await page.evaluate(() => document.fonts.ready);
const missing = await page.evaluate(() => ["700 10px 'Archivo Expanded'", "10px 'IBM Plex Sans'", "500 10px 'IBM Plex Mono'"].filter((f) => !document.fonts.check(f)));
if (missing.length) throw new Error("fonts didn't load: " + missing.join(", "));
const foot = `<style>@font-face { font-family: "IBM Plex Mono"; src: url("${font("plex-mono-500.woff2")}"); font-weight: 500; }</style><div style="width:100%;padding:0 18mm;display:flex;justify-content:space-between;font:500 7.5px 'IBM Plex Mono',monospace;letter-spacing:.06em;color:#585B51;text-transform:uppercase">
  <span>Passbridge · Privacy policy · v${version}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`;
const pdf = await page.pdf({ format: "A4", printBackground: true, displayHeaderFooter: true, headerTemplate: "<span></span>",
  footerTemplate: foot, margin: { top: "16mm", bottom: "18mm", left: "0", right: "0" }, tagged: true, outline: true });
await browser.close();
await writeFile(pub + "privacy.pdf", pdf);

// Keep the download name on the page in step with the version.
const named = src.replace(/download="Passbridge-privacy-policy-v[\d.]+\.pdf"/, `download="Passbridge-privacy-policy-v${version}.pdf"`);
if (named !== src) await writeFile(pub + "privacy.html", named);
console.log(`privacy.pdf: version ${version}, ${(pdf.length / 1024).toFixed(0)} KB`);
