import { useEffect, useMemo, useState } from "react";
import { Check, Download, ListFilter, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { kernel, type Packages as Pkgs } from "../kernel/kernel";
import { usePersisted } from "../ui/usePersisted";

type Props = { busy: boolean; fetchingIndex: boolean; runOpam: (args: string[]) => Promise<number>; version: number };

export function Packages({ busy, fetchingIndex, runOpam, version }: Props) {
  const [pkgs, setPkgs] = useState<Pkgs | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [versions, setVersions] = useState<string[]>([]);
  const [choice, setChoice] = useState("");
  const [requestedOnly, setRequestedOnly] = usePersisted("ocaml-playground-requested-only", false);

  const refresh = () => kernel.packages().then(setPkgs);
  useEffect(() => { refresh(); }, [version]);
  useEffect(() => {
    if (!selected) return;
    kernel.versions(selected).then((vs) => { setVersions(vs); setChoice(""); });
  }, [selected]);

  const shown = useMemo(() => {
    if (!pkgs) return [];
    const q = query.trim().toLowerCase();
    const inst = requestedOnly ? pkgs.roots : Object.keys(pkgs.installed);
    const all = pkgs.names.length ? pkgs.names : inst;
    const list = q ? all.filter((n) => n.includes(q)) : [...inst];
    return list.sort((a, b) => (q ? (a.startsWith(q) ? 0 : 1) - (b.startsWith(q) ? 0 : 1) || a.localeCompare(b) : a.localeCompare(b))).slice(0, 300);
  }, [pkgs, query, requestedOnly]);

  const noIndex = pkgs && pkgs.names.length === 0;
  return (
    <div className="side-panel">
      <div className="side-title">
        <span>PACKAGES</span>
        <span className="side-actions">
          <span className={requestedOnly ? "on" : ""} title={requestedOnly ? "Show all the installed packages" : "Show only the packages you installed"}
            onClick={() => setRequestedOnly(!requestedOnly)}><ListFilter size={15} /></span>
          <RefreshCw size={14} onClick={() => !busy && !fetchingIndex && runOpam(["update"]).then(refresh)} />
        </span>
      </div>
      {noIndex ? (
        <div className="pkg-empty">
          {fetchingIndex ? (
            <p><Loader2 className="spin" size={12} /> Fetching the opam index…</p>
          ) : (
            <>
              <p>No package index yet.</p>
              <button disabled={busy} onClick={() => runOpam(["update"]).then(refresh)}>Fetch the opam index</button>
            </>
          )}
        </div>
      ) : (
        <>
          <input className="pkg-search" placeholder="Search opam packages" value={query} onChange={(e) => setQuery(e.target.value)} />
          {!query && <div className="pkg-hint">{requestedOnly ? "Packages you installed, without their dependencies" : "Installed packages"}. Type to search the {pkgs?.names.length ?? 0} packages of opam-repository.</div>}
        </>
      )}
      <div className="pkg-list">
        {shown.map((n) => {
          const inst = pkgs?.installed[n];
          const isBase = pkgs?.base.includes(n);
          return (
            <div key={n} className={"pkg-row" + (selected === n ? " selected" : "")} onClick={() => setSelected(n === selected ? null : n)}>
              <div className="pkg-line">
                <span className="pkg-name">{n}</span>
                {inst && <span className="pkg-installed"><Check size={12} /> {inst}</span>}
              </div>
              {selected === n && (
                <div className="pkg-detail" onClick={(e) => e.stopPropagation()}>
                  {versions.length > 0 && (
                    <select value={choice} onChange={(e) => setChoice(e.target.value)}>
                      <option value="">latest compatible</option>
                      {[...versions].reverse().map((v) => <option key={v} value={v}>{v}</option>)}
                    </select>
                  )}
                  <button disabled={busy} onClick={() => runOpam(["install", choice ? `${n}.${choice}` : n]).then(refresh)}>
                    <Download size={12} /> Install
                  </button>
                  {inst && !isBase && (
                    <button disabled={busy} onClick={() => runOpam(["remove", n]).then(refresh)}><Trash2 size={12} /> Remove</button>
                  )}
                  <button disabled={busy} onClick={() => runOpam(["show", n])}>Info</button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
