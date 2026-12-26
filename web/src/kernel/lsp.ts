import { kernel } from "./kernel";

export type Position = { line: number; character: number };
export type Range = { start: Position; end: Position };
export type LspDiagnostic = { range: Range; severity?: number; message: string; source?: string };
type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

const DIAGNOSTICS_DELAY_S = 0.02;
const enc = new TextEncoder();
const languages: Record<string, string> = { ml: "ocaml", mli: "ocaml.interface", mll: "ocaml.ocamllex", mly: "ocaml.menhir" };

export const languageOf = (path: string) => languages[path.split(".").pop() ?? ""];
export const uriOf = (path: string) => "file://" + path;
export const pathOf = (uri: string) => decodeURIComponent(uri.replace(/^file:\/\//, ""));

// ocaml-lsp-server, a process of the kernel speaking JSON-RPC on its stdin and stdout
export class LspClient {
  private pid = -1;
  private next = 1;
  private pending = new Map<number, Pending>();
  private buf = new Uint8Array(0);
  private docs = new Map<string, { version: number; text: string }>();
  private ready: Promise<void> | null = null;
  onDiagnostics: (uri: string, ds: LspDiagnostic[]) => void = () => {};
  onLog: (msg: string) => void = () => {};

  start() {
    if (!this.ready) this.ready = this.launch();
    return this.ready;
  }

  private async launch() {
    const { pid, finished } = await kernel.exec(["ocamllsp"], (data, fd) => {
      if (fd === 1) this.receive(data);
      else this.onLog(data);
    }, { cwd: "/work" });
    this.pid = pid;
    finished.then((code) => {
      this.onLog(`ocamllsp exited (${code})\n`);
      for (const p of this.pending.values()) p.reject(new Error("ocamllsp exited"));
      this.pending.clear();
      this.docs.clear();
      this.ready = null;
    });
    await this.request("initialize", {
      processId: null,
      rootUri: "file:///work",
      capabilities: {
        textDocument: {
          hover: { contentFormat: ["markdown", "plaintext"] },
          completion: { completionItem: { snippetSupport: false, documentationFormat: ["markdown", "plaintext"] } },
          publishDiagnostics: {},
        },
      },
    }, true);
    this.notify("initialized", {});
    this.notify("workspace/didChangeConfiguration", { settings: { diagnostics_delay: DIAGNOSTICS_DELAY_S } });
  }

  private receive(text: string) {
    const bytes = enc.encode(text);
    const all = new Uint8Array(this.buf.length + bytes.length);
    all.set(this.buf);
    all.set(bytes, this.buf.length);
    this.buf = all;
    const dec = new TextDecoder();
    for (;;) {
      const head = dec.decode(this.buf.subarray(0, Math.min(this.buf.length, 512)));
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      const m = /Content-Length: (\d+)/i.exec(head.slice(0, end));
      const len = m ? +m[1] : 0;
      const start = enc.encode(head.slice(0, end + 4)).length;
      if (this.buf.length < start + len) return;
      const msg = JSON.parse(dec.decode(this.buf.subarray(start, start + len)));
      this.buf = this.buf.slice(start + len);
      this.dispatch(msg);
    }
  }

  private dispatch(msg: any) {
    if (msg.id !== undefined && msg.method === undefined) {
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) p?.reject(new Error(msg.error.message));
      else p?.resolve(msg.result);
    } else if (msg.method === "textDocument/publishDiagnostics") {
      this.onDiagnostics(msg.params.uri, msg.params.diagnostics);
    } else if (msg.method === "window/logMessage" || msg.method === "window/showMessage") {
      this.onLog(msg.params.message + "\n");
    } else if (msg.id !== undefined) {
      this.send({ id: msg.id, result: null });
    }
  }

  private send(o: object) {
    const s = JSON.stringify({ jsonrpc: "2.0", ...o });
    kernel.stdin(this.pid, `Content-Length: ${enc.encode(s).length}\r\n\r\n${s}`);
  }

  async request<T = any>(method: string, params: object, starting = false): Promise<T> {
    if (!starting) await this.start();
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ id, method, params });
    });
  }

  async notify(method: string, params: object) {
    this.send({ method, params });
  }

  async open(path: string, text: string): Promise<void> {
    const languageId = languageOf(path);
    if (!languageId) return;
    await this.start();
    const uri = uriOf(path);
    if (this.docs.has(uri)) return this.change(path, text);
    this.docs.set(uri, { version: 1, text });
    this.notify("textDocument/didOpen", { textDocument: { uri, languageId, version: 1, text } });
  }

  async change(path: string, text: string): Promise<void> {
    const uri = uriOf(path);
    const d = this.docs.get(uri);
    if (!d) return this.open(path, text);
    if (d.text === text) return;
    d.version++;
    d.text = text;
    this.notify("textDocument/didChange", { textDocument: { uri, version: d.version }, contentChanges: [{ text }] });
  }

  refresh(path: string) {
    const d = this.docs.get(uriOf(path));
    if (!d) return;
    d.version++;
    this.notify("textDocument/didChange", { textDocument: { uri: uriOf(path), version: d.version }, contentChanges: [{ text: d.text }] });
  }

  refreshAll() {
    for (const uri of this.docs.keys()) this.refresh(pathOf(uri));
  }

  close(path: string) {
    const uri = uriOf(path);
    if (!this.docs.delete(uri)) return;
    this.notify("textDocument/didClose", { textDocument: { uri } });
  }

  hover(path: string, position: Position) {
    return this.request<any>("textDocument/hover", { textDocument: { uri: uriOf(path) }, position });
  }

  completion(path: string, position: Position) {
    return this.request<any>("textDocument/completion", { textDocument: { uri: uriOf(path) }, position });
  }

  definition(path: string, position: Position) {
    return this.request<any>("textDocument/definition", { textDocument: { uri: uriOf(path) }, position });
  }
}

export const lsp = new LspClient();
