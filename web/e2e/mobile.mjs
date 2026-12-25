import { createRequire } from "node:module";
import { join } from "node:path";

const dir = process.env.PLAYWRIGHT_DIR ?? join(process.env.HOME, "tools/pw");
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(dir, "browsers");
const { chromium, devices } = createRequire(join(dir, "package.json"))("playwright");
const url = process.argv[2] ?? "http://127.0.0.1:5190/";

const browser = await chromium.launch();
const context = await browser.newContext({ ...devices["Pixel 7"] });
const page = await context.newPage();
page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
page.on("console", (m) => { if (m.type() === "error") console.log(`[console] ${m.text()}`); });
const t0 = Date.now();
const step = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
const width = devices["Pixel 7"].viewport.width;
const keyboard = async (open) => {
  await page.setViewportSize({ width, height: open ? 480 : devices["Pixel 7"].viewport.height });
  await page.waitForTimeout(300);
};

try {
  await page.goto(new URL("?temp&repl", url).href);
  await page.waitForSelector(".app.mobile .repl.stacked .cm-content", { timeout: 300000 });
  step("ready");
  await page.tap(".topbar button:has-text('Run')");
  await page.waitForFunction(() => (document.querySelector(".repl-blocks")?.textContent ?? "").includes("val squares"), null, { timeout: 120000 });
  step("ran the REPL");

  await page.tap(".repl .cm-line >> nth=1");
  await keyboard(true);
  await page.waitForSelector(".keybar", { timeout: 5000 });
  if (await page.isVisible(".repl-right")) throw new Error("the results stay shown over the keyboard");
  if (await page.isVisible(".dock")) throw new Error("the dock stays shown over the keyboard");
  await page.tap(".keybar button[title='->']");
  const line = await page.textContent(".repl .cm-line >> nth=1");
  if (!line.includes("->")) throw new Error(`the key bar typed nothing: ${line}`);
  await page.evaluate(() => document.activeElement.blur());
  await keyboard(false);
  await page.waitForSelector(".dock", { timeout: 5000 });
  step("editor key bar");

  if (!(await page.$(".repl .cm-content.cm-lineWrapping"))) throw new Error("long lines do not wrap on a phone");
  step("long lines wrap");

  await page.tap(".libbar .chip.add");
  const pick = page.locator(".libpick input");
  if ((await pick.getAttribute("autocapitalize")) !== "none") throw new Error("the library field capitalizes");
  await page.waitForSelector(".libpick-list", { timeout: 5000 });
  const shown = await page.evaluate(() => {
    const r = document.querySelector(".libpick-list").getBoundingClientRect();
    return !!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest(".libpick-list");
  });
  if (!shown) throw new Error("the library suggestions are hidden");
  await pick.fill("yoj");
  await page.waitForSelector(".libpick-list > div:has-text('yojson')", { timeout: 180000 });
  await page.evaluate(() => document.activeElement.blur());
  await page.waitForSelector(".libpick", { state: "detached", timeout: 5000 });
  step("library suggestions");

  await page.tap(".dock button:has-text('Packages')");
  await page.waitForSelector(".sheet .side-panel", { timeout: 5000 });
  await page.tap(".sheet-back", { position: { x: 20, y: 20 } });
  await page.waitForSelector(".sheet", { state: "detached", timeout: 5000 });
  step("packages sheet");

  if (await page.locator(".modes").count()) throw new Error("the mode switch is shown on a phone");
  await page.goto(new URL("?temp&project", url).href);
  await page.waitForSelector(".app.mobile .repl.stacked .cm-content", { timeout: 300000 });
  await page.waitForSelector(".notice:has-text('only the REPL')", { timeout: 20000 });
  if (await page.isVisible(".center")) throw new Error("a project is shown on a phone");
  step("a project link opens the REPL");
} catch (e) {
  console.log("FAILED", e.message);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: join(process.env.E2E_SHOTS, "mobile-failed.png") }).catch(() => {});
} finally {
  await browser.close();
}
