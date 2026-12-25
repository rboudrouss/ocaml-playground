import { createRequire } from "node:module";
import { join } from "node:path";

const dir = process.env.PLAYWRIGHT_DIR ?? join(process.env.HOME, "tools/pw");
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(dir, "browsers");
const { chromium } = createRequire(join(dir, "package.json"))("playwright");
const url = process.argv[2] ?? "http://127.0.0.1:5190/";

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
let page = await context.newPage();
const watch = (p) => {
  p.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error") console.log(`[console] ${m.text()}`); });
};
watch(page);
const t0 = Date.now();
const step = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
const results = () => page.evaluate(() => document.querySelector(".repl-blocks")?.textContent ?? "");
const waitResults = (s, timeout = 60000) =>
  page.waitForFunction((s) => (document.querySelector(".repl-blocks")?.textContent ?? "").includes(s), s, { timeout });
const waitInline = (s, timeout = 60000) =>
  page.waitForFunction((s) => [...document.querySelectorAll(".cm-inline-result")].some((e) => e.textContent.includes(s)), s, { timeout });
const setText = async (text) => {
  await page.click(".repl .cm-content");
  await page.keyboard.press("Control+A");
  await page.keyboard.press("Delete");
  await page.keyboard.insertText(text);
};
const prompt = async (code) => {
  await page.click(".repl-prompt textarea");
  await page.keyboard.type(code);
  await page.keyboard.press("Enter");
};

try {
  await page.goto(url);
  await page.waitForSelector(".repl .cm-content", { timeout: 300000 });
  step("ready, in the REPL");
  await waitInline("val sum : int = 285");
  await waitResults("Hello, OCaml!");
  step("the starter file runs on its own, values inline and in the results");

  const wraps = () => page.evaluate(() => document.querySelector(".repl .cm-content").classList.contains("cm-lineWrapping"));
  if (await wraps()) throw new Error("long lines wrap by default");
  await page.click(".repl .cm-content");
  await page.keyboard.press("Alt+z");
  if (!(await wraps())) throw new Error("Alt+Z does not wrap long lines");
  await page.keyboard.press("Alt+z");
  if (await wraps()) throw new Error("Alt+Z does not stop wrapping long lines");
  step("Alt+Z wraps long lines");

  await prompt("sum * 2");
  await waitResults("- : int = 570");
  step("the prompt evaluates in the session of the file");

  await setText('let x = 1\nlet y = x + "a"\nlet z = 3\n');
  await page.keyboard.press("Control+Enter");
  await page.waitForSelector(".repl-result.error", { timeout: 60000 });
  await waitInline("Error");
  if ((await results()).includes("val z")) throw new Error("the run went past the error");
  if (!(await page.$(".cm-lint-marker-error"))) throw new Error("no error marker in the gutter");
  step("an error stops the run and shows in the editor");

  await prompt("let rec loop () = loop () in loop ()");
  await page.waitForSelector(".topbar button:has-text('Stop')", { timeout: 20000 });
  await page.waitForTimeout(1000);
  await page.click(".topbar button:has-text('Stop')");
  await waitResults("Interrupted");
  await prompt("40 + 2");
  await waitResults("- : int = 42");
  step("Stop interrupts a loop and the session goes on");

  await setText('#require "core"\nlet x = 1\n');
  await page.keyboard.press("Control+Enter");
  await waitResults("+ dune build", 300000);
  await page.click(".topbar button:has-text('Stop')");
  await waitResults("Stopped before installing core", 30000);
  await page.waitForSelector(".topbar button:has-text('Run')", { timeout: 10000 });
  if (await page.$(".chip.error")) throw new Error("the stopped library is marked as failed");
  await page.click(".chip:has-text('core') svg:last-child");
  await page.waitForSelector(".chip:has-text('core')", { state: "detached", timeout: 10000 });
  step("Stop stops the installation of a library");

  await setText('#require "yojson"\nlet j = Yojson.Safe.from_string {|{"a": [1, 2]}|}\nlet s = Yojson.Safe.to_string j\n');
  await page.keyboard.press("Control+Enter");
  await page.waitForSelector(".chip:has-text('yojson')", { timeout: 20000 });
  await waitResults("Installed yojson", 600000);
  await waitInline('val s : string = "{\\"a\\":[1,2]}"', 120000);
  step("#require installs and loads a library");

  await page.click(".repl .cm-content");
  await page.keyboard.press("Control+End");
  await page.keyboard.type("let p = Yojson.Safe.pretty_to_string j");
  await page.keyboard.press("Shift+Enter");
  await waitResults('"{ \\"a\\": [ 1, 2 ] }"');
  step("Shift+Enter evaluates the line");

  await page.click(".topbar button:has-text('Share')");
  await page.waitForFunction(() => /[?&]repl/.test(document.querySelector(".share-url textarea")?.value ?? ""), null, { timeout: 30000 });
  const link = await page.$eval(".share-url textarea", (t) => t.value);
  await page.keyboard.press("Escape");
  step("a share link with ?repl");

  await page.click(".topbar button:has-text('Project')");
  await page.waitForSelector(".tabs", { state: "visible" });
  if (await page.isVisible(".repl")) throw new Error("the REPL is still shown in project mode");
  await page.click(".topbar button:has-text('REPL')");
  await page.waitForSelector(".repl", { state: "visible" });
  step("switching modes");

  await page.waitForTimeout(1500);
  await page.reload();
  await page.waitForSelector(".repl .cm-content", { timeout: 300000 });
  await page.waitForFunction(() => document.querySelector(".repl .cm-content").textContent.includes("pretty_to_string"), null, { timeout: 20000 });
  step("the file is kept on reload");

  await setText('#require "ppx_deriving.show"\ntype t = A of int [@@deriving show]\nlet s = show (A 42)\n');
  await page.keyboard.press("Control+Enter");
  await waitResults("Installed ppx_deriving", 1200000);
  await waitInline('val s : Ppx_deriving_runtime.string = "(A 42)"', 300000);
  step("a ppx deriver applies to the file");

  await setText('#require "zarith"\nlet z = Z.pow (Z.of_int 2) 70\nlet q = Q.of_ints 1 3\n');
  await page.keyboard.press("Control+Enter");
  await waitInline("val z : Z.t = 1180591620717411303424", 600000);
  await waitInline("val q : Q.t = 1/3");
  step("the printers of zarith are installed");

  const other = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  page = await other.newPage();
  watch(page);
  await page.goto(link);
  await page.waitForSelector(".repl .cm-content", { timeout: 300000 });
  await waitInline('val s : string = "{\\"a\\":[1,2]}"', 600000);
  step("the link opens the REPL and runs its file with its libraries");

  await page.click(".session .badge");
  await page.click(".popover button:has-text('Make it my REPL file')");
  await page.waitForSelector(".notice:has-text('This is now your REPL file')", { timeout: 300000 });
  await page.waitForFunction(() => document.querySelector(".repl .cm-content")?.textContent.includes("pretty_to_string"), null, { timeout: 60000 });
  if (await page.$(".session .badge")) throw new Error("still from a link after making it the REPL file");
  step("the linked code becomes the REPL file: " + (await page.textContent(".notice")));
  await other.close();
} catch (e) {
  console.log("FAILED", e.message);
  console.log("results:", (await results().catch(() => "")).slice(-1500));
  if (process.env.E2E_SHOTS) await page.screenshot({ path: join(process.env.E2E_SHOTS, "repl-failed.png") }).catch(() => {});
} finally {
  await browser.close();
}
