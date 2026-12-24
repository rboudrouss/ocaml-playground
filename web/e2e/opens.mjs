import { createRequire } from "node:module";
import { join } from "node:path";

const dir = process.env.PLAYWRIGHT_DIR ?? join(process.env.HOME, "tools/pw");
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(dir, "browsers");
const { chromium } = createRequire(join(dir, "package.json"))("playwright");
const url = process.argv[2] ?? "http://127.0.0.1:5190/";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
page.on("console", (m) => { if (m.type() === "error") console.log(`[console] ${m.text()}`); });
const t0 = Date.now();

try {
  const r = await page.goto(new URL("?project", url).href);
  if (!r?.ok()) throw new Error(`the page answered ${r?.status()}`);
  await page.waitForSelector(".app", { timeout: 300000 });
  console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s the IDE opens`);
} catch (e) {
  console.log("FAILED", e.message);
  console.log("title:", await page.title().catch(() => ""));
  console.log("page:", (await page.evaluate(() => document.body?.innerText ?? "").catch(() => "")).slice(0, 500));
} finally {
  await browser.close();
}
