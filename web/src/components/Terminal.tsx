import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import { Terminal as Xterm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { kernel } from "../lib/kernel";
import { type Theme, terminalTheme } from "../lib/theme";

export type TerminalHandle = { run: (command: string) => void; focus: () => void };

// an xterm talking to `sh -i` in the kernel, with a line discipline of its own
export const Terminal = forwardRef<TerminalHandle, { visible: boolean; theme: Theme }>(function Terminal({ visible, theme }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<TerminalHandle>({ run: () => {}, focus: () => {} });
  const fit = useRef<FitAddon | null>(null);
  const xterm = useRef<Xterm | null>(null);
  useImperativeHandle(ref, () => ({ run: (c) => api.current.run(c), focus: () => api.current.focus() }));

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
    let line = "";
    let cursor = 0;
    const hist: string[] = [];
    let h = 0;
    let disposed = false;

    const redraw = () => {
      term.write("\x1b[2K\r" + lastPrompt + line);
      if (line.length > cursor) term.write(`\x1b[${line.length - cursor}D`);
    };
    let lastPrompt = "";
    const start = async () => {
      if (disposed) return;
      const { pid: p, finished } = await kernel.exec(["sh", "-i", "+m"], (data) => {
        term.write(data);
        const nl = data.lastIndexOf("\n");
        lastPrompt = nl >= 0 ? data.slice(nl + 1) : lastPrompt + data;
      }, { cwd: "/work" });
      pid = p;
      finished.then(() => { term.write("\r\n[shell exited, restarting]\r\n"); start(); });
    };
    start();

    const submit = () => {
      term.write("\r\n");
      if (line.trim() && hist[hist.length - 1] !== line) hist.push(line);
      h = hist.length;
      kernel.stdin(pid, line + "\n");
      lastPrompt = "";
      line = "";
      cursor = 0;
    };

    term.onData((data) => {
      if (data.length > 1 && !data.startsWith("\x1b")) {
        const parts = data.replace(/\r\n?/g, "\n").split("\n");
        parts.forEach((p, i) => {
          line = line.slice(0, cursor) + p + line.slice(cursor);
          cursor += p.length;
          if (i < parts.length - 1) submit(); else redraw();
        });
        return;
      }
      switch (data) {
        case "\r": submit(); return;
        case "\x7f":
          if (cursor > 0) { line = line.slice(0, cursor - 1) + line.slice(cursor); cursor--; redraw(); }
          return;
        case "\x03":
          term.write("^C\r\n");
          line = ""; cursor = 0;
          kernel.interrupt(pid);
          kernel.stdin(pid, "\n");
          return;
        case "\x0c": term.clear(); return;
        case "\x1b[A": if (h > 0) { h--; line = hist[h]; cursor = line.length; redraw(); } return;
        case "\x1b[B": if (h < hist.length) { h++; line = hist[h] ?? ""; cursor = line.length; redraw(); } return;
        case "\x1b[D": if (cursor > 0) { cursor--; term.write(data); } return;
        case "\x1b[C": if (cursor < line.length) { cursor++; term.write(data); } return;
        case "\x1b[H": case "\x01": cursor = 0; redraw(); return;
        case "\x1b[F": case "\x05": cursor = line.length; redraw(); return;
        case "\x15": line = line.slice(cursor); cursor = 0; redraw(); return;
      }
      if (data >= " " && !data.startsWith("\x1b")) {
        line = line.slice(0, cursor) + data + line.slice(cursor);
        cursor += data.length;
        redraw();
      }
    });

    api.current = {
      run: (command) => { line = command; cursor = line.length; redraw(); submit(); term.focus(); },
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
