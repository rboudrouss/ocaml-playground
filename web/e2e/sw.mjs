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
const t0 = Date.now();
const step = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
const repl = async () => {
  await page.waitForSelector(".repl .cm-content", { timeout: 300000 });
  await page.waitForFunction(() => [...document.querySelectorAll(".cm-inline-result")].some((e) => e.textContent.includes("val sum : int = 285")), null, { timeout: 120000 });
};
const programs = () => page.evaluate(async () => {
  const cache = await caches.open("ocaml-playground");
  return (await cache.keys()).map((r) => /\/ow-program\/([^?]+)/.exec(r.url)?.[1]).filter(Boolean);
});

try {
  await page.goto(new URL("?repl", url).href);
  await repl();
  const registered = await page.evaluate(() => navigator.serviceWorker?.getRegistration().then((r) => !!r));
  if (!registered) {
    step("no service worker here (dev server): skipped");
  } else {
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 60000 });
    step("first visit, the service worker controls the page");
    await page.waitForSelector(".lsp-state.ready", { timeout: 300000 });
    await page.reload();
    await repl();
    await page.waitForSelector(".lsp-state.ready", { timeout: 300000 });
    const kept = await programs();
    if (!kept.includes("wasm/ocamlrun.wasm")) throw new Error(`ocamlrun not kept: ${kept.join(" ")}`);
    step(`second visit, programs kept: ${kept.length}`);
    await context.setOffline(true);
    await page.reload();
    await repl();
    step("offline, the page and the REPL work");
  }
} catch (e) {
  console.log("FAILED", e.message);
  if (process.env.E2E_SHOTS) await page.screenshot({ path: join(process.env.E2E_SHOTS, "sw-failed.png") }).catch(() => {});
} finally {
  await browser.close();
}
