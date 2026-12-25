import type { Terminal as Xterm } from "@xterm/xterm";
import { InputHistory } from "../ui/InputHistory";
import { load, store } from "../ui/usePersisted";

type Kind = "sh" | "ocaml";
type Actions = { submit: (input: string) => void; interrupt: () => void; eof: () => void };

const HISTORY_KEY = "ow.history";
const HISTORY_MAX = 500;
const PROMPT_MAX = 200;

const ansi = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g;
const widthOf = (s: string) => [...s.replace(ansi, "")].length;
const isWord = (c: string) => /[\p{L}\p{N}_']/u.test(c);
const kindOf = (prompt: string): Kind | null => {
  const p = prompt.replace(ansi, "").trimEnd();
  return p === "#" ? "ocaml" : p.endsWith("$") || p === ">" ? "sh" : null;
};

export class LineEditor {
  private line = "";
  private cursor = 0;
  private row = 0;
  private prompt = "";
  private kind: Kind = "sh";
  private histories: Record<Kind, InputHistory>;

  constructor(private term: Xterm, private actions: Actions, private persistent: boolean) {
    const saved: Partial<Record<Kind, string[]>> = persistent ? load(HISTORY_KEY, {}) : {};
    this.histories = {
      sh: new InputHistory(saved.sh ?? [], HISTORY_MAX),
      ocaml: new InputHistory(saved.ocaml ?? [], HISTORY_MAX),
    };
  }

  printed(data: string) {
    const newline = data.lastIndexOf("\n");
    this.prompt = (newline >= 0 ? data.slice(newline + 1) : this.prompt + data).slice(-PROMPT_MAX);
    this.row = 0;
    const kind = kindOf(this.prompt);
    if (!kind || kind === this.kind) return;
    this.kind = kind;
    this.history.leave();
  }

  input(data: string) {
    const key = this.keys[data];
    if (key) key();
    else if (data.startsWith("\x1b")) return;
    else if (data.length > 1) this.type(data);
    else if (data >= " ") this.insert(data);
  }

  type(text: string) {
    const lines = text.replace(/\r\n?/g, "\n").split("\n");
    lines.forEach((line, i) => {
      this.insert(line);
      if (i < lines.length - 1) this.submit();
    });
  }

  run(command: string) {
    this.set(command, command.length);
    this.submit();
  }

  private get history() {
    return this.histories[this.kind];
  }

  private set(line: string, cursor: number) {
    this.line = line;
    this.cursor = cursor;
    this.redraw();
  }

  private moveTo(cursor: number) {
    this.set(this.line, cursor);
  }

  private insert(text: string) {
    this.set(this.line.slice(0, this.cursor) + text + this.line.slice(this.cursor), this.cursor + text.length);
  }

  private erase(from: number, to: number) {
    this.set(this.line.slice(0, from) + this.line.slice(to), from);
  }

  private startLine() {
    this.line = "";
    this.cursor = 0;
    this.row = 0;
    this.prompt = "";
  }

  private submit() {
    const { line } = this;
    this.moveTo(line.length);
    this.term.write("\r\n");
    if (this.history.add(line) && this.persistent)
      store(HISTORY_KEY, { sh: this.histories.sh.entries, ocaml: this.histories.ocaml.entries });
    this.startLine();
    this.actions.submit(line + "\n");
  }

  private interrupt() {
    this.moveTo(this.line.length);
    this.term.write("^C\r\n");
    this.startLine();
    this.history.leave();
    this.actions.interrupt();
  }

  private browse(step: 1 | -1) {
    const line = this.history.browse(step, this.line);
    if (line !== null) this.set(line, line.length);
  }

  private wordLeft() {
    let i = this.cursor;
    while (i > 0 && !isWord(this.line[i - 1])) i--;
    while (i > 0 && isWord(this.line[i - 1])) i--;
    return i;
  }

  private wordRight() {
    const { line } = this;
    let i = this.cursor;
    while (i < line.length && !isWord(line[i])) i++;
    while (i < line.length && isWord(line[i])) i++;
    return i;
  }

  private redraw() {
    const { cols } = this.term;
    const start = widthOf(this.prompt);
    const end = start + [...this.line].length;
    const at = start + [...this.line.slice(0, this.cursor)].length;
    let s = (this.row > 0 ? `\x1b[${this.row}A` : "") + "\r\x1b[J" + this.prompt + this.line;
    let endRow = end > 0 && end % cols === 0 ? end / cols - 1 : Math.floor(end / cols);
    const atRow = Math.floor(at / cols);
    if (atRow > endRow) { s += "\r\n"; endRow = atRow; }
    if (endRow > atRow) s += `\x1b[${endRow - atRow}A`;
    s += "\r" + (at % cols ? `\x1b[${at % cols}C` : "");
    this.term.write(s);
    this.row = atRow;
  }

  private left = () => { if (this.cursor > 0) this.moveTo(this.cursor - 1); };
  private right = () => { if (this.cursor < this.line.length) this.moveTo(this.cursor + 1); };
  private toStart = () => this.moveTo(0);
  private toEnd = () => this.moveTo(this.line.length);
  private toWordLeft = () => this.moveTo(this.wordLeft());
  private toWordRight = () => this.moveTo(this.wordRight());
  private previous = () => this.browse(-1);
  private following = () => this.browse(1);
  private eraseLeft = () => { if (this.cursor > 0) this.erase(this.cursor - 1, this.cursor); };
  private eraseRight = () => { if (this.cursor < this.line.length) this.erase(this.cursor, this.cursor + 1); };
  private eraseWordLeft = () => this.erase(this.wordLeft(), this.cursor);
  private eraseWordRight = () => this.erase(this.cursor, this.wordRight());

  private keys: Record<string, () => void> = {
    "\r": () => this.submit(),
    "\t": () => this.insert("  "),
    "\x03": () => this.interrupt(),
    "\x04": () => { if (this.line) this.eraseRight(); else this.actions.eof(); },
    "\x0c": () => this.term.clear(),

    "\x7f": this.eraseLeft,
    "\x08": this.eraseLeft,
    "\x1b[3~": this.eraseRight,
    "\x17": this.eraseWordLeft,
    "\x1b\x7f": this.eraseWordLeft,
    "\x1bd": this.eraseWordRight,
    "\x15": () => this.erase(0, this.cursor),
    "\x0b": () => this.erase(this.cursor, this.line.length),

    "\x1b[D": this.left,
    "\x02": this.left,
    "\x1b[C": this.right,
    "\x06": this.right,
    "\x1b[1;5D": this.toWordLeft,
    "\x1bb": this.toWordLeft,
    "\x1b[1;5C": this.toWordRight,
    "\x1bf": this.toWordRight,
    "\x1b[H": this.toStart,
    "\x1bOH": this.toStart,
    "\x01": this.toStart,
    "\x1b[F": this.toEnd,
    "\x1bOF": this.toEnd,
    "\x05": this.toEnd,

    "\x1b[A": this.previous,
    "\x10": this.previous,
    "\x1b[B": this.following,
    "\x0e": this.following,
  };
}
