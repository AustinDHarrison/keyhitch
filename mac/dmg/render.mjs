// Draws background.html to background.png and background@2x.png, which are committed so that the
// release build needs no browser. Needs Playwright: node mac/dmg/render.mjs
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const file = (name) => fileURLToPath(new URL(name, import.meta.url));

const browser = await chromium.launch();
for (const [scale, name] of [[1, "background.png"], [2, "background@2x.png"]]) {
  const page = await browser.newPage({ viewport: { width: 660, height: 440 }, deviceScaleFactor: scale });
  await page.goto(new URL("background.html", import.meta.url).href);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: file(name) });
  await page.close();
}
await browser.close();
