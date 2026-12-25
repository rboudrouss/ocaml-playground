import { useCallback, useState } from "react";
import { type Diagnostic, fromLsp } from "./diagnostics";
import { lsp, pathOf } from "./lsp";

export type ServerState = "off" | "starting" | "ready" | "failed";

export function useLanguageServer() {
  const [state, setState] = useState<ServerState>("off");
  const [diagnostics, setDiagnostics] = useState<Record<string, Diagnostic[]>>({});

  const listen = useCallback(() => {
    lsp.onDiagnostics = (uri, ds) => {
      const path = pathOf(uri);
      setDiagnostics((all) => ({ ...all, [path]: ds.map((d) => fromLsp(path, d)) }));
    };
    setState("starting");
  }, []);
  const start = useCallback(() => lsp.start().then(() => setState("ready"), () => setState("failed")), []);

  return { state, diagnostics, listen, start };
}
