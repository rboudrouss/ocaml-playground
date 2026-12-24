import { createRequire } from "node:module";
import { join } from "node:path";

const dir = process.env.PLAYWRIGHT_DIR ?? join(process.env.HOME, "tools/pw");
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(dir, "browsers");
const { chromium } = createRequire(join(dir, "package.json"))("playwright");
const url = process.argv[2] ?? "http://127.0.0.1:5190/";

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
await page.addInitScript(() => {
  const Module = WebAssembly.Module;
  WebAssembly.Module = function (bytes) {
    const b = new Uint8Array(bytes);
    if (b.length === 13 && b[8] === 5 && b[11] === 4) throw new WebAssembly.CompileError("Memory64 is not enabled");
    return new Module(bytes);
  };
});
page.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
page.on("console", (m) => { if (m.type() === "error") console.log(`[console] ${m.text()}`); });
const t0 = Date.now();
const step = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
const term = () => page.evaluate(() => document.querySelector(".xterm-rows")?.textContent ?? "");
const waitTerm = (s, timeout = 300000) => page.waitForFunction((s) => (document.querySelector(".xterm-rows")?.textContent ?? "").includes(s), s, { timeout });
const waitOut = (s, timeout = 300000) => page.waitForFunction((s) => (document.querySelector(".output")?.textContent ?? "").includes(s), s, { timeout });
const typeTerm = async (s) => { await page.click(".terminal"); await page.keyboard.type(s); await page.keyboard.press("Enter"); };

try {
  await page.goto(url);
  await page.waitForSelector(".repl .cm-content", { timeout: 300000 });
  await page.click(".repl-prompt textarea");
  await page.keyboard.type("max_int");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => (document.querySelector(".repl-blocks")?.textContent ?? "").includes("- : int = 1073741823"), null, { timeout: 120000 });
  step("without memory64, the REPL runs on the wasm32 programs");

  await page.goto(new URL("?project", url).href);
  await page.waitForSelector(".app", { timeout: 300000 });
  await page.click(".topbar button:has-text(\"Build\")");
  await waitOut("Build succeeded");
  await page.click(".topbar button:has-text(\"Run\")");
  await waitTerm("Hello, world!");
  await typeTerm("Camel");
  await waitTerm("Hello, Camel!");
  step("dune project built and run");

  await typeTerm(`printf '#include <stdio.h>\\nint main(void) { printf("C=%%d,%%d\\\\n", 6 * 7, (int)sizeof(void *)); return 0; }\\n' > /tmp/h.c && cc /tmp/h.c -o /tmp/h && /tmp/h`);
  await waitTerm("C=42,4");
  step("C program built and run, 32-bit pointers");

  await typeTerm("mkdir -p /work/cs/lib /work/cs/bin && cd /work/cs && echo '(lang dune 3.0)' > dune-project");
  await typeTerm("echo '(library (name cs) (foreign_stubs (language c) (names stubs)))' > lib/dune");
  await typeTerm(`printf '#include <caml/mlvalues.h>\\nvalue cs_twice(value x) { return Val_long(2 * Long_val(x)); }\\n' > lib/stubs.c`);
  await typeTerm(`echo 'external twice : int -> int = "cs_twice"' > lib/cs.ml`);
  await typeTerm("echo '(executable (name main) (libraries cs))' > bin/dune");
  await typeTerm(`echo 'let () = Printf.printf "STUB=%d\\n" (Cs.twice 21)' > bin/main.ml`);
  await typeTerm("dune build 2>&1 && dune exec ./bin/main.exe");
  await waitTerm("STUB=42");
  step("dune library with C stubs");

  await typeTerm("opam update && opam install zarith");
  await waitTerm("installed zarith", 900000);
  await typeTerm(`cd /tmp && echo 'let () = print_endline ("Z=" ^ Z.to_string (Z.pow (Z.of_int 2) 100))' > big.ml && ocamlfind ocamlc -package zarith -linkpkg big.ml -o big && ./big`);
  await waitTerm("Z=1267650600228229401496703205376");
  step("zarith installed and used, with gmp");
} catch (e) {
  console.log("FAILED", e.message);
  console.log("terminal:", (await term()).slice(-2000));
  if (process.env.E2E_SHOTS) await page.screenshot({ path: join(process.env.E2E_SHOTS, "compat-failed.png") }).catch(() => {});
} finally {
  await browser.close();
}
