import { type RefObject, useEffect } from "react";

export function useEscape(onEscape: () => void) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onEscape(); };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onEscape]);
}

export function useClickOutside(ref: RefObject<HTMLElement | null>, onOutside: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const down = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onOutside(); };
    addEventListener("mousedown", down, true);
    return () => removeEventListener("mousedown", down, true);
  }, [ref, onOutside, enabled]);
}
