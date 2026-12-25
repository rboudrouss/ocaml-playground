import { type RefObject, useEffect, useRef } from "react";
import type { Origin } from "../files/files";
import { WORK } from "../files/paths";
import { kernel } from "../kernel/kernel";
import { useKernelEvents } from "../kernel/useKernelEvents";
import { ORIGINS_KEY, type Workspace } from "../project/useWorkspace";
import type { ReplHandle } from "../repl/Repl";
import { SCRATCH_FILE } from "../repl/scratch";
import { temporary, withoutLink } from "../share/link";
import { useLatest } from "../ui/useLatest";
import { type Notify, messageOf } from "../ui/useNotices";
import { load, store } from "../ui/usePersisted";
import { storeKeptCopy } from "./keptCopy";
import { update } from "./serviceWorker";
import { storeMode } from "./useMode";

const reload = () => location.reload();

type Options = { workspace: Workspace; repl: RefObject<ReplHandle | null>; inRepl: boolean; notify: Notify };

export function useSession({ workspace, repl, inRepl, notify }: Options) {
  const leaving = useRef(false);
  const staleShown = useRef(false);

  useKernelEvents((m) => {
    if (m.t !== "stale" || staleShown.current) return;
    staleShown.current = true;
    notify("Another tab changed your saved files or packages. Saving here overwrites its changes.", "error", { label: "Reload", run: reload });
  });

  useEffect(() => {
    addEventListener("hashchange", reload);
    return () => removeEventListener("hashchange", reload);
  }, []);

  const wouldLoseWork = useLatest(() =>
    !leaving.current && (workspace.hasUnsaved() || !!repl.current?.dirty() || (temporary && workspace.edited)));
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (wouldLoseWork.current()) e.preventDefault(); };
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [wouldLoseWork]);

  const saveEverything = async () => {
    await workspace.saveAll();
    await repl.current?.save();
  };

  const keep = async () => {
    await saveEverything();
    try {
      const { placed, previous } = await kernel.keep(inRepl);
      const destinations = new Map(placed.map(([from, to]) => [`${WORK}/${from}`, `${WORK}/${to}`]));
      const destinationOf = (path: string) => {
        const top = path.split("/").slice(0, 3).join("/");
        const to = destinations.get(top);
        return to ? to + path.slice(top.length) : null;
      };
      const kept = workspace.origins.flatMap((o): Origin[] => {
        const dir = destinationOf(o.dir);
        return dir ? [{ ...o, dir }] : [];
      });
      const others = load<Origin[]>(ORIGINS_KEY, []).filter((o) => !kept.some((k) => k.dir === o.dir));
      store(ORIGINS_KEY, [...others, ...kept]);
      const replCopy = inRepl ? destinationOf(SCRATCH_FILE) : null;
      const isReplFile = replCopy === SCRATCH_FILE;
      const active = replCopy ?? (workspace.active && destinationOf(workspace.active));
      storeKeptCopy({ placed, active, repl: isReplFile, previous });
      storeMode(isReplFile ? "repl" : "project");
      leaving.current = true;
      location.replace(withoutLink());
    } catch (e) {
      notify(`Keeping a copy failed: ${messageOf(e)}`, "error");
    }
  };

  const leave = () => {
    if (workspace.edited && !confirm("Leave this session? Its files and your changes will be lost.")) return;
    leaving.current = true;
    location.href = withoutLink();
  };

  const upgrade = async () => {
    if (temporary && workspace.edited && !confirm("Reloading loses this temporary session. Reload?")) return;
    await saveEverything();
    await kernel.flush();
    leaving.current = true;
    update();
  };

  return { keep, leave, upgrade };
}
