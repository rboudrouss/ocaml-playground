import { useEffect, useState } from "react";
import { link, temporary } from "../share/link";
import { load, store } from "../ui/usePersisted";

export type Mode = "repl" | "project";

const MODE_KEY = "ocaml-playground-mode";
const linksToFiles = link.files || link.open.length > 0 || !!link.example;

export const linkedReplFile = link.mode !== "project" && linksToFiles && link.file?.endsWith(".ml") ? link.file : null;

export const initialMode: Mode =
  link.mode ?? (linkedReplFile ? "repl" : linksToFiles || link.file ? "project" : load<Mode>(MODE_KEY, "repl"));
export const storeMode = (mode: Mode) => store(MODE_KEY, mode);

export function useMode(mobile: boolean) {
  const [mode, setModeState] = useState(initialMode);
  const [replOpened, setReplOpened] = useState(initialMode === "repl");
  useEffect(() => { if (!temporary) storeMode(mode); }, [mode]);
  const setMode = (m: Mode) => {
    setModeState(m);
    if (m === "repl") setReplOpened(true);
  };
  return { mode, setMode, inRepl: mode === "repl" || mobile, replOpened: replOpened || mobile };
}
