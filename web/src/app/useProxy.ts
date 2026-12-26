import { useCallback, useState } from "react";
import type { Notify } from "../ui/useNotices";

const PROXY_KEY = "ocaml-playground-proxy";
const defaultProxy: string = import.meta.env.VITE_OW_PROXY ?? `${location.origin}/proxy/`;

export function useProxy(notify: Notify) {
  const [proxy, setProxy] = useState(() => localStorage.getItem(PROXY_KEY) ?? defaultProxy);
  const changeProxy = useCallback((url: string) => {
    localStorage.setItem(PROXY_KEY, url);
    setProxy(url);
    notify("The new proxy applies after a reload", "info", { label: "Reload", run: () => location.reload() });
  }, [notify]);
  return [proxy, changeProxy] as const;
}
