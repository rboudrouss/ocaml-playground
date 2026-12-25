import { useEffect } from "react";
import { useLatest } from "../ui/useLatest";
import { type KernelEvent, kernel } from "./kernel";

export function useKernelEvents(onEvent: (event: KernelEvent) => void) {
  const latest = useLatest(onEvent);
  useEffect(() => {
    const off = kernel.on((event) => latest.current(event));
    return () => { off(); };
  }, [latest]);
}
