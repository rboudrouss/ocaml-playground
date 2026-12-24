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
  await typeTerm("cd /work/hello && printf '(executable (name main) (libraries fmt cmdliner))\\n' > bin/dune");
  await typeTerm(`echo 'let () = exit (Cmdliner.Cmd.eval (Cmdliner.Cmd.v (Cmdliner.Cmd.info "m") Cmdliner.Term.(const (fun () -> Fmt.pr "%a@." Fmt.(list ~sep:(any "+") int) [1; 2; 3]) $ const ())))' > bin/main.ml`);
  await typeTerm("dune build 2>/dev/null; echo BUI\"\"LT");
  await waitTerm("BUILT", 300000);
  await page.click(".tree-row:has-text('main.ml')");
  await page.waitForSelector(".cm-lintRange-error", { timeout: 120000 });
  step("the missing libraries are reported");
  await typeTerm("opam update > /dev/null && opam install fmt cmdliner 2>&1 | grep -c installed | sed 's/^/INSTALLED=/'");
  await page.waitForFunction(() => /INSTALLED=\d/.test(document.querySelector(".xterm-rows")?.textContent ?? ""), null, { timeout: 900000 });
  step("installed: " + (await term()).match(/INSTALLED=\d+/)[0]);
  await page.waitForFunction(() => !document.querySelector(".cm-lintRange-error"), null, { timeout: 300000 });
  step("the error goes once they are installed");
  await typeTerm("dune build 2>&1 && ./_build/default/bin/main.exe");
  await waitTerm("1+2+3", 300000);
  step("fmt and cmdliner used");

  await page.click(".topbar button:has-text('REPL')");
  await page.waitForSelector(".chip:has-text('cmdliner')", { timeout: 60000 });
  await page.waitForSelector(".chip:has-text('fmt')", { timeout: 20000 });
  step("the installed packages are libraries of the REPL");
  await page.click(".activity span[title='Packages']");
  await page.click(".pkg-row:has(.pkg-name:text-is('fmt'))");
  await page.click(".pkg-detail button:has-text('Remove')");
  await page.waitForSelector(".pkg-row:has(.pkg-name:text-is('fmt'))", { state: "detached", timeout: 60000 });
  await page.waitForSelector(".chip:has-text('fmt')", { state: "detached", timeout: 20000 });
  if (!(await page.$(".chip:has-text('cmdliner')"))) throw new Error("cmdliner left the REPL with fmt");
  step("a package removed leaves the REPL");
} catch (e) {
  console.log("FAILED", e.message);
  console.log("terminal:", (await term()).slice(-2000));
} finally {
  await browser.close();
}
