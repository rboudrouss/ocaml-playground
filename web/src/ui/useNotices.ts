import { useCallback, useRef, useState } from "react";

export type Notice = { id: number; text: string; kind: "info" | "error"; action?: { label: string; run: () => void } };
export type Notify = (text: string, kind?: Notice["kind"], action?: Notice["action"]) => void;

const SHOWN_MAX = 4;
const INFO_MS = 5000;

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function useNotices() {
  const [notices, setNotices] = useState<Notice[]>([]);
  const lastId = useRef(0);
  const dismiss = useCallback((id: number) => setNotices((ns) => ns.filter((n) => n.id !== id)), []);
  const notify = useCallback<Notify>((text, kind = "info", action) => {
    const id = ++lastId.current;
    setNotices((ns) => [...ns.slice(1 - SHOWN_MAX), { id, text, kind, action }]);
    if (kind === "info" && !action) setTimeout(() => dismiss(id), INFO_MS);
  }, [dismiss]);
  return { notices, notify, dismiss };
}
