import type { Terminal as Xterm } from "@xterm/xterm";
import { kernel } from "../kernel/kernel";
import { temporary } from "../share/link";
import { LineEditor } from "./LineEditor";

const IDLE_TRIES = 100;
const IDLE_DELAY = 50;

export class Shell {
  private pid = -1;
  private started: Promise<void>;
  private disposed = false;
  private editor: LineEditor;

  constructor(private term: Xterm) {
    this.editor = new LineEditor(term, {
      submit: (input) => { this.started.then(() => kernel.stdin(this.pid, input)); },
      interrupt: () => { kernel.interrupt(this.pid).then((shell) => { if (shell) kernel.stdin(this.pid, "\n"); }); },
      eof: () => { kernel.eof(this.pid); },
    }, !temporary);
    term.onData((data) => this.editor.input(data));
    this.started = this.spawn();
  }

  async run(command: string) {
    if (!(await this.isIdle())) {
      await kernel.stop(this.pid);
      await this.idle();
    }
    this.editor.run(command);
    this.term.focus();
  }

  type(text: string) {
    this.editor.type(text);
    this.term.focus();
  }

  foreground() {
    return kernel.foreground(this.pid);
  }

  dispose() {
    this.disposed = true;
  }

  private async spawn() {
    if (this.disposed) return;
    const { pid, finished } = await kernel.exec(["sh", "-i", "+m"], (data) => {
      const written = new Promise<void>((r) => this.term.write(data, r));
      this.editor.printed(data);
      return written;
    }, { cwd: "/work", extraEnv: { PS1: "$ " } });
    this.pid = pid;
    finished.then(() => {
      this.term.write("\r\n[shell exited, restarting]\r\n");
      this.started = this.spawn();
    });
  }

  private async isIdle() {
    return (await this.foreground())?.pid === this.pid;
  }

  private async idle() {
    for (let i = 0; i < IDLE_TRIES && !(await this.isIdle()); i++) await new Promise((r) => setTimeout(r, IDLE_DELAY));
  }
}
