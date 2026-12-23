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
const step = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
const term = () => page.evaluate(() => document.querySelector(".xterm-rows")?.textContent ?? "");
const count = (s) => page.evaluate((s) => (document.querySelector(".xterm-rows")?.textContent ?? "").split(s).length - 1, s);
const waitTerm = (s, n = 1, timeout = 120000) =>
  page.waitForFunction(([s, n]) => (document.querySelector(".xterm-rows")?.textContent ?? "").split(s).length > n, [s, n], { timeout });
const typeTerm = async (s) => { await page.click(".terminal"); await page.keyboard.type(s); await page.keyboard.press("Enter"); };

try {
  await page.goto(new URL("?project", url).href);
  await page.waitForSelector(".app", { timeout: 300000 });
  step("ready");
  await page.click(".topbar button:has-text(\"Toplevel\")");
  await waitTerm("OCaml version");
  await typeTerm('Hello.greet "camel";;');
  await waitTerm('"Hello, camel!"');
  step("the project's library in the toplevel");

  await typeTerm("let rec loop () = loop ();;");
  await typeTerm("loop ();;");
  await page.waitForTimeout(1500);
  await page.keyboard.press("Control+C");
  await waitTerm("Interrupted.", 1, 20000);
  await typeTerm("1 + 41;;");
  await waitTerm("- : int = 42");
  step("Ctrl-C interrupts a loop");

  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await waitTerm("- : int = 42", 2);
  step("history");

  await page.click(".tree-row:has-text('hello.ml')");
  await page.click(".cm-content");
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Shift+Enter");
  await waitTerm("val greet : string -> string = <fun>");
  step("Shift+Enter sends the selection");

  await page.click(".terminal");
  await page.keyboard.press("Control+D");
  await typeTerm("echo back-in-sh");
  await waitTerm("back-in-sh", 1, 30000);
  step("Ctrl-D leaves the toplevel");

  const long = "a".repeat(200);
  await page.keyboard.type(`echo ${long}b`);
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Enter");
  await page.waitForFunction((s) => (document.querySelector(".xterm-rows")?.textContent ?? "").replaceAll(" ", "").includes(s), `${"a".repeat(199)}b$`, { timeout: 20000 });
  step("editing a line longer than the terminal");

  const before = await count("OCaml version");
  await page.click(".topbar button:has-text(\"Toplevel\")");
  await waitTerm("OCaml version", before);
  await page.click(".topbar button:has-text(\"Run\")");
  await waitTerm("Hello, world!", 0, 300000);
  step("Run leaves the toplevel");
} catch (e) {
  console.log("FAILED", e.message);
  console.log("terminal:", (await term()).slice(-1500));
  if (process.env.E2E_SHOTS) await page.screenshot({ path: join(process.env.E2E_SHOTS, "toplevel-failed.png") }).catch(() => {});
} finally {
  await browser.close();
}
