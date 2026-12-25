import { createRequire } from "node:module";
import { join } from "node:path";

const dir = process.env.PLAYWRIGHT_DIR ?? join(process.env.HOME, "tools/pw");
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(dir, "browsers");
const { chromium } = createRequire(join(dir, "package.json"))("playwright");
const url = process.argv[2] ?? "http://127.0.0.1:5190/";

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await context.newPage();
page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
let fetches = 0;
context.on("request", (r) => { if (r.url().endsWith("opam.ocaml.org/index.tar.gz")) fetches++; });
const t0 = Date.now();
const step = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
const openPackages = () => page.click(".activity span[title='Packages']");
const indexed = () => page.waitForFunction(() => /the \d{4,} packages/.test(document.querySelector(".pkg-hint")?.textContent ?? ""), null, { timeout: 180000 });

try {
  await page.goto(new URL("?repl", url).href);
  await page.waitForSelector(".app", { timeout: 300000 });
  await openPackages();
  await page.click(".libbar .chip.add");
  await page.fill(".libpick input", "yoj");
  await indexed();
  await page.waitForSelector(".libpick-list > div:has-text('yojson')", { timeout: 10000 });
  if (fetches !== 1) throw new Error(`the index was fetched ${fetches} times`);
  step("the package index is fetched on its own, once");

  await page.waitForTimeout(5000);
  await page.reload();
  await page.waitForSelector(".app", { timeout: 300000 });
  await indexed();
  await page.waitForSelector(".lsp-state.ready", { timeout: 120000 });
  await page.waitForTimeout(3000);
  if (fetches !== 1) throw new Error("the index was fetched again on reload");
  step("the index is kept on reload");

  const embed = await browser.newContext();
  embed.on("request", (r) => { if (r.url().endsWith("opam.ocaml.org/index.tar.gz")) fetches++; });
  const frame = await embed.newPage();
  await frame.goto(new URL("?embed&repl", url).href);
  await frame.waitForSelector(".lsp-state.ready", { timeout: 300000 });
  await frame.waitForTimeout(5000);
  if (fetches !== 1) throw new Error("an embedded page fetched the index");
  step("an embedded page does not fetch it");
} catch (e) {
  console.log("FAILED", e.message);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: join(process.env.E2E_SHOTS, "index-failed.png") }).catch(() => {});
} finally {
  await browser.close();
}
