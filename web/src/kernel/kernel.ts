import type { FileEntry } from "../files/files";
import { target } from "./wasm";

export type Entry = { name: string; path: string; dir: boolean; children?: Entry[] };
export type Packages = { names: string[]; installed: Record<string, string>; base: string[]; roots: string[] };
export type KernelEvent =
  | { t: "progress"; msg: string }
  | { t: "stale"; what: string }
  | { t: "packages" }
  | { t: "changed" }
  | { t: "out"; pid: number; fd: number; data: string; n: number }
  | { t: "exit"; pid: number; code: number };
type Listener = (m: KernelEvent) => void;

export class KernelClient {
  private worker = new Worker(new URL("../worker/kernel.worker.js", import.meta.url), { type: "module" });
  private next = 0;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private listeners = new Set<Listener>();

  constructor() {
    this.worker.onmessage = (e) => {
      const m = e.data;
      if (m.t === "ret") {
        const p = this.pending.get(m.id);
        this.pending.delete(m.id);
        if (m.error !== undefined) p?.reject(new Error(m.error));
        else p?.resolve(m.value);
      } else for (const l of this.listeners) l(m);
    };
  }

  call<T = any>(method: string, ...args: any[]): Promise<T> {
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, method, args });
    });
  }

  on(l: Listener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  start = (proxy: string, temporary: boolean) => this.call<string[]>("start", { proxy, temporary, target });
  tree = (dir: string) => this.call<Entry[]>("tree", dir);
  read = (path: string) => this.call<string>("read", path);
  write = (path: string, text: string) => this.call<void>("write", path, text);
  mkdir = (path: string) => this.call<void>("mkdir", path);
  remove = (path: string) => this.call<void>("remove", path);
  rename = (a: string, b: string) => this.call<void>("rename", a, b);
  packages = () => this.call<Packages>("packages");
  versions = (name: string) => this.call<string[]>("versions", name);
  stdin = (pid: number, data: string) => this.call<void>("stdin", pid, data);
  eof = (pid: number) => this.call<void>("eof", pid);
  interrupt = (pid: number) => this.call<boolean>("interrupt", pid);
  kill = (pid: number) => this.call<void>("kill", pid);
  reset = () => this.call<void>("reset");
  flush = () => this.call<void>("flush");
  files = (dir: string) => this.call<FileEntry[]>("files", dir);
  importFiles = (dir: string, entries: FileEntry[]) => this.call<void>("importFiles", dir, entries);
  freeFolder = (dir: string, name: string, entries: FileEntry[]) => this.call<string>("freeFolder", dir, name, entries);
  readBytes = (path: string) => this.call<Uint8Array>("readBytes", path);
  executables = (root: string) => this.call<string[]>("executables", root);
  foreground = (shell: number) => this.call<{ pid: number; argv: string[] } | null>("foreground", shell);
  stop = (shell: number) => this.call<void>("stop", shell);
  exists = (path: string) => this.call<boolean>("exists", path);
  template = () => this.call<void>("template");
  keep = (repl: boolean) => this.call<{ placed: [string, string][]; previous: string | null }>("keep", repl);

  private ack(pid: number, n: number) {
    this.worker.postMessage({ method: "ack", args: [pid, n] });
  }

  // runs argv; onOut receives its output, the program waits while too much of it is not handled; resolves to the exit code
  async exec(argv: string[], onOut: (data: string, fd: number) => void | Promise<void>, opts: { cwd?: string; extraEnv?: Record<string, string> } = {}) {
    let pid = -1;
    const early: (KernelEvent & { pid: number })[] = [];
    let done: (code: number) => void = () => {};
    const finished = new Promise<number>((r) => (done = r));
    const handle = (m: KernelEvent) => {
      if (m.t === "out") Promise.resolve(onOut(m.data, m.fd)).finally(() => this.ack(m.pid, m.n));
      if (m.t === "exit") { off(); done(m.code); }
    };
    const off = this.on((m) => {
      if (!("pid" in m)) return;
      if (pid < 0) early.push(m);
      else if (m.pid === pid) handle(m);
    });
    pid = await this.call<number>("spawn", argv, opts);
    for (const m of early) if (m.pid === pid) handle(m);
    return { pid, finished };
  }
}

export const kernel = new KernelClient();
