import { kernel } from "../kernel/kernel";

export type Loc = { line: number; col: number; endLine: number; endCol: number };
export type Result = { ok: boolean; text: string; interrupted?: boolean; error?: Loc };
export type Message = {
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
