import { type Message, type Result, resultOf } from "./Session";

export type Phrase = { kind: "phrase"; key: string; from: "file" | "input"; input?: string; line: number; endLine: number; out: string; result?: Result };
export type Info = { kind: "info"; key: string; text: string; state: "running" | "ok" | "error"; log?: string };
export type Block = Phrase | Info;

const OUTPUT_MAX = 200_000;

const append = (out: string, more: string) =>
  out.length + more.length > OUTPUT_MAX ? `${(out + more).slice(0, OUTPUT_MAX)}\n… output cut` : out + more;

let lastKey = 0;
const nextKey = () => String(++lastKey);

export class Transcript {
  private blocks: Block[] = [];
  private shown: Block[] = [];
  private listeners = new Set<() => void>();
  private frame = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  snapshot = () => this.shown;

  phrases() {
    return this.blocks.filter((b): b is Phrase => b.kind === "phrase");
  }

  clear() {
    this.blocks = [];
    this.changed();
  }

  info(text: string) {
    let block = this.push<Info>({ kind: "info", key: nextKey(), text, state: "running" });
    const change = (patch: Partial<Info>) => { block = this.replace(block, { ...block, ...patch }); };
    return {
      text: (text: string) => change({ text }),
      log: (log: string) => change({ log }),
      end: (state: "ok" | "error", text = block.text) => change({ state, text }),
    };
  }

  record(from: Phrase["from"], input?: string) {
    let current: Phrase | undefined;
    const begin = (line = 0, endLine = 0) =>
      (current = this.push<Phrase>({ kind: "phrase", key: nextKey(), from, input: current ? undefined : input, line, endLine, out: "" }));
    if (from === "input") begin();
    return (m: Message | string) => {
      if (typeof m === "string") {
        const phrase = current ?? begin();
        if (phrase.out.length < OUTPUT_MAX) current = this.replace(phrase, { ...phrase, out: append(phrase.out, m) });
      } else if (m.t === "start") {
        if (from === "file" || current?.result) begin(m.line, m.endLine);
      } else if (m.t === "result") {
        const result = resultOf(m);
        const phrase = !current || current.result ? begin(result.error?.line, result.error?.endLine) : current;
        current = this.replace(phrase, { ...phrase, result });
      }
    };
  }

  private push<B extends Block>(block: B) {
    this.blocks.push(block);
    this.changed();
    return block;
  }

  private replace<B extends Block>(old: B, block: B) {
    const i = this.blocks.indexOf(old);
    if (i >= 0) this.blocks[i] = block;
    this.changed();
    return block;
  }

  private changed() {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.shown = [...this.blocks];
      for (const l of this.listeners) l();
    });
  }
}
