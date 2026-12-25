import { useCallback, useState } from "react";
import { kernel } from "../kernel/kernel";
import { ensureIndex } from "../kernel/packageIndex";
import type { LoggedExec } from "../project/useBottomPanel";
import type { Notify } from "../ui/useNotices";

export const packageName = (versioned: string) => versioned.split(".")[0];

export function usePackages(exec: LoggedExec, notify: Notify) {
  const [version, setVersion] = useState(0);
  const [fetchingIndex, setFetchingIndex] = useState(false);
  const changed = useCallback(() => setVersion((v) => v + 1), []);

  const opam = useCallback(async (args: string[]) => {
    const { code } = await exec(["opam", ...args], "/work");
    changed();
    return code;
  }, [exec, changed]);

  const install = useCallback(async (wanted: string[]) => {
    const { installed } = await kernel.packages();
    const missing = wanted.filter((n) => installed[packageName(n)] === undefined);
    if (!missing.length) return;
    if (!(await ensureIndex(exec))) return;
    if ((await opam(["install", ...missing])) !== 0) notify(`Installing ${missing.join(" ")} failed. See the output`, "error");
  }, [exec, opam, notify]);

  const fetchIndex = useCallback(async () => {
    setFetchingIndex(true);
    await ensureIndex().catch(() => false);
    setFetchingIndex(false);
    changed();
  }, [changed]);

  return { version, fetchingIndex, changed, opam, install, fetchIndex };
}
