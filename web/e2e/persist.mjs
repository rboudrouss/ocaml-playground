import { createRequire } from "node:module";
import { join } from "node:path";

const dir = process.env.PLAYWRIGHT_DIR ?? join(process.env.HOME, "tools/pw");
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(dir, "browsers");
const { chromium } = createRequire(join(dir, "package.json"))("playwright");
const url = process.argv[2] ?? "http://127.0.0.1:5190/";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
const t0 = Date.now();
const step = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
const term = () => page.evaluate(() => document.querySelector(".xterm-rows")?.textContent ?? "");
const waitTerm = (s, timeout = 120000) => page.waitForFunction((s) => (document.querySelector(".xterm-rows")?.textContent ?? "").includes(s), s, { timeout });
const typeTerm = async (s) => { await page.click(".terminal"); await page.keyboard.type(s); await page.keyboard.press("Enter"); };

try {
  await page.goto(new URL("?project", url).href);
  await page.waitForSelector(".app", { timeout: 300000 });
  await typeTerm("opam update && opam install either");
  await waitTerm("installed either", 600000);
  step("either installed");
  await page.click(".cm-content");
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\nlet persisted = 1\n");
  await page.keyboard.press("Control+s");
  await typeTerm("echo kept > /work/note.txt");
  await page.waitForTimeout(3000);
  await page.reload();
  await page.waitForSelector(".app", { timeout: 300000 });
  step("reloaded");
  await page.click(".tree-row:has-text('main.ml')");
  await page.waitForFunction(() => document.querySelector(".cm-content")?.textContent?.includes("let persisted = 1"), null, { timeout: 20000 });
  step("main.ml kept");
  await typeTerm("cat /work/note.txt; opam list; opam show either | head -3");
  await waitTerm("kept");
  await page.waitForFunction(() => /either\s+\d/.test(document.querySelector(".xterm-rows")?.textContent ?? ""), null, { timeout: 60000 });
  step("installed package and index kept");
} catch (e) {
  console.log("FAILED", e.message);
  console.log("terminal:", (await term()).slice(-1500));
  if (process.env.E2E_SHOTS) await page.screenshot({ path: join(process.env.E2E_SHOTS, "persist-failed.png") }).catch(() => {});
} finally {
  await browser.close();
}
