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
const waitTerm = (s, timeout = 300000) => page.waitForFunction((s) => (document.querySelector(".xterm-rows")?.textContent ?? "").includes(s), s, { timeout });
const typeTerm = async (s) => { await page.click(".terminal"); await page.keyboard.type(s); await page.keyboard.press("Enter"); };

try {
  await page.goto(new URL("?project", url).href);
  await page.waitForSelector(".app", { timeout: 300000 });
  await typeTerm(`printf '#include <stdio.h>\\nint main(void) { printf("C=%%d\\\\n", 6 * 7); return 0; }\\n' > /tmp/h.c && cc /tmp/h.c -o /tmp/h && /tmp/h`);
  await waitTerm("C=42");
  step("C program built and run");
  await typeTerm("mkdir -p /work/cs/lib /work/cs/bin && cd /work/cs && echo '(lang dune 3.0)' > dune-project");
  await typeTerm("echo '(library (name cs) (foreign_stubs (language c) (names stubs)))' > lib/dune");
  await typeTerm(`printf '#include <caml/mlvalues.h>\\nvalue cs_twice(value x) { return Val_long(2 * Long_val(x)); }\\n' > lib/stubs.c`);
  await typeTerm(`echo 'external twice : int -> int = "cs_twice"' > lib/cs.ml`);
  await typeTerm("echo '(executable (name main) (libraries cs))' > bin/dune");
  await typeTerm(`echo 'let () = Printf.printf "STUB=%d\\n" (Cs.twice 21)' > bin/main.ml`);
  await typeTerm("dune build 2>&1 && dune exec ./bin/main.exe");
  await waitTerm("STUB=42");
  step("dune library with C stubs");
} catch (e) {
  console.log("FAILED", e.message);
  console.log("terminal:", (await term()).slice(-2000));
} finally {
  await browser.close();
}
