import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzip, tar } from "../../kernel/tar.mjs";

const dir = process.env.PLAYWRIGHT_DIR ?? join(process.env.HOME, "tools/pw");
process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(dir, "browsers");
const { chromium } = createRequire(join(dir, "package.json"))("playwright");
const url = process.argv[2] ?? "http://127.0.0.1:5190/";

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(url).origin });
const page = await context.newPage();
const watch = (p) => {
  p.on("pageerror", (e) => console.log(`[pageerror] ${e.message}`));
  p.on("dialog", (d) => d.accept());
  p.on("console", (m) => { if (m.type() === "error") console.log(`[console] ${m.text()}`); });
};
watch(page);
const t0 = Date.now();
const step = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s ${s}`);
const ready = (p) => p.waitForSelector(".app", { timeout: 300000 });
const editorText = () => document.querySelector(".cm-content")?.textContent ?? "";
const editorHas = (p, s, timeout = 30000) =>
  p.waitForFunction((s) => (document.querySelector(".cm-content")?.textContent ?? "").includes(s), s, { timeout });
const treeHas = (p, s, timeout = 30000) => p.waitForSelector(`.tree-row:has-text('${s}')`, { timeout });
const tmp = mkdtempSync(join(tmpdir(), "ow-e2e-"));

try {
  await page.goto(new URL("?project", url).href);
  await ready(page);
  await page.evaluate(() => { localStorage.removeItem("ocaml-playground-origins"); });
  step("ready");

  await page.click(".tree-row:has-text('hello.ml')");
  await page.click(".topbar button:has-text('Share')");
  await page.waitForFunction(() => document.querySelector(".share-url textarea")?.value.includes("#files="));
  const projectLink = await page.inputValue(".share-url textarea");
  await page.click(".share-options label:has-text('Its dune project')");
  await page.waitForFunction((l) => ![l, ""].includes(document.querySelector(".share-url textarea")?.value ?? ""), projectLink);
  const fileLink = await page.inputValue(".share-url textarea");
  if (!fileLink.includes("file=hello%2Flib%2Fhello.ml")) throw new Error(`no ?file in ${fileLink}`);
  if (fileLink.length >= projectLink.length) throw new Error("the file's link is not shorter than its project's");
  await page.click(".share-options label:has-text('This file')");
  await page.waitForFunction(() => !(document.querySelector(".share-url textarea")?.value ?? "#files=").includes("#files="));
  const emptyLink = await page.inputValue(".share-url textarea");
  if ((await page.evaluate(() => navigator.clipboard.readText())) !== emptyLink) throw new Error("the link was not copied");
  await page.keyboard.press("Escape");
  step("share links made and copied");

  const temp = await context.newPage();
  watch(temp);
  await temp.goto(projectLink);
  await ready(temp);
  await temp.waitForSelector(".session .badge");
  await editorHas(temp, "let greet who");
  await temp.click(".cm-content");
  await temp.keyboard.press("Control+End");
  await temp.keyboard.type("\n(* from_link *)\n");
  await temp.keyboard.press("Control+s");
  await temp.click(".topbar button:has-text('Build')");
  await temp.waitForFunction(() => (document.querySelector(".output")?.textContent ?? "").includes("Build succeeded"), null, { timeout: 120000 });
  step("temporary session opened, edited and built");

  await page.reload();
  await ready(page);
  await page.click(".tree-row:has-text('hello.ml')");
  await editorHas(page, "let greet who");
  if ((await page.evaluate(`(${editorText})()`)).includes("from_link")) throw new Error("the temporary session wrote the saved files");
  step("saved files untouched");

  await temp.click(".session .badge");
  await temp.click(".popover button:has-text('Add them to my files')");
  await temp.waitForURL((u) => !u.hash && !u.search.includes("file="), { timeout: 30000 });
  await ready(temp);
  await temp.waitForSelector(".notice:has-text('Your copy is in hello_2')");
  await editorHas(temp, "(* from_link *)");
  if (await temp.$(".session .badge")) throw new Error("still temporary after keeping a copy");
  await temp.close();
  step("copy kept in hello_2");

  await page.reload();
  await ready(page);
  await treeHas(page, "hello_2");
  const archive = join(tmp, "arch.tar.gz");
  const enc = new TextEncoder();
  const entries = [
    { path: "arch-1.0/dune-project", type: "file", data: enc.encode("(lang dune 3.0)\n") },
    { path: "arch-1.0/dune", type: "file", data: enc.encode("(executable (name a))\n") },
    { path: "arch-1.0/a.ml", type: "file", data: enc.encode('let () = print_endline "from an archive"\n') },
  ];
  writeFileSync(archive, await gzip(tar(entries)));
  await page.setInputFiles(".side-panel input[type=file][multiple]", [
    { name: "arch.tar.gz", mimeType: "application/gzip", buffer: readFileSync(archive) },
    { name: "loose.ml", mimeType: "text/plain", buffer: Buffer.from("let loose = 1\n") },
  ]);
  await treeHas(page, "arch-1.0");
  await treeHas(page, "loose.ml");
  step("archive and file imported");

  const [zip] = await Promise.all([page.waitForEvent("download"), page.click(".side-actions span[title='Download all as zip']")]);
  const zipPath = join(tmp, "all.zip");
  await zip.saveAs(zipPath);
  const listing = execFileSync("unzip", ["-l", zipPath], { encoding: "utf8" });
  for (const f of ["hello/lib/hello.ml", "hello_2/lib/hello.ml", "arch-1.0/a.ml", "loose.ml"])
    if (!listing.includes(f)) throw new Error(`${f} not in the zip:\n${listing}`);
  step("downloaded as zip");

  await page.click(".side-actions span[title='Import a repository']");
  await page.fill(".dialog .field", "ocaml-community/yojson@2.2.2:examples");
  await page.click(".dialog button:has-text('Import')");
  await treeHas(page, "examples", 120000);
  await treeHas(page, "filtering.ml");
  step("GitHub folder imported");

  await page.click(".tree-row:has-text('filtering.ml')");
  await editorHas(page, "filtering.exe");
  await page.click(".cm-content");
  await page.keyboard.press("Control+End");
  await page.keyboard.type("\n(* changed *)\n");
  await page.keyboard.press("Control+s");
  await page.click(".topbar button:has-text('Share')");
  await page.click(".share-options label:has-text('All files')");
  await page.waitForFunction(() => document.querySelector(".share-url textarea")?.value.includes("open="));
  const repoLink = await page.inputValue(".share-url textarea");
  if (!repoLink.includes("open=ocaml-community%2Fyojson%402.2.2%3Aexamples")) throw new Error(`no ?open in ${repoLink}`);
  await page.keyboard.press("Escape");
  const opened = await context.newPage();
  watch(opened);
  await opened.goto(repoLink);
  await ready(opened);
  await treeHas(opened, "filtering.ml", 120000);
  await opened.click(".tree-row:has-text('filtering.ml')");
  await editorHas(opened, "filtering.exe");
  await opened.click(".cm-content");
  await opened.keyboard.press("Control+End");
  await editorHas(opened, "(* changed *)");
  await opened.close();
  step("link with a repository by reference and a changed file");

  const ex = await context.newPage();
  watch(ex);
  await ex.goto(new URL("?embed&example=effects", url).href);
  await ready(ex);
  if (await ex.$(".activity")) throw new Error("embed shows the activity bar");
  await ex.waitForSelector(".open-full");
  await editorHas(ex, "Yield");
  await ex.click(".topbar button:has-text('Run')");
  await ex.waitForFunction(() => /1\s*4\s*9\s*16\s*25\s*36\s*49/.test(document.querySelector(".xterm-rows")?.textContent ?? ""), null, { timeout: 120000 });
  await ex.close();
  step("embedded example ran");

  await page.click(".activity span[title='About, settings']");
  await page.waitForSelector(".about td:has-text('5.5.2')");
  const before = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.click(".activity span[title$=' theme']");
  await page.waitForFunction((t) => document.documentElement.dataset.theme !== t, before);
  step("about panel and theme");
} catch (e) {
  console.log("FAILED", e.message);
  console.log(e.stack);
  for (const [i, p] of context.pages().entries()) {
    console.log(`page ${i}: ${p.url().slice(0, 120)}`);
    await p.screenshot({ path: join(process.env.E2E_SHOTS ?? tmp, `session-failed-${i}.png`) }).catch(() => {});
  }
} finally {
  await browser.close();
  rmSync(tmp, { recursive: true, force: true });
}
