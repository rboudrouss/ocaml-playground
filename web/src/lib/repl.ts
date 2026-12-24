import { kernel } from "./kernel";

export const SCRATCH = "/work/scratch";
export const SCRATCH_FILE = `${SCRATCH}/main.ml`;
const DUNE = `${SCRATCH}/dune`;

export const starter = `let greet name = Printf.sprintf "Hello, %s!" name

let () = print_endline (greet "OCaml")

let squares = List.init 10 (fun i -> i * i)

let sum = List.fold_left ( + ) 0 squares

type shape = Circle of float | Rect of float * float

let area = function
  | Circle r -> Float.pi *. r *. r
  | Rect (w, h) -> w *. h

let areas = List.map area [ Circle 1.; Rect (2., 3.) ]
`;

const MODULE = `${SCRATCH}/scratch_libs.ml`;

const fields = (name: string, items: string[]) => (items.length ? ` (${name} ${items.join(" ")})` : "");
const duneFile = (libs: string[], ppx: string[]) => {
  const pps = ppx.length ? ` (preprocess (pps ${ppx.join(" ")}))` : "";
  return `(library (name scratch_libs) (modules scratch_libs)${fields("libraries", libs)}${pps})\n` +
    `(executable (name main) (modules main) (libraries scratch_libs)${pps})\n`;
};

export const libsOf = (dune: string) => {
  const lib = /\(library \(name scratch_libs\)[^\n]*/.exec(dune)?.[0] ?? "";
  const items = (re: RegExp) => (re.exec(lib)?.[1] ?? "").split(/\s+/).filter(Boolean);
  return [...items(/\(libraries([^)]*)\)/), ...items(/\(pps([^)]*)\)/)];
};

// #require "a, b" lines of the file, as the toplevel reads them
export const required = (text: string) =>
  [...text.matchAll(/^\s*#require\s+"([^"]*)"/gm)].flatMap((m) => m[1].split(/[\s,]+/).filter(Boolean));

const distributed = new Set(["str", "unix", "threads", "dynlink", "bigarray", "runtime_events", "compiler-libs", "stdlib", "ocaml"]);
// the opam package of a findlib library, null for those of the compiler
export const packageOf = (lib: string) => {
  const top = lib.split(".")[0];
  return distributed.has(top) ? null : top;
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const metaLines = (meta: string, path: string[]) => {
  const stack: string[] = [];
  const lines: string[] = [];
  for (const line of meta.split("\n")) {
    const open = /^\s*package\s+"([^"]+)"\s*\(/.exec(line);
    if (open) stack.push(open[1]);
    else if (/^\s*\)/.test(line)) stack.pop();
    else if (stack.join(".") === path.join(".")) lines.push(line);
  }
  return lines;
};
const metaKind = (meta: string, path: string[]) =>
  metaLines(meta, path).map((l) => /^\s*library_kind\s*=\s*"([^"]*)"/.exec(l)?.[1]).find((k) => k !== undefined) ?? "";

const readPackageFile = async (pkg: string, file: string) => {
  const path = `/opam/lib/${pkg}/${file}`;
  return (await kernel.exists(path)) ? kernel.read(path) : "";
};

// a ppx rewriter or deriver, which dune applies instead of linking
async function isPpx(lib: string) {
  const pkg = packageOf(lib);
  if (!pkg) return false;
  if (new RegExp(`\\(name ${escape(lib)}\\)\\s*\\(kind ppx_`).test(await readPackageFile(pkg, "dune-package"))) return true;
  return metaKind(await readPackageFile(pkg, "META"), lib.split(".").slice(1)).startsWith("ppx_");
}

export async function hasOwnLibrary(pkg: string) {
  const dune = await readPackageFile(pkg, "dune-package");
  if (dune) return new RegExp(`\\(library\\s*\\(name ${escape(pkg)}\\)`).test(dune);
  return metaLines(await readPackageFile(pkg, "META"), []).some((l) => /^\s*(archive|requires)\s*[(=]/.test(l));
}

export async function writeLibs(libs: string[]) {
  const ppx = await Promise.all(libs.map(isPpx));
  if (!(await kernel.exists(MODULE))) await kernel.write(MODULE, "");
  await kernel.write(DUNE, duneFile(libs.filter((_, i) => !ppx[i]), libs.filter((_, i) => ppx[i])));
}

export async function ensureScratch() {
  if (!(await kernel.exists(SCRATCH_FILE))) {
    await kernel.write(`${SCRATCH}/dune-project`, "(lang dune 3.0)\n");
    await kernel.write(SCRATCH_FILE, starter);
  }
  const dune = (await kernel.exists(DUNE)) ? await kernel.read(DUNE) : "";
  const libs = libsOf(dune);
  if (!dune.includes("(modules scratch_libs)")) await writeLibs(libs);
  return { text: await kernel.read(SCRATCH_FILE), libs };
}

// the toplevel directives loading the libraries and setting their ppx
export const setupCommand = async () =>
  (await kernel.read(DUNE)).includes("(pps ") ? ["dune", "ocaml", "top-module", "scratch_libs.ml"] : ["dune", "top"];

export type Loc = { line: number; col: number; endLine: number; endCol: number };
export type Result = { ok: boolean; text: string; interrupted?: boolean; error?: Loc };
export type Block =
  | { kind: "phrase"; key: string; from: "file" | "input"; input?: string; line: number; endLine: number; out: string; result?: Result }
  | { kind: "info"; key: string; text: string; state: "running" | "ok" | "error"; log?: string };

type Message = {
  t: "ready" | "start" | "result" | "done";
  id?: number;
  line?: number;
  endLine?: number;
  ok?: boolean;
  text?: string;
  interrupted?: boolean;
  error_line?: number;
  error_col?: number;
  error_endLine?: number;
  error_endCol?: number;
};

// a running /usr/lib/ow/repl: requests are answered in order
export class Session {
  pid = -1;
  exited = false;
  ready: Promise<void>;
  private resolveReady = () => {};
  private pending = "";
  private inMark = false;
  private current: ((m: Message | string) => void) | null = null;
  private queue: { kind: string; source: string; on: (m: Message | string) => void; done: () => void }[] = [];
  private busy = false;

  constructor(private cwd: string, private onExit: () => void) {
    this.ready = new Promise((r) => (this.resolveReady = r));
  }

  async start() {
    const { pid, finished } = await kernel.exec(["/usr/lib/ow/repl"], (data, fd) => this.receive(data, fd), { cwd: this.cwd });
    this.pid = pid;
    finished.then(() => {
      this.exited = true;
      this.resolveReady();
      this.current?.({ t: "done" });
      for (const q of this.queue.splice(0)) q.done();
      this.onExit();
    });
    await this.ready;
  }

  private receive(data: string, fd: number) {
    if (fd === 2) { this.current?.(data); return; }
    this.pending += data;
    for (;;) {
      const i = this.pending.indexOf("\x01");
      if (i < 0) break;
      const part = this.pending.slice(0, i);
      this.pending = this.pending.slice(i + 1);
      if (this.inMark) this.message(JSON.parse(part));
      else if (part) this.current?.(part);
      this.inMark = !this.inMark;
    }
    if (!this.inMark && this.pending) { this.current?.(this.pending); this.pending = ""; }
  }

  private message(m: Message) {
    if (m.t === "ready") { this.resolveReady(); return; }
    this.current?.(m);
    if (m.t === "done") { this.busy = false; this.current = null; this.next(); }
  }

  private next() {
    if (this.busy || this.exited) return;
    const q = this.queue.shift();
    if (!q) return;
    this.busy = true;
    this.current = (m) => { q.on(m); if (typeof m !== "string" && m.t === "done") q.done(); };
    const bytes = new TextEncoder().encode(q.source).length;
    kernel.stdin(this.pid, `${q.kind} ${bytes}\n${q.source}`);
  }

  // on receives the output of the code and the messages of the phrases
  request(kind: "run" | "quiet", source: string, on: (m: Message | string) => void) {
    return new Promise<void>((done) => {
      if (this.exited) { done(); return; }
      this.queue.push({ kind, source, on, done });
      this.next();
    });
  }

  get running() { return this.busy; }
  interrupt() { if (!this.exited) kernel.interrupt(this.pid); }
  kill() { if (!this.exited) kernel.kill(this.pid); }
}

export const resultOf = (m: Message): Result => ({
  ok: !!m.ok,
  text: m.text ?? "",
  interrupted: m.interrupted,
  error: m.error_line ? { line: m.error_line, col: m.error_col!, endLine: m.error_endLine!, endCol: m.error_endCol! } : undefined,
});
export type { Message };
