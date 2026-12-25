import { useEffect, useState } from "react";

export function load<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : (JSON.parse(v) as T);
  } catch {
    return fallback;
  }
}

export const store = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));

export function usePersisted<T>(key: string, fallback: T, enabled = true) {
  const [value, setValue] = useState<T>(() => (enabled ? load(key, fallback) : fallback));
  useEffect(() => { if (enabled) store(key, value); }, [key, value, enabled]);
  return [value, setValue] as const;
}
