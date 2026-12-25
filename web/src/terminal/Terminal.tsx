import { type Ref, useEffect, useImperativeHandle, useRef } from "react";
import { type ITheme, Terminal as Xterm } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import type { Theme } from "../ui/useTheme";
import { Shell } from "./Shell";

export type Foreground = { pid: number; argv: string[] };
export type TerminalHandle = {
  run: (command: string) => Promise<void>;
  type: (text: string) => void;
  foreground: () => Promise<Foreground | null>;
  focus: () => void;
};

type Props = { ref: Ref<TerminalHandle>; visible: boolean; theme: Theme };

const themes: Record<Theme, ITheme> = {
  dark: { background: "#1e1e1e", foreground: "#d4d4d4", cursor: "#d4d4d4", selectionBackground: "#264f78" },
  light: {
    background: "#ffffff", foreground: "#1f1f1f", cursor: "#1f1f1f", selectionBackground: "#add6ff",
    black: "#000000", white: "#7f7f7f", brightWhite: "#3f3f3f", yellow: "#946b00", brightYellow: "#7a5a00",
  },
};

const fitVisible = (fit: FitAddon | null, host: HTMLElement | null) => { if (host?.offsetParent) fit?.fit(); };

export function Terminal({ ref, visible, theme }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const xterm = useRef<Xterm | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const shell = useRef<Shell | null>(null);

  useImperativeHandle(ref, () => ({
    run: async (command) => shell.current?.run(command),
    type: (text) => shell.current?.type(text),
    foreground: async () => shell.current?.foreground() ?? null,
    focus: () => xterm.current?.focus(),
  }), []);

  useEffect(() => {
    const term = new Xterm({
      convertEol: true,
      cursorBlink: true,
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      fontSize: 13,
      theme: themes[theme],
    });
    const addon = new FitAddon();
    term.loadAddon(addon);
    term.open(host.current!);
    addon.fit();
    const started = new Shell(term);
    [xterm.current, fit.current, shell.current] = [term, addon, started];
    const resized = new ResizeObserver(() => fitVisible(addon, host.current));
    resized.observe(host.current!);
    return () => {
      resized.disconnect();
      started.dispose();
      term.dispose();
    };
  }, []);

  useEffect(() => { if (xterm.current) xterm.current.options.theme = themes[theme]; }, [theme]);
  useEffect(() => { if (visible) fitVisible(fit.current, host.current); }, [visible]);

  return <div className="terminal" ref={host} />;
}
