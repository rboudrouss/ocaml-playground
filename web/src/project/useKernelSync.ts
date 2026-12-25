import { useEffect, useRef } from "react";
import { useKernelEvents } from "../kernel/useKernelEvents";
import type { Workspace } from "./useWorkspace";

const RECHECK_MS = 500;

type Options = {
  workspace: Workspace;
  settled: boolean;
  onPackages: () => void;
  recheck: (paths: string[]) => Promise<void>;
};

export function useKernelSync({ workspace, settled, onPackages, recheck }: Options) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  useKernelEvents((m) => {
    if (m.t === "exit" || m.t === "changed") {
      if (settled) workspace.markEdited();
      workspace.refresh();
    } else if (m.t === "packages" && settled) {
      onPackages();
      clearTimeout(timer.current);
      timer.current = setTimeout(() => recheck(workspace.openPaths()), RECHECK_MS);
    }
  });
}
