import { useCallback, useState } from "react";
import type { Exclusive } from "../app/useJobs";
import { kernel } from "../kernel/kernel";

export type BottomTab = "terminal" | "output" | "problems";
export type LoggedExec = (argv: string[], cwd: string) => Promise<{ code: number; text: string }>;
export type BottomPanelState = ReturnType<typeof useBottomPanel>;

const OUTPUT_MAX = 1_000_000;

export function useBottomPanel(hold: Exclusive) {
  const [tab, show] = useState<BottomTab>("terminal");
  const [output, setOutput] = useState("");

  const print = useCallback((text: string) => setOutput((o) => (o + text).slice(-OUTPUT_MAX)), []);
  const clear = useCallback(() => setOutput(""), []);

  const exec = useCallback<LoggedExec>((argv, cwd) => hold(async () => {
    show("output");
    print(`$ ${argv.join(" ")}\n`);
    let text = "";
    const { finished } = await kernel.exec(argv, (d) => { text += d; print(d); }, { cwd });
    const code = await finished;
    if (code !== 0) print(`[exit ${code}]\n`);
    return { code, text };
  }), [hold, print]);

  return { tab, show, output, print, clear, exec };
}
