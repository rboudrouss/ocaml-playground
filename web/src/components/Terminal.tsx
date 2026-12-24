import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Terminal as Xterm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { kernel } from "../lib/kernel";
import { load, store } from "../lib/persist";
import { temporary } from "../lib/share";
import { type Theme, terminalTheme } from "../lib/theme";

export type TerminalHandle = {
  run: (command: string) => Promise<void>;
  type: (text: string) => void;
  foreground: () => Promise<Foreground | null>;
  focus: () => void;
};

export type Foreground = { pid: number; argv: string[]; shell: boolean };
type Kind = "sh" | "ocaml";
const HISTORY_KEY = "ow.history";
const HISTORY_MAX = 500;
const ansi = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07/g;
const width = (s: string) => [...s.replace(ansi, "")].length;
const kindOf = (prompt: string): Kind | null => {
  const p = prompt.replace(ansi, "").trimEnd();
  return p === "#" ? "ocaml" : p.endsWith("$") || p === ">" ? "sh" : null;
};
const isWord = (c: string) => /[\p{L}\p{N}_']/u.test(c);

// an xterm talking to `sh -i` in the kernel, with a line discipline of its own
export const Terminal = forwardRef<TerminalHandle, { visible: boolean; theme: Theme }>(function Terminal({ visible, theme }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<TerminalHandle>({ run: async () => {}, type: () => {}, foreground: async () => null, focus: () => {} });
  const fit = useRef<FitAddon | null>(null);
  const xterm = useRef<Xterm | null>(null);
  useImperativeHandle(ref, () => ({
    run: (c) => api.current.run(c),
    type: (t) => api.current.type(t),
    foreground: () => api.current.foreground(),
    focus: () => api.current.focus(),
  }));

  useEffect(() => {
    const term = new Xterm({
      convertEol: true,
      cursorBlink: true,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      fontSize: 13,
      theme: terminalTheme(theme),
    });
    xterm.current = term;
    const f = new FitAddon();
    fit.current = f;
    term.loadAddon(f);
    term.open(host.current!);
    f.fit();
    let pid = -1;
    let started = Promise.resolve();
    let line = "";
    let cursor = 0;
    let row = 0;
    let prompt = "";
    let kind: Kind = "sh";
    let disposed = false;
    const histories: Record<Kind, string[]> = temporary ? { sh: [], ocaml: [] } : { sh: [], ocaml: [], ...load(HISTORY_KEY, {}) };
    let h = histories[kind].length;
    let draft = "";

    const redraw = () => {
      const cols = term.cols;
      const start = width(prompt);
      const end = start + [...line].length;
      const at = start + [...line.slice(0, cursor)].length;
      let s = (row > 0 ? `\x1b[${row}A` : "") + "\r\x1b[J" + prompt + line;
      let endRow = end > 0 && end % cols === 0 ? end / cols - 1 : Math.floor(end / cols);
      const atRow = Math.floor(at / cols);
      if (atRow > endRow) { s += "\r\n"; endRow = atRow; }
      if (endRow > atRow) s += `\x1b[${endRow - atRow}A`;
      s += "\r" + (at % cols ? `\x1b[${at % cols}C` : "");
      term.write(s);
      row = atRow;
    };

    const start = () => { started = spawn(); };
    const spawn = async () => {
      if (disposed) return;
      const { pid: p, finished } = await kernel.exec(["sh", "-i", "+m"], (data) => {
        const written = new Promise<void>((r) => term.write(data, r));
        const nl = data.lastIndexOf("\n");
        prompt = (nl >= 0 ? data.slice(nl + 1) : prompt + data).slice(-200);
        row = 0;
        const k = kindOf(prompt);
        if (k && k !== kind) { kind = k; h = histories[kind].length; }
        return written;
      }, { cwd: "/work", extraEnv: { PS1: "$ " } });
      pid = p;
      finished.then(() => { term.write("\r\n[shell exited, restarting]\r\n"); start(); });
    };
    start();

    const remember = (l: string) => {
      const hist = histories[kind];
      if (!l.trim() || hist[hist.length - 1] === l) return;
      hist.push(l);
      if (hist.length > HISTORY_MAX) hist.splice(0, hist.length - HISTORY_MAX);
      if (!temporary) store(HISTORY_KEY, histories);
    };

    const submit = () => {
      cursor = line.length;
      redraw();
      term.write("\r\n");
      remember(line);
      h = histories[kind].length;
      draft = "";
      const input = line + "\n";
      started.then(() => kernel.stdin(pid, input));
      prompt = "";
      line = "";
      cursor = 0;
      row = 0;
    };

    const insert = (text: string) => {
      line = line.slice(0, cursor) + text + line.slice(cursor);
      cursor += text.length;
      redraw();
    };

    const type = (text: string) => {
      const parts = text.replace(/\r\n?/g, "\n").split("\n");
      parts.forEach((p, i) => {
        line = line.slice(0, cursor) + p + line.slice(cursor);
        cursor += p.length;
        if (i < parts.length - 1) submit(); else redraw();
      });
    };

    const wordLeft = () => {
      let i = cursor;
      while (i > 0 && !isWord(line[i - 1])) i--;
      while (i > 0 && isWord(line[i - 1])) i--;
      return i;
    };
    const wordRight = () => {
      let i = cursor;
      while (i < line.length && !isWord(line[i])) i++;
      while (i < line.length && isWord(line[i])) i++;
      return i;
    };
    const browse = (to: number) => {
      const hist = histories[kind];
      if (to < 0 || to > hist.length || to === h) return;
      if (h === hist.length) draft = line;
      h = to;
      line = h === hist.length ? draft : hist[h];
      cursor = line.length;
      redraw();
    };

    const keys: Record<string, () => void> = {
      "\r": submit,
      "\x7f": () => { if (cursor > 0) { line = line.slice(0, cursor - 1) + line.slice(cursor); cursor--; redraw(); } },
      "\x08": () => keys["\x7f"](),
      "\x1b[3~": () => { if (cursor < line.length) { line = line.slice(0, cursor) + line.slice(cursor + 1); redraw(); } },
      "\x03": () => {
        cursor = line.length;
        redraw();
        term.write("^C\r\n");
        line = ""; cursor = 0; row = 0; prompt = "";
        h = histories[kind].length;
        kernel.interrupt(pid).then((shell) => { if (shell) kernel.stdin(pid, "\n"); });
      },
      "\x04": () => {
        if (line) keys["\x1b[3~"]();
        else kernel.eof(pid);
      },
      "\x0c": () => { term.clear(); },
      "\x1b[A": () => browse(h - 1),
      "\x1b[B": () => browse(h + 1),
      "\x10": () => browse(h - 1),
      "\x0e": () => browse(h + 1),
      "\x1b[D": () => { if (cursor > 0) { cursor--; redraw(); } },
      "\x1b[C": () => { if (cursor < line.length) { cursor++; redraw(); } },
      "\x02": () => keys["\x1b[D"](),
      "\x06": () => keys["\x1b[C"](),
      "\x1b[1;5D": () => { cursor = wordLeft(); redraw(); },
      "\x1b[1;5C": () => { cursor = wordRight(); redraw(); },
      "\x1bb": () => keys["\x1b[1;5D"](),
      "\x1bf": () => keys["\x1b[1;5C"](),
      "\x1b[H": () => { cursor = 0; redraw(); },
      "\x1b[F": () => { cursor = line.length; redraw(); },
      "\x1bOH": () => keys["\x1b[H"](),
      "\x1bOF": () => keys["\x1b[F"](),
      "\x01": () => keys["\x1b[H"](),
      "\x05": () => keys["\x1b[F"](),
      "\x15": () => { line = line.slice(cursor); cursor = 0; redraw(); },
      "\x0b": () => { line = line.slice(0, cursor); redraw(); },
      "\x17": () => { const i = wordLeft(); line = line.slice(0, i) + line.slice(cursor); cursor = i; redraw(); },
      "\x1b\x7f": () => keys["\x17"](),
      "\x1bd": () => { const i = wordRight(); line = line.slice(0, cursor) + line.slice(i); redraw(); },
      "\t": () => insert("  "),
    };

    term.onData((data) => {
      const k = keys[data];
      if (k) { k(); return; }
      if (data.startsWith("\x1b")) return;
      if (data.length > 1) { type(data); return; }
      if (data >= " ") insert(data);
    });

    const foreground = async (): Promise<Foreground | null> => {
      const f = await kernel.call<{ pid: number; argv: string[] } | null>("foreground", pid);
      return f && { ...f, shell: f.pid === pid };
    };
    const shellIdle = async () => {
      for (let i = 0; i < 100; i++) {
        if ((await foreground())?.shell) return true;
        await new Promise((r) => setTimeout(r, 50));
      }
      return false;
    };

    api.current = {
      run: async (command) => {
        if (!(await foreground())?.shell) {
          await kernel.call("stop", pid);
          await shellIdle();
        }
        line = command; cursor = line.length; redraw(); submit();
        term.focus();
      },
      type: (text) => { type(text); term.focus(); },
      foreground,
      focus: () => term.focus(),
    };
    const ro = new ResizeObserver(() => { try { f.fit(); } catch (e) { /* hidden */ } });
    ro.observe(host.current!);
    return () => { disposed = true; ro.disconnect(); term.dispose(); };
  }, []);

  useEffect(() => { if (xterm.current) xterm.current.options.theme = terminalTheme(theme); }, [theme]);
  useEffect(() => { if (visible) try { fit.current?.fit(); } catch (e) { /* hidden */ } }, [visible]);

  return <div className="terminal" ref={host} />;
});
