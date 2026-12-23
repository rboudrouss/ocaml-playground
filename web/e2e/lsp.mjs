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
try {
  await page.goto(new URL("?project", url).href);
  await page.waitForSelector(".app", { timeout: 300000 });
  await page.waitForSelector(".lsp-state.ready", { timeout: 300000 });
  step("ocaml-lsp ready");
  await page.waitForSelector(".cm-content");
  const line = page.locator(".cm-line", { hasText: "Hello.greet \"world\"" });
  const box = await line.boundingBox();
  const text = await line.textContent();
  const at = text.indexOf("greet") + 2;
  await page.mouse.move(box.x + 4 + at * 7.8, box.y + box.height / 2);
  await page.waitForSelector(".cm-tooltip pre.hover", { timeout: 60000 });
  step("hover: " + (await page.textContent(".cm-tooltip pre.hover")));
  await page.click(".cm-content");
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\nlet n : int = List.");
  await page.waitForSelector(".cm-tooltip-autocomplete", { timeout: 60000 });
  step("completion: " + (await page.locator(".cm-tooltip-autocomplete li").allTextContents()).slice(0, 5).join(" "));
  await page.keyboard.press("Escape");
  await page.click(".bottom-tabs span:has-text('PROBLEMS')");
  await page.click(".cm-content");
  await page.keyboard.press("Control+End");
  await page.keyboard.type("length \"s\"");
  const typed = Date.now();
  await page.waitForSelector(".cm-lintRange-error", { timeout: 60000 });
  step(`lint range after ${Date.now() - typed} ms`);
  await page.waitForSelector(".problem", { timeout: 60000 });
  step("live diagnostic: " + (await page.locator(".problem pre").first().textContent()));
  await page.keyboard.down("Control");
  await page.mouse.click(box.x + 4 + at * 7.8, box.y + box.height / 2);
  await page.keyboard.up("Control");
  await page.waitForSelector(".tab.active:has-text('hello.ml')", { timeout: 60000 });
  step("definition: " + (await page.textContent(".tab.active")));
} catch (e) {
  console.log("FAILED", e.message);
} finally {
  await page.screenshot({ path: process.env.SCREENSHOT ?? "/tmp/claude-1000/-home-rboudrouss-ocaml-emcc/12c5e6d8-78ec-44de-ac22-b75020a72311/scratchpad/lsp.png" });
  await browser.close();
}
