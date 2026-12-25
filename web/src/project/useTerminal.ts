import { useRef } from "react";
import { WORK } from "../files/paths";
import { kernel } from "../kernel/kernel";
import type { TerminalHandle } from "../terminal/Terminal";
import type { BottomPanelState } from "./useBottomPanel";
import type { Workspace } from "./useWorkspace";

const INIT_FILE = "/tmp/ocamlinit.ml";
const START_TRIES = 200;
const START_DELAY = 50;

type Options = {
  workspace: Workspace;
  bottom: BottomPanelState;
  idle: () => Promise<void>;
  buildExecutable: () => Promise<{ root: string; path: string } | null>;
};

const isToplevel = async (terminal: TerminalHandle) =>
  ((await terminal.foreground())?.argv ?? []).some((a) => /(^|\/)ocaml$/.test(a));

const hasTopfind = async () =>
  (await kernel.exists("/opam/lib/toplevel/topfind")) || (await kernel.exists("/opam/lib/ocaml/topfind"));

const asPhrase = (code: string) => code.trimEnd() + (/;;\s*$/.test(code) ? "\n" : ";;\n");

export function useTerminal({ workspace, bottom, idle, buildExecutable }: Options) {
  const terminal = useRef<TerminalHandle>(null);

  const startToplevel = async (term: TerminalHandle) => {
    await idle();
    await workspace.saveAll();
    const project = workspace.projectOf(workspace.active);
    const init = [(await hasTopfind()) && '#use "topfind";;', project && '#use_output "dune top";;'].filter(Boolean).join("\n");
    await kernel.write(INIT_FILE, init + "\n");
    await term.run(`cd ${project ?? WORK} && ocaml -init ${INIT_FILE}`);
    for (let i = 0; i < START_TRIES && !(await isToplevel(term)); i++) await new Promise((r) => setTimeout(r, START_DELAY));
  };

  const toplevel = async (code?: string) => {
    const term = terminal.current;
    if (!term) return;
    bottom.show("terminal");
    if (!(await isToplevel(term))) await startToplevel(term);
    if (code) term.type(asPhrase(code));
    else term.focus();
  };

  const run = async () => {
    const executable = await buildExecutable();
    if (!executable) return;
    bottom.show("terminal");
    terminal.current?.run(`cd ${executable.root} && ./${executable.path}`);
  };

  return { terminal, toplevel, run };
}
