import { useCallback, useState } from "react";
import type { Exclusive } from "../app/useJobs";
import { WORK, parentOf } from "../files/paths";
import { type Diagnostic, parseDiagnostics } from "../kernel/diagnostics";
import { kernel } from "../kernel/kernel";
import { lsp } from "../kernel/lsp";
import type { BottomPanelState } from "./useBottomPanel";
import type { Workspace } from "./useWorkspace";

type Options = { workspace: Workspace; bottom: BottomPanelState; idle: () => Promise<void>; exclusive: Exclusive };

const isDuneConfig = (path: string) => /\/(dune|dune-project|dune-workspace|[^/]+\.opam)$/.test(path);

async function projectOnDisk(path: string) {
  let dir = parentOf(path);
  while (dir.startsWith(`${WORK}/`) && !(await kernel.exists(`${dir}/dune-project`))) dir = parentOf(dir);
  return dir.startsWith(`${WORK}/`) ? dir : null;
}

export function useBuild({ workspace, bottom, idle, exclusive }: Options) {
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const { active, openPaths, refreshTree, save, saveAll } = workspace;

  const refreshLsp = useCallback(() => { for (const p of openPaths()) lsp.refresh(p); }, [openPaths]);

  const recheck = useCallback(async (paths: string[]) => {
    const roots = new Set<string>();
    for (const p of paths) {
      const root = await projectOnDisk(p);
      if (root) roots.add(root);
    }
    if (!roots.size) return;
    await exclusive(async () => {
      for (const cwd of roots) await (await kernel.exec(["dune", "build", "@check"], () => {}, { cwd })).finished;
    });
    refreshLsp();
  }, [exclusive, refreshLsp]);

  const buildProjects = useCallback(async (roots: string[]) => {
    if (!roots.length) return;
    await exclusive(async () => {
      for (const cwd of roots) await (await kernel.exec(["dune", "build"], () => {}, { cwd })).finished;
    });
    lsp.refreshAll();
  }, [exclusive]);

  const saveAndCheck = async (path: string) => {
    if ((await save(path)) && isDuneConfig(path)) await recheck([path]);
  };

  const build = async () => {
    await saveAll();
    await idle();
    const root = workspace.buildRoot();
    const { code, text } = await bottom.exec(["dune", "build"], root);
    refreshLsp();
    const found = parseDiagnostics(text, root);
    setDiagnostics(found);
    if (code === 0) bottom.print("Build succeeded.\n");
    else if (found.length) bottom.show("problems");
    refreshTree();
    return code === 0;
  };

  const buildExecutable = async () => {
    if (!(await build())) return null;
    const root = workspace.buildRoot();
    const executables = await kernel.executables(root);
    if (!executables.length) {
      bottom.print("No executable to run.\n");
      return null;
    }
    const dir = active ? parentOf(active).slice(root.length + 1) : "";
    const path = executables.find((e) => e.startsWith(`_build/default/${dir}/`)) ?? executables.find((e) => e.includes("/bin/")) ?? executables[0];
    return { root, path };
  };

  return { diagnostics, recheck, buildProjects, saveAndCheck, build, buildExecutable };
}
