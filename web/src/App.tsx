import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Files, Package, Play, Hammer, SquareTerminal, X, Loader2, Settings } from "lucide-react";
import { kernel, type Entry } from "./lib/kernel";
import { parseDiagnostics, type Diagnostic } from "./lib/diagnostics";
import { Editor } from "./components/Editor";
import { FileTree } from "./components/FileTree";
import { Packages } from "./components/Packages";
import { Terminal, type TerminalHandle } from "./components/Terminal";
import { lsp, pathOf, type LspDiagnostic } from "./lib/lsp";

const fromLsp = (file: string, d: LspDiagnostic): Diagnostic => ({
  file,
  line: d.range.start.line + 1,
  col: d.range.start.character,
  endLine: d.range.end.line + 1,
  endCol: d.range.end.character,
  severity: d.severity === 1 || d.severity === undefined ? "error" : d.severity === 2 ? "warning" : "info",
  message: d.message,
});

type Side = "files" | "packages" | null;
type Bottom = "terminal" | "output" | "problems";
type Open = { text: string; saved: string };

const proxyKey = "ocaml-web-proxy";
const defaultProxy = import.meta.env.VITE_OW_PROXY ?? (import.meta.env.DEV || location.hostname === "localhost" ? `${location.origin}/proxy/` : "");

function flatten(es: Entry[], out: Entry[] = []) {
  for (const e of es) { out.push(e); if (e.children) flatten(e.children, out); }
  return out;
}

export function App() {
  const [status, setStatus] = useState<"booting" | "ready" | "error">("booting");
  const [progress, setProgress] = useState("Starting");
  const [tree, setTree] = useState<Entry[]>([]);
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [files, setFiles] = useState<Record<string, Open>>({});
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [output, setOutput] = useState("");
  const [side, setSide] = useState<Side>("files");
  const [bottom, setBottom] = useState<Bottom>("terminal");
  const [busy, setBusy] = useState(false);
  const [pkgVersion, setPkgVersion] = useState(0);
  const [lspDiags, setLspDiags] = useState<Record<string, Diagnostic[]>>({});
  const [lspState, setLspState] = useState<"off" | "starting" | "ready" | "failed">("off");
  const [goto, setGoto] = useState<{ path: string; line: number; col: number } | null>(null);
  const term = useRef<TerminalHandle>(null);
  const outRef = useRef<HTMLPreElement>(null);
  const filesRef = useRef(files);
  filesRef.current = files;

  const refreshTree = useCallback(() => kernel.tree("/work").then(setTree), []);

  const open = useCallback(async (path: string) => {
    if (!filesRef.current[path]) {
      const text = await kernel.read(path);
      setFiles((f) => ({ ...f, [path]: { text, saved: text } }));
    }
    setTabs((t) => (t.includes(path) ? t : [...t, path]));
    setActive(path);
  }, []);

  useEffect(() => {
    const off = kernel.on((m) => { if (m.t === "progress") setProgress(m.msg); });
    kernel.start(localStorage.getItem(proxyKey) ?? defaultProxy)
      .then(async () => {
        setStatus("ready");
        const t = await kernel.tree("/work");
        setTree(t);
        const main = flatten(t).find((e) => e.path.endsWith("/bin/main.ml"));
        lsp.onDiagnostics = (uri, ds) => setLspDiags((m) => ({ ...m, [pathOf(uri)]: ds.map((d) => fromLsp(pathOf(uri), d)) }));
        setLspState("starting");
        for (const e of flatten(t).filter((e) => e.path.endsWith("/dune-project"))) {
          const { finished } = await kernel.exec(["dune", "build"], () => {}, { cwd: e.path.slice(0, e.path.lastIndexOf("/")) });
          await finished;
        }
        lsp.start().then(() => setLspState("ready"), () => setLspState("failed"));
        if (main) open(main.path);
      })
      .catch((e) => { setStatus("error"); setProgress(String(e.message ?? e)); });
    return () => { off(); };
  }, [open]);

  useEffect(() => { if (outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight; }, [output]);

  useEffect(() => {
    const off = kernel.on(async (m) => {
    if (m.t !== "exit" && m.t !== "changed") return;
    refreshTree();
    for (const [path, f] of Object.entries(filesRef.current)) {
      if (f.text !== f.saved) continue;
      const text = await kernel.read(path).catch(() => null);
      if (text !== null && text !== f.saved) setFiles((fs) => (fs[path]?.text === fs[path]?.saved ? { ...fs, [path]: { text, saved: text } } : fs));
    }
    });
    return () => { off(); };
  }, [refreshTree]);

  const save = useCallback(async (path: string) => {
    const f = filesRef.current[path];
    if (!f || f.text === f.saved) return;
    await kernel.write(path, f.text);
    setFiles((fs) => ({ ...fs, [path]: { ...fs[path], saved: f.text } }));
  }, []);
  const saveAll = useCallback(async () => { for (const p of Object.keys(filesRef.current)) await save(p); }, [save]);

  const allPaths = useMemo(() => new Set(flatten(tree).map((e) => e.path)), [tree]);
  const projectRoot = useCallback((path: string | null) => {
    let d = path ? path.slice(0, path.lastIndexOf("/")) : "/work";
    while (d.startsWith("/work")) {
      if (allPaths.has(d + "/dune-project")) return d;
      d = d.slice(0, d.lastIndexOf("/"));
    }
    const first = [...allPaths].find((p) => p.endsWith("/dune-project"));
    return first ? first.slice(0, first.lastIndexOf("/")) : "/work";
  }, [allPaths]);

  const runLogged = useCallback(async (argv: string[], cwd: string) => {
    setBusy(true);
    setBottom("output");
    setOutput((o) => o + `$ ${argv.join(" ")}\n`);
    let text = "";
    try {
      const { finished } = await kernel.exec(argv, (d) => { text += d; setOutput((o) => o + d); }, { cwd });
      const code = await finished;
      setOutput((o) => o + (code === 0 ? "" : `[exit ${code}]\n`));
      return { code, text };
    } finally {
      setBusy(false);
    }
  }, []);

  const build = useCallback(async () => {
    await saveAll();
    const root = projectRoot(active);
    const { code, text } = await runLogged(["dune", "build"], root);
    const ds = parseDiagnostics(text, root);
    setDiagnostics(ds);
    if (code === 0) setOutput((o) => o + "Build succeeded.\n");
    else if (ds.length) setBottom("problems");
    refreshTree();
    return code;
  }, [active, projectRoot, refreshTree, runLogged, saveAll]);

  const run = useCallback(async () => {
    if ((await build()) !== 0) return;
    const root = projectRoot(active);
    const exes: string[] = await kernel.call("executables", root);
    if (!exes.length) { setOutput((o) => o + "No executable to run.\n"); return; }
    const dir = active ? active.slice(root.length + 1, active.lastIndexOf("/")) : "";
    const exe = exes.find((e) => e.startsWith(`_build/default/${dir}/`)) ?? exes.find((e) => e.includes("/bin/")) ?? exes[0];
    setBottom("terminal");
    term.current?.run(`cd ${root} && ./${exe}`);
  }, [active, build, projectRoot]);

  const runOpam = useCallback(async (args: string[]) => {
    const { code } = await runLogged(["opam", ...args], "/work");
    setPkgVersion((v) => v + 1);
    return code;
  }, [runLogged]);

  const close = (path: string) => {
    lsp.close(path);
    setTabs((t) => {
      const n = t.filter((p) => p !== path);
      if (active === path) setActive(n[n.length - 1] ?? null);
      return n;
    });
  };

  const newEntry = async (dir: string, folder: boolean) => {
    const name = prompt(folder ? "Folder name" : "File name");
    if (!name) return;
    const path = `${dir}/${name}`;
    if (folder) await kernel.mkdir(path);
    else { await kernel.write(path, ""); }
    await refreshTree();
    if (!folder) open(path);
  };
  const remove = async (path: string) => {
    if (!confirm(`Delete ${path}?`)) return;
    await kernel.remove(path);
    setTabs((t) => t.filter((p) => !p.startsWith(path)));
    if (active?.startsWith(path)) setActive(null);
    refreshTree();
  };
  const rename = async (path: string) => {
    const name = prompt("New name", path.split("/").pop());
    if (!name) return;
    const to = path.slice(0, path.lastIndexOf("/") + 1) + name;
    await kernel.rename(path, to);
    setTabs((t) => t.map((p) => (p === path ? to : p)));
    setFiles((fs) => { const n = { ...fs }; if (n[path]) { n[to] = n[path]; delete n[path]; } return n; });
    if (active === path) setActive(to);
    refreshTree();
  };
  const settings = () => {
    const v = prompt("CORS proxy prefix for downloads (e.g. https://proxy.example/), used for hosts without CORS headers", localStorage.getItem(proxyKey) ?? defaultProxy);
    if (v !== null) { localStorage.setItem(proxyKey, v); alert("Reload the page to use it."); }
  };

  const current = active ? files[active] : null;
  const fileDiags = active && lspDiags[active] ? lspDiags[active] : diagnostics.filter((d) => d.file === active);
  const problems = useMemo(() => {
    const seen = new Set<string>();
    return [...Object.values(lspDiags).flat(), ...diagnostics].filter((d) => {
      const k = `${d.file}:${d.line}:${d.col}:${d.message}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }, [lspDiags, diagnostics]);
  const gotoDefinition = async (path: string, line: number, col: number) => {
    await open(path);
    setGoto({ path, line, col });
  };

  if (status !== "ready") {
    return (
      <div className="boot">
        <div className="boot-title">OCaml Web</div>
        {status === "booting" ? <div className="boot-msg"><Loader2 className="spin" size={16} /> {progress}…</div> : <div className="boot-error">{progress}</div>}
        {status === "error" && <div className="boot-hint">This page needs WebAssembly JSPI and memory64 (Chrome or Edge 137 or later).</div>}
      </div>
    );
  }

  return (
    <div className="app">
      <div className="topbar">
        <span className="brand">OCaml Web</span>
        <button disabled={busy} onClick={build} title="dune build"><Hammer size={14} /> Build</button>
        <button disabled={busy} onClick={run} title="Build and run the executable"><Play size={14} /> Run</button>
        <button onClick={() => { setBottom("terminal"); term.current?.run("ocaml"); }} title="OCaml toplevel in the terminal"><SquareTerminal size={14} /> Toplevel</button>
        <span className="topbar-status">
          {busy && <><Loader2 className="spin" size={14} /> working</>}
          <span className={"lsp-state " + lspState} title="ocaml-lsp-server">
            {lspState === "starting" ? <><Loader2 className="spin" size={12} /> starting ocaml-lsp</> : lspState === "ready" ? "ocaml-lsp" : lspState === "failed" ? "ocaml-lsp failed" : ""}
          </span>
        </span>
      </div>
      <div className="main">
        <div className="activity">
          <Files className={side === "files" ? "on" : ""} size={22} onClick={() => setSide(side === "files" ? null : "files")} />
          <Package className={side === "packages" ? "on" : ""} size={22} onClick={() => setSide(side === "packages" ? null : "packages")} />
          <div className="spacer" />
          <Settings size={20} onClick={settings} />
        </div>
        {side === "files" && (
          <FileTree tree={tree} active={active} onOpen={open} onRefresh={refreshTree}
            onNewFile={(d) => newEntry(d, false)} onNewFolder={(d) => newEntry(d, true)} onDelete={remove} onRename={rename} />
        )}
        {side === "packages" && <Packages busy={busy} runOpam={runOpam} version={pkgVersion} />}
        <div className="center">
          <div className="tabs">
            {tabs.map((p) => {
              const f = files[p];
              const dirty = f && f.text !== f.saved;
              return (
                <div key={p} className={"tab" + (p === active ? " active" : "")} onClick={() => setActive(p)} title={p}>
                  {p.split("/").pop()}{dirty ? " ●" : ""}
                  <X size={12} onClick={(e) => { e.stopPropagation(); close(p); }} />
                </div>
              );
            })}
          </div>
          {active && current ? (
            <Editor key={active} path={active} text={current.text} diagnostics={fileDiags}
              onChange={(text) => setFiles((fs) => ({ ...fs, [active]: { ...fs[active], text } }))}
              onSave={() => save(active)}
              extraKeys={[{ key: "Mod-b", run: () => { build(); return true; } }, { key: "Mod-Enter", run: () => { run(); return true; } }]}
              goto={goto && goto.path === active ? goto : null} onDefinition={gotoDefinition} />
          ) : (
            <div className="empty">Open a file from the explorer. Ctrl+S saves, Ctrl+B builds, Ctrl+Enter runs.</div>
          )}
          <div className="bottom">
            <div className="bottom-tabs">
              {(["terminal", "output", "problems"] as Bottom[]).map((b) => (
                <span key={b} className={bottom === b ? "on" : ""} onClick={() => { setBottom(b); if (b === "terminal") term.current?.focus(); }}>
                  {b.toUpperCase()}{b === "problems" && problems.length ? ` (${problems.length})` : ""}
                </span>
              ))}
              {bottom === "output" && <span className="clear" onClick={() => setOutput("")}>clear</span>}
            </div>
            <div className="bottom-body">
              <div style={{ display: bottom === "terminal" ? "block" : "none", height: "100%" }}><Terminal ref={term} visible={bottom === "terminal"} /></div>
              {bottom === "output" && <pre className="output" ref={outRef}>{output}</pre>}
              {bottom === "problems" && (
                <div className="problems">
                  {problems.length === 0 && <div className="muted">No problems.</div>}
                  {problems.map((d, i) => (
                    <div key={i} className={"problem " + d.severity} onClick={() => gotoDefinition(d.file, d.line, d.col)}>
                      <span className="where">{d.file.replace("/work/", "")}:{d.line}:{d.col}</span>
                      <pre>{d.message}</pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
