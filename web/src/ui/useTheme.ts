import { useCallback, useEffect } from "react";
import { usePersisted } from "./usePersisted";

export type Theme = "dark" | "light";

const systemTheme = (): Theme => (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");

export function useTheme() {
  const [theme, setTheme] = usePersisted<Theme>("ocaml-playground-theme", systemTheme());
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  const toggleTheme = useCallback(() => setTheme((t) => (t === "dark" ? "light" : "dark")), [setTheme]);
  return { theme, setTheme, toggleTheme };
}
