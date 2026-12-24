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
const waitTerm = (s, timeout = 120000) => page.waitForFunction((s) => (document.querySelector(".xterm-rows")?.textContent ?? "").includes(s), s, { timeout });
const waitOut = (s, timeout = 300000) => page.waitForFunction((s) => (document.querySelector(".output")?.textContent ?? "").includes(s), s, { timeout });
const typeTerm = async (s) => { await page.click(".terminal"); await page.keyboard.type(s); await page.keyboard.press("Enter"); };

try {
  await page.goto(new URL("?project", url).href);
  await page.waitForSelector(".app", { timeout: 300000 });
  step("ready");
  await page.click(".topbar button:has-text(\"Build\")");
  await waitOut("Build succeeded");
  step("built");
  await page.click(".topbar button:has-text(\"Run\")");
  await waitTerm("Hello, world!");
  await typeTerm("Camel");
  await waitTerm("Hello, Camel!");
  step("ran");
  await typeTerm("make --version | head -1; echo tool-x | sed s/x/sed/; awk 'BEGIN { print \"tool-\" \"awk\" }'; echo grep-ok | grep -c ok | tr 1 Y");
  await waitTerm("tool-sed");
  await waitTerm("tool-awk");
  await waitTerm("GNU Make");
  await waitTerm("Y");
  step("tools");
  await typeTerm("opam update");
  await waitTerm("Updated the package index", 300000);
  step("index");
  await typeTerm("opam install yojson");
  await waitTerm("installed yojson", 600000);
  step("yojson installed");
  await typeTerm("cd /work/hello && printf '(executable (name main) (libraries hello yojson))\\n' > bin/dune");
  await typeTerm(`echo 'let () = print_endline (Yojson.Safe.to_string (Yojson.Safe.from_string "[1, \\"two\\"]"))' > bin/main.ml`);
  await page.waitForFunction(() => document.querySelector(".cm-content")?.textContent?.includes("Yojson"), null, { timeout: 20000 });
  await page.click(".topbar button:has-text(\"Build\")");
  await page.waitForFunction(() => (document.querySelector(".output")?.textContent ?? "").split("Build succeeded").length > 3, null, { timeout: 120000 });
  await page.click(".bottom-tabs span:has-text(\"TERMINAL\")");
  await typeTerm("./_build/default/bin/main.exe");
  await waitTerm('[1,"two"]');
  step("yojson used");
  await page.click(".tree-row:has-text('hello.ml')");
  await page.waitForFunction(() => document.querySelector(".cm-content")?.textContent?.includes("let greet"), null, { timeout: 20000 });
  await page.click(".cm-content");
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\nlet broken : int = \"no\"\n");
  await page.click(".topbar button:has-text(\"Build\")");
  await page.waitForSelector(".cm-lintRange", { timeout: 120000 });
  step("diagnostic: " + (await page.textContent(".problem pre")));
} catch (e) {
  console.log("FAILED", e.message);
  console.log("terminal:", (await term()).slice(-1500));
  console.log("output:", (await page.textContent(".output", { timeout: 1000 }).catch(() => ""))?.slice(-1500));
  console.log("lsp:", await page.textContent(".topbar", { timeout: 1000 }).catch(() => ""));
  if (process.env.E2E_SHOTS) await page.screenshot({ path: join(process.env.E2E_SHOTS, "smoke-failed.png") }).catch(() => {});
} finally {
  await browser.close();
}
