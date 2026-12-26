import type { ReactNode } from "react";
import { ExternalLink, Hammer, Loader2, Play, Share2, Square, SquareTerminal } from "lucide-react";
import type { ServerState } from "../kernel/useLanguageServer";
import { link, standaloneUrl } from "../share/link";
import type { Mode } from "./useMode";

type Props = {
  mobile: boolean;
  inRepl: boolean;
  onMode: (mode: Mode) => void;
  onShare: () => void;
  actions: ReactNode;
  children: ReactNode;
};

export function TopBar({ mobile, inRepl, onMode, onShare, actions, children }: Props) {
  return (
    <div className="topbar">
      <span className="brand">OCaml Playground</span>
      {!mobile && (
        <div className="segmented modes">
          <button className={inRepl ? "on" : ""} onClick={() => onMode("repl")} title="One file, evaluated phrase by phrase">REPL</button>
          <button className={inRepl ? "" : "on"} onClick={() => onMode("project")} title="Files, dune projects and a terminal">Project</button>
        </div>
      )}
      {actions}
      {!link.embed && <button onClick={onShare} title="A link to these files"><Share2 size={14} />{!mobile && " Share"}</button>}
      <span className="topbar-status">
        {children}
        {link.embed && <a className="open-full" href={standaloneUrl()} target="_blank" rel="noreferrer">{mobile ? "Open" : "Open in OCaml Playground"} <ExternalLink size={12} /></a>}
      </span>
    </div>
  );
}

export function ReplActions({ running, primary, onRun, onStop }: { running: boolean; primary: boolean; onRun: () => void; onStop: () => void }) {
  return running
    ? <button onClick={onStop} title="Interrupt the evaluation"><Square size={14} /> Stop</button>
    : <button className={primary ? "primary" : ""} onClick={onRun} title="Evaluate the file from the start (Ctrl+Enter)"><Play size={14} /> Run</button>;
}

export function ProjectActions({ busy, onBuild, onRun, onToplevel }: { busy: boolean; onBuild: () => void; onRun: () => void; onToplevel: () => void }) {
  return (
    <>
      <button disabled={busy} onClick={onBuild} title="dune build (Ctrl+B)"><Hammer size={14} /> Build</button>
      <button disabled={busy} onClick={onRun} title="Build and run the executable (Ctrl+Enter)"><Play size={14} /> Run</button>
      <button onClick={onToplevel} title="OCaml toplevel with the project's libraries. Shift+Enter in the editor sends the selection to it"><SquareTerminal size={14} /> Toplevel</button>
    </>
  );
}

export function BusyStatus({ compact }: { compact: boolean }) {
  return <><Loader2 className="spin" size={14} />{!compact && " working"}</>;
}

const serverLabels: Record<ServerState, ReactNode> = {
  off: "",
  starting: <><Loader2 className="spin" size={12} /> starting ocaml-lsp</>,
  ready: "ocaml-lsp",
  failed: "ocaml-lsp failed",
};

export function ServerStatus({ state, compact }: { state: ServerState; compact: boolean }) {
  return compact
    ? <span className={"lsp-dot " + state} title={`ocaml-lsp-server: ${state}`} />
    : <span className={"lsp-state " + state} title="ocaml-lsp-server">{serverLabels[state]}</span>;
}

export function UpgradeButton({ compact, onUpgrade }: { compact: boolean; onUpgrade: () => void }) {
  return (
    <button className="badge" title="A new version is ready. Reload to use it" onClick={onUpgrade}>
      {compact ? "New" : "New version"}
    </button>
  );
}
