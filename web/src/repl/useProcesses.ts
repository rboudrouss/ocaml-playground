import { useRef, useState } from "react";
import { kernel } from "../kernel/kernel";
import { useLatest } from "../ui/useLatest";

export type Processes = ReturnType<typeof useProcesses>;

export function useProcesses(onRunning: (running: boolean) => void) {
  const [running, setRunningState] = useState(false);
  const isRunning = useRef(false);
  const stopped = useRef(false);
  const child = useRef<number | null>(null);
  const abandonWait = useRef(() => {});
  const latest = useLatest(onRunning);

  const setRunning = (r: boolean) => {
    isRunning.current = r;
    setRunningState(r);
    latest.current(r);
  };

  const whileRunning = async <T,>(work: () => Promise<T>) => {
    const nested = isRunning.current;
    if (!nested) setRunning(true);
    stopped.current = false;
    try {
      return await work();
    } finally {
      if (!nested) setRunning(false);
    }
  };

  const exec = async (argv: string[], cwd: string, onLog: (log: string) => void = () => {}) => {
    let log = "";
    const { pid, finished } = await kernel.exec(argv, (d) => { log += d; onLog(log); }, { cwd });
    child.current = pid;
    try {
      return { code: await finished, log };
    } finally {
      if (child.current === pid) child.current = null;
    }
  };

  const unlessStopped = <T,>(work: Promise<T>) =>
    Promise.race([work, new Promise<null>((resolve) => { abandonWait.current = () => resolve(null); })]);

  const stopChild = () => {
    stopped.current = true;
    abandonWait.current();
    if (child.current === null) return false;
    kernel.kill(child.current);
    return true;
  };

  return { running, isRunning, stopped, whileRunning, exec, unlessStopped, stopChild };
}
