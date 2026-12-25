import { useMemo, useRef, useState } from "react";
import type { Target } from "../editor/Editor";
import type { Diagnostic } from "../kernel/diagnostics";
import type { Workspace } from "./useWorkspace";

type Options = { workspace: Workspace; fromServer: Record<string, Diagnostic[]>; fromBuild: Diagnostic[] };

export type Problems = ReturnType<typeof useProblems>;

const keyOf = (d: Diagnostic) => `${d.file}:${d.line}:${d.col}:${d.message}`;

export function useProblems({ workspace: { active, open }, fromServer, fromBuild }: Options) {
  const [target, setTarget] = useState<(Target & { path: string }) | null>(null);
  const shown = useRef(-1);

  const all = useMemo(() => {
    const byKey = new Map<string, Diagnostic>();
    for (const d of [...Object.values(fromServer).flat(), ...fromBuild]) if (!byKey.has(keyOf(d))) byKey.set(keyOf(d), d);
    return [...byKey.values()];
  }, [fromServer, fromBuild]);

  const ofActive = useMemo(
    () => (active && fromServer[active]) || fromBuild.filter((d) => d.file === active),
    [active, fromServer, fromBuild],
  );

  const goTo = async (path: string, line: number, col: number) => {
    await open(path);
    setTarget({ path, line, col });
  };
  const show = (index: number) => {
    shown.current = index;
    const { file, line, col } = all[index];
    goTo(file, line, col);
  };
  const step = (by: 1 | -1) => {
    if (all.length) show((shown.current + by + all.length) % all.length);
  };

  return { all, ofActive, target: target?.path === active ? target : null, goTo, show, step };
}
