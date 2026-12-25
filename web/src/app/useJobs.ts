import { useCallback, useRef, useState } from "react";

export type Exclusive = <T>(job: () => Promise<T>) => Promise<T>;

const POLL_MS = 100;

export function useJobs() {
  const [busy, setBusy] = useState(false);
  const isBusy = useRef(false);

  const idle = useCallback(async () => {
    while (isBusy.current) await new Promise((r) => setTimeout(r, POLL_MS));
  }, []);

  const hold = useCallback<Exclusive>(async (job) => {
    isBusy.current = true;
    setBusy(true);
    try {
      return await job();
    } finally {
      isBusy.current = false;
      setBusy(false);
    }
  }, []);

  const exclusive = useCallback<Exclusive>(async (job) => {
    await idle();
    return hold(job);
  }, [idle, hold]);

  return { busy, idle, hold, exclusive };
}
