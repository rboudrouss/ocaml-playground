import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ExternalLink, Files, Hammer, Info, Loader2, Moon, Package, Play, Share2, Square, SquareTerminal, Sun, X } from "lucide-react";
import { kernel, type Entry } from "./lib/kernel";
import { parseDiagnostics, type Diagnostic } from "./lib/diagnostics";
import { Editor } from "./components/Editor";
import { FileTree } from "./components/FileTree";
import { Packages } from "./components/Packages";
import { Terminal, type TerminalHandle } from "./components/Terminal";
import { Notices, type Notice } from "./components/Notices";
import { ShareDialog } from "./components/ShareDialog";
import { ImportDialog } from "./components/ImportDialog";
import { SessionBadge } from "./components/SessionBadge";
import { AboutPanel } from "./components/AboutPanel";
import { Examples } from "./components/Examples";
import { Repl, type ReplHandle } from "./components/Repl";
import { KeyBar } from "./components/KeyBar";
import { SCRATCH, SCRATCH_FILE, ensureScratch } from "./lib/repl";
import { lsp, pathOf, type LspDiagnostic } from "./lib/lsp";
import { link, sharedFiles, standaloneUrl, temporary, withoutLink } from "./lib/share";
import { archiveFiles, type FileEntry, fingerprint, isArchive, type Origin, readDropped, readInput, splitTop } from "./lib/files";
import { fetchProject, type Project } from "./lib/github";
import { saveBlob, saveZip } from "./lib/download";
import { examples, type Example } from "./lib/examples";
import { load, store, usePersisted } from "./lib/persist";
import { systemTheme, type Theme } from "./lib/theme";
import { update, useUpdate } from "./lib/update";
import { target } from "./lib/wasm";
import { useKeyboard, useMobile } from "./lib/mobile";

const fromLsp = (file: string, d: LspDiagnostic): Diagnostic => ({
  file,
  line: d.range.start.line + 1,
  col: d.range.start.character,
  endLine: d.range.end.line + 1,
  endCol: d.range.end.character,
  severity: d.severity === 1 || d.severity === undefined ? "error" : d.severity === 2 ? "warning" : "info",
  message: d.message,
});

type Side = "files" | "packages" | "examples" | "about" | null;
type Sheet = "packages" | "about" | null;
type Bottom = "terminal" | "output" | "problems";
type Open = { text: string; saved: string };
type Ui = { tabs: string[]; active: string | null };
type Mode = "repl" | "project";

const OUTPUT_MAX = 1_000_000;
const appendOutput = (o: string, d: string) => (o.length + d.length > OUTPUT_MAX ? (o + d).slice(-OUTPUT_MAX) : o + d);
const proxyKey = "ocaml-web-proxy";
const originsKey = "ocaml-web-origins";
const keptKey = "ocaml-web-kept";
const modeKey = "ocaml-web-mode";
const defaultProxy = import.meta.env.VITE_OW_PROXY ?? `${location.origin}/proxy/`;
const saved = !temporary;
const initialMode: Mode = link.mode ?? (link.files || link.open.length || link.example || link.file ? "project" : load<Mode>(modeKey, "repl"));

const rel = (p: string) => p.replace(/^\/work\/?/, "");
const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const parent = (p: string) => p.slice(0, p.lastIndexOf("/")) || "/work";
const within = (p: string, dir: string) => p === dir || p.startsWith(dir + "/");
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

function flatten(es: Entry[], out: Entry[] = []) {
  for (const e of es) { out.push(e); if (e.children) flatten(e.children, out); }
  return out;
}

function mainFile(paths: string[], dir = "/work") {
  const mine = paths.filter((p) => within(p, dir));
  return mine.find((p) => p.endsWith("/bin/main.ml")) ?? mine.find((p) => p.endsWith("/main.ml")) ?? mine.find((p) => p.endsWith(".ml"));
}

function drag(e: React.MouseEvent, axis: "x" | "y", start: number, set: (n: number) => void, min: number, max: number, invert = false) {
  e.preventDefault();
  const origin = axis === "x" ? e.clientX : e.clientY;
  const move = (ev: MouseEvent) => {
    const d = (axis === "x" ? ev.clientX : ev.clientY) - origin;
    set(clamp(start + (invert ? -d : d), min, max));
  };
  const up = () => {
    removeEventListener("mousemove", move);
    removeEventListener("mouseup", up);
    document.body.classList.remove("dragging", axis);
  };
  document.body.classList.add("dragging", axis);
  addEventListener("mousemove", move);
  addEventListener("mouseup", up);
}

export function App() {
  const [status, setStatus] = useState<"booting" | "ready" | "error">("booting");
  const [progress, setProgress] = useState("Starting");
  const [tree, setTree] = useState<Entry[]>([]);
  const [, setUi] = usePersisted<Ui>("ocaml-web-tabs", { tabs: [], active: null }, saved);
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [files, setFiles] = useState<Record<string, Open>>({});
  const [diagnostics, setDiagnostics] = useState<Diagnostic[]>([]);
  const [output, setOutput] = useState("");
  const [side, setSide] = usePersisted<Side>("ocaml-web-side", "files", !link.embed);
  const [bottom, setBottom] = useState<Bottom>("terminal");
  const [sideWidth, setSideWidth] = usePersisted("ocaml-web-side-width", 260);
  const [bottomHeight, setBottomHeight] = usePersisted("ocaml-web-bottom-height", Math.round(innerHeight * 0.36));
  const [theme, setTheme] = usePersisted<Theme>("ocaml-web-theme", systemTheme());
  const [wrapPref, setWrap] = usePersisted("ocaml-web-wrap", false);
  const [proxy, setProxyState] = useState(() => localStorage.getItem(proxyKey) ?? defaultProxy);
  const [origins, setOrigins] = usePersisted<Origin[]>(originsKey, [], saved);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(busy);
  busyRef.current = busy;
  const [pkgVersion, setPkgVersion] = useState(0);
  const [lspDiags, setLspDiags] = useState<Record<string, Diagnostic[]>>({});
  const [lspState, setLspState] = useState<"off" | "starting" | "ready" | "failed">("off");
  const [goto, setGoto] = useState<{ path: string; line: number; col: number; n: number } | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [dialog, setDialog] = useState<"share" | "import" | null>(null);
  const [edited, setEdited] = useState(false);
  const newVersion = useUpdate();
  const mobile = useMobile();
  const wrap = mobile || wrapPref;
  const typing = useKeyboard(mobile);
  const [sheet, setSheet] = useState<Sheet>(null);
  const [mode, setModeState] = useState<Mode>(initialMode);
  const [replShown, setReplShown] = useState(initialMode === "repl");
  const [replRunning, setReplRunning] = useState(false);
  const repl = useRef<ReplHandle>(null);
  const inRepl = mode === "repl" || mobile;
  const term = useRef<TerminalHandle>(null);
  const outRef = useRef<HTMLPreElement>(null);
  const filesRef = useRef(files);
  filesRef.current = files;
  const settled = useRef(false);
  const leaving = useRef(false);
  const problemAt = useRef(-1);
  const noticeId = useRef(0);
  const staleShown = useRef(false);

  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => {
    const toggle = (e: KeyboardEvent) => {
      const z = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === "z" : e.code === "KeyZ";
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !z) return;
      e.preventDefault();
      e.stopPropagation();
      setWrap((w) => !w);
    };
    addEventListener("keydown", toggle, true);
    return () => removeEventListener("keydown", toggle, true);
  }, [setWrap]);
  useEffect(() => { if (saved) store(modeKey, mode); }, [mode]);
  useEffect(() => { if (status === "ready") setUi({ tabs, active }); }, [tabs, active, status, setUi]);

  const dismiss = useCallback((id: number) => setNotices((ns) => ns.filter((n) => n.id !== id)), []);
  const notify = useCallback((text: string, kind: Notice["kind"] = "info", action?: Notice["action"]) => {
    const id = ++noticeId.current;
    setNotices((ns) => [...ns.slice(-3), { id, text, kind, action }]);
    if (kind === "info" && !action) setTimeout(() => dismiss(id), 5000);
  }, [dismiss]);

  const refreshTree = useCallback(() => kernel.tree("/work").then(setTree), []);

  const open = useCallback(async (path: string) => {
    if (!filesRef.current[path]) {
      const text = await kernel.read(path);
      setFiles((f) => ({ ...f, [path]: { text, saved: text } }));
    }
    setTabs((t) => (t.includes(path) ? t : [...t, path]));
    setActive(path);
  }, []);

  const exclusive = useCallback(async <T,>(f: () => Promise<T>) => {
    while (busyRef.current) await new Promise((r) => setTimeout(r, 100));
    busyRef.current = true;
    setBusy(true);
    try {
      return await f();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, []);

  const runLogged = useCallback(async (argv: string[], cwd: string) => {
    setBusy(true);
    setBottom("output");
    setOutput((o) => appendOutput(o, `$ ${argv.join(" ")}\n`));
    let text = "";
    try {
      const { finished } = await kernel.exec(argv, (d) => { text += d; setOutput((o) => appendOutput(o, d)); }, { cwd });
      const code = await finished;
      setOutput((o) => o + (code === 0 ? "" : `[exit ${code}]\n`));
      return { code, text };
    } finally {
      setBusy(false);
    }
  }, []);

  const installPackages = useCallback(async (pkgs: string[]) => {
    const p = await kernel.packages();
    const missing = pkgs.filter((n) => p.installed[n.split(".")[0]] === undefined);
    if (!missing.length) return;
    if (p.names.length === 0 && (await runLogged(["opam", "update"], "/work")).code !== 0) return;
    const { code } = await runLogged(["opam", "install", ...missing], "/work");
    setPkgVersion((v) => v + 1);
    if (code !== 0) notify(`Installing ${missing.join(" ")} failed. See the output`, "error");
  }, [notify, runLogged]);

  const addProject = useCallback(async (p: Project, into = "/work"): Promise<Origin> => {
    const dir = await kernel.freeFolder(into, p.name, p.files);
    await kernel.importFiles(dir, p.files);
    const files = Object.fromEntries(p.files.map((f) => [f.path, fingerprint(f.data)]));
    return { dir, name: p.name, spec: p.spec, pinned: p.pinned, files };
  }, []);

  const addExample = useCallback(async (e: Example) => {
    const enc = new TextEncoder();
    const entries = Object.entries(e.files).map(([path, text]) => ({ path, data: enc.encode(text) }));
    const dir = await kernel.freeFolder("/work", e.name, entries);
    await kernel.importFiles(dir, entries);
    return dir;
  }, []);

  useEffect(() => {
    const off = kernel.on((m) => {
      if (m.t === "progress") setProgress(m.msg);
      if (m.t === "stale" && !staleShown.current) {
        staleShown.current = true;
        notify("Another tab changed your saved files or packages. Saving here overwrites its changes.", "error", { label: "Reload", run: () => location.reload() });
      }
    });
    (async () => {
      const shared = link.files ? await sharedFiles() : null;
      const outdated = await kernel.start(proxy, temporary);
      if (mobile && initialMode === "project" && temporary) notify("Projects open on a wider screen. On a phone, only the REPL is available");
      if (target === "wasm32") notify("This browser has no WebAssembly memory64, so OCaml runs in 32-bit mode with 31-bit ints");
      const opened: Origin[] = [];
      for (const spec of link.open) {
        try {
          setProgress(`Opening ${spec}`);
          opened.push(await addProject(await fetchProject(spec, proxy, (d, t) => setProgress(`Opening ${spec}: ${d}/${t} files`))));
        } catch (e) {
          notify(`${spec}: ${message(e)}`, "error");
        }
      }
      const enc = new TextEncoder();
      if (link.files && !shared) notify("Could not read the files in this link. It may have been cut off", "error");
      if (shared) await kernel.importFiles("/work", shared.files.map(([path, text]) => ({ path, data: enc.encode(text) })));
      const example = link.example ? examples.find((e) => e.name === link.example) : undefined;
      if (link.example && !example) notify(`No example named ${link.example}`, "error");
      const exampleDir = example ? await addExample(example) : null;
      if (initialMode === "repl" || mobile) await ensureScratch();
      let t = await kernel.tree("/work");
      if (temporary && t.length === 0) {
        await kernel.template();
        t = await kernel.tree("/work");
      }
      setTree(t);
      if (opened.length) setOrigins(opened);
      setStatus("ready");

      const kept: { placed: [string, string][]; active: string | null; repl?: boolean; previous?: string | null } =
        JSON.parse(sessionStorage.getItem(keptKey) ?? "null") ?? { placed: [], active: null };
      sessionStorage.removeItem(keptKey);
      if (kept.repl) notify(kept.previous ? `This is now your REPL file. Your previous one is in ${kept.previous}, in Project mode` : "This is now your REPL file");
      else if (kept.placed.length) notify(`Your copy is in ${kept.placed.map(([, to]) => to).join(", ")}`);
      const paths = flatten(t).filter((e) => !e.dir).map((e) => e.path);
      const first = [
        link.file && `/work/${link.file}`,
        shared?.active && `/work/${shared.active}`,
        example && `${exampleDir}/${example.main}`,
        kept.active ?? undefined,
        kept.placed.length ? mainFile(paths, `/work/${kept.placed[0][1]}`) : undefined,
      ].find((p): p is string => !!p && paths.includes(p));
      const restored = saved && !first ? load<Ui>("ocaml-web-tabs", { tabs: [], active: null }) : null;
      if (first) await open(first);
      else if (restored?.tabs.some((p) => paths.includes(p))) {
        for (const p of restored.tabs.filter((p) => paths.includes(p))) await open(p);
        if (restored.active && paths.includes(restored.active)) setActive(restored.active);
      } else {
        const main = mainFile(paths, opened[0]?.dir);
        if (main) await open(main);
      }

      const requested = [...link.pkg, ...(example?.pkg ?? [])];
      const named = new Set(requested.map((n) => n.split(".")[0]));
      const pkgs = [...outdated.filter((n) => !named.has(n.split(".")[0])), ...requested];
      if (outdated.length) notify("OCaml was updated since your packages were built. Reinstalling them");
      if (pkgs.length) await installPackages(pkgs);
      lsp.onDiagnostics = (uri, ds) => setLspDiags((m) => ({ ...m, [pathOf(uri)]: ds.map((d) => fromLsp(pathOf(uri), d)) }));
      setLspState("starting");
      busyRef.current = true;
      setBusy(true);
      try {
        const projects = flatten(t).filter((e) => e.path.endsWith("/dune-project"));
        if (initialMode === "repl") projects.sort((a, b) => Number(b.path === `${SCRATCH}/dune-project`) - Number(a.path === `${SCRATCH}/dune-project`));
        for (const e of projects) {
          const { finished } = await kernel.exec(["dune", "build"], () => {}, { cwd: parent(e.path) });
          await finished;
        }
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
      settled.current = true;
      lsp.start().then(() => setLspState("ready"), () => setLspState("failed"));
    })().catch((e) => { setStatus("error"); setProgress(message(e)); });
    return () => { off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { if (outRef.current) outRef.current.scrollTop = outRef.current.scrollHeight; }, [output]);

  useEffect(() => {
    const off = kernel.on(async (m) => {
      if (m.t !== "exit" && m.t !== "changed") return;
      if (settled.current) setEdited(true);
      refreshTree();
      for (const [path, f] of Object.entries(filesRef.current)) {
        if (f.text !== f.saved) continue;
        const text = await kernel.read(path).catch(() => null);
        if (text !== null && text !== f.saved) setFiles((fs) => (fs[path]?.text === fs[path]?.saved ? { ...fs, [path]: { text, saved: text } } : fs));
      }
    });
    return () => { off(); };
  }, [refreshTree]);

  useEffect(() => {
    const reload = () => location.reload();
    addEventListener("hashchange", reload);
    return () => removeEventListener("hashchange", reload);
  }, []);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      const dirty = Object.values(filesRef.current).some((f) => f.text !== f.saved) || !!repl.current?.dirty();
      if (!leaving.current && (dirty || (temporary && edited))) e.preventDefault();
    };
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [edited]);

  const recheck = useCallback(async (paths: string[]) => {
    const roots = new Set<string>();
    for (const p of paths) {
      let d = parent(p);
      while (d.startsWith("/work/") && !(await kernel.exists(`${d}/dune-project`))) d = parent(d);
      if (d.startsWith("/work/")) roots.add(d);
    }
    if (!roots.size) return;
    await exclusive(async () => {
      for (const root of roots) await (await kernel.exec(["dune", "build", "@check"], () => {}, { cwd: root })).finished;
    });
    for (const p of Object.keys(filesRef.current)) lsp.refresh(p);
  }, [exclusive]);

  const save = useCallback(async (path: string, configChanged?: (paths: string[]) => Promise<void>) => {
    const f = filesRef.current[path];
    if (!f || f.text === f.saved) return;
    await kernel.write(path, f.text);
    setEdited(true);
    setFiles((fs) => ({ ...fs, [path]: { ...fs[path], saved: f.text } }));
    if (configChanged && /\/(dune|dune-project|dune-workspace|[^/]+\.opam)$/.test(path)) void configChanged([path]);
  }, []);
  const saveAll = useCallback(async () => { for (const p of Object.keys(filesRef.current)) await save(p); }, [save]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = kernel.on((m) => {
      if (m.t !== "packages" || !settled.current) return;
      setPkgVersion((v) => v + 1);
      clearTimeout(timer);
      timer = setTimeout(() => void recheck(Object.keys(filesRef.current)), 500);
    });
    return () => { off(); clearTimeout(timer); };
  }, [recheck]);

  const allPaths = useMemo(() => new Set(flatten(tree).map((e) => e.path)), [tree]);
  const projectOf = useCallback((path: string | null) => {
    let d = path ? parent(path) : "/work";
    while (d.startsWith("/work/")) {
      if (allPaths.has(d + "/dune-project")) return d;
      d = parent(d);
    }
    return null;
  }, [allPaths]);
  const projectRoot = useCallback((path: string | null) => {
    const p = projectOf(path);
    if (p) return p;
    const first = [...allPaths].find((p) => p.endsWith("/dune-project"));
    return first ? parent(first) : "/work";
  }, [allPaths, projectOf]);

  const build = useCallback(async () => {
    await saveAll();
    while (busyRef.current) await new Promise((r) => setTimeout(r, 100));
    const root = projectRoot(active);
    const { code, text } = await runLogged(["dune", "build"], root);
    for (const p of Object.keys(filesRef.current)) lsp.refresh(p);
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

  const toplevel = useCallback(async (phrase?: string) => {
    const t = term.current;
    if (!t) return;
    setBottom("terminal");
    const inToplevel = async () => ((await t.foreground())?.argv ?? []).some((a) => /(^|\/)ocaml$/.test(a));
    if (!(await inToplevel())) {
      while (busyRef.current) await new Promise((r) => setTimeout(r, 100));
      await saveAll();
      const root = projectOf(active);
      const topfind = (await kernel.exists("/opam/lib/toplevel/topfind")) || (await kernel.exists("/opam/lib/ocaml/topfind"));
      const init = [topfind && '#use "topfind";;', root && '#use_output "dune top";;'].filter(Boolean).join("\n");
      await kernel.write("/tmp/ocamlinit.ml", init + "\n");
      await t.run(`cd ${root ?? "/work"} && ocaml -init /tmp/ocamlinit.ml`);
      for (let i = 0; i < 200 && !(await inToplevel()); i++) await new Promise((r) => setTimeout(r, 50));
    }
    if (phrase) t.type(/;;\s*$/.test(phrase) ? phrase.trimEnd() + "\n" : phrase.trimEnd() + ";;\n");
    else t.focus();
  }, [active, projectOf, saveAll]);
  const toplevelRef = useRef(toplevel);
  toplevelRef.current = toplevel;

  const runOpam = useCallback(async (args: string[]) => {
    const { code } = await runLogged(["opam", ...args], "/work");
    setPkgVersion((v) => v + 1);
    return code;
  }, [runLogged]);

  const close = (path: string) => {
    const f = filesRef.current[path];
    if (f && f.text !== f.saved && !confirm(`${base(path)} has unsaved changes. Close it anyway?`)) return;
    lsp.close(path);
    setFiles((fs) => { const n = { ...fs }; delete n[path]; return n; });
    setTabs((t) => {
      const n = t.filter((p) => p !== path);
      if (active === path) setActive(n[n.length - 1] ?? null);
      return n;
    });
  };

  const forget = (path: string) => {
    setTabs((t) => t.filter((p) => !within(p, path)));
    setFiles((fs) => Object.fromEntries(Object.entries(fs).filter(([p]) => !within(p, path))));
    if (active && within(active, path)) setActive(null);
    setOrigins((os) => os.filter((o) => !within(o.dir, path)));
  };
  const moved = (from: string, to: string) => {
    const map = (p: string) => (within(p, from) ? to + p.slice(from.length) : p);
    setTabs((t) => t.map(map));
    setFiles((fs) => Object.fromEntries(Object.entries(fs).map(([p, f]) => [map(p), f])));
    setActive((a) => (a ? map(a) : a));
    setOrigins((os) => os.map((o) => ({ ...o, dir: map(o.dir) })));
    for (const p of Object.keys(filesRef.current)) if (within(p, from)) lsp.close(p);
  };

  const newEntry = async (dir: string, folder: boolean) => {
    const name = prompt(folder ? "Folder name" : "File name");
    if (!name) return;
    const path = `${dir}/${name}`;
    if (await kernel.exists(path)) { notify(`${rel(path)} already exists`, "error"); return; }
    if (folder) await kernel.mkdir(path);
    else await kernel.write(path, "");
    setEdited(true);
    await refreshTree();
    if (!folder) open(path);
  };
  const remove = async (path: string) => {
    if (!confirm(`Delete ${rel(path)}?`)) return;
    await kernel.remove(path);
    setEdited(true);
    forget(path);
    refreshTree();
  };
  const moveTo = async (from: string, to: string) => {
    if (await kernel.exists(to)) { notify(`${rel(to)} already exists`, "error"); return; }
    await saveAll();
    await kernel.rename(from, to);
    setEdited(true);
    moved(from, to);
    refreshTree();
  };
  const rename = async (path: string) => {
    const name = prompt("New name", base(path));
    if (!name || name === base(path)) return;
    await moveTo(path, `${parent(path)}/${name}`);
  };

  const importFound = useCallback(async (dir: string, found: FileEntry[]) => {
    if (!found.length) return;
    const archives = found.filter((f) => !f.path.includes("/") && isArchive(f.path));
    const groups = splitTop(found.filter((f) => !archives.includes(f)));
    const placed: string[] = [];
    try {
      for (const a of archives) {
        const { name, files } = await archiveFiles(a.path, a.data);
        const to = await kernel.freeFolder(dir, name, files);
        await kernel.importFiles(to, files);
        placed.push(rel(to));
      }
      for (const { name, files } of groups) {
        if (name) {
          const to = await kernel.freeFolder(dir, name, files);
          await kernel.importFiles(to, files);
          placed.push(rel(to));
          continue;
        }
        const clash = [];
        for (const f of files) if (await kernel.exists(`${dir}/${f.path}`)) clash.push(f.path);
        if (clash.length && !confirm(`Replace ${clash.join(", ")} in ${rel(dir) || "your files"}?`)) continue;
        await kernel.importFiles(dir, files);
        placed.push(...files.map((f) => rel(`${dir}/${f.path}`)));
        for (const f of files) {
          const p = `${dir}/${f.path}`;
          if (filesRef.current[p]) { const text = new TextDecoder().decode(f.data); setFiles((fs) => ({ ...fs, [p]: { text, saved: text } })); }
        }
      }
    } catch (e) {
      notify(message(e), "error");
    }
    setEdited(true);
    await refreshTree();
    if (placed.length) notify(`Imported ${placed.length > 3 ? `${placed.length} items` : placed.join(", ")}`);
  }, [notify, refreshTree]);

  const importFiles = (dir: string, list: FileList) => { readInput(list).then((f) => importFound(dir, f)); };
  const importDropped = (dir: string, items: DataTransferItemList) => {
    readDropped(items).then((f) => importFound(dir, f), (e) => notify(message(e), "error"));
  };

  const importRepo = async (p: Project) => {
    const o = await addProject(p);
    setOrigins((os) => [...os.filter((x) => x.dir !== o.dir), o]);
    setEdited(true);
    const t = await kernel.tree("/work");
    const main = mainFile(flatten(t).map((e) => e.path), o.dir);
    if (main) await open(main);
    setTree(t);
    notify(`${p.spec} imported into ${rel(o.dir)}`);
  };

  const openExample = async (e: Example) => {
    const dir = await addExample(e);
    setEdited(true);
    await open(`${dir}/${e.main}`);
    await refreshTree();
    if (e.pkg) await installPackages(e.pkg);
  };

  const download = async (path: string, dir: boolean) => {
    await saveAll();
    if (!dir) {
      saveBlob(new Blob([(await kernel.readBytes(path)) as Uint8Array<ArrayBuffer>]), base(path));
      return;
    }
    const entries = await kernel.files(path);
    const name = path === "/work" ? "" : base(path);
    await saveZip(entries.map((e) => ({ path: name ? `${name}/${e.path}` : e.path, data: e.data })), `${name || "ocaml-web"}.zip`);
  };

  const keep = async () => {
    await saveAll();
    await repl.current?.save();
    try {
      const { placed, previous } = await kernel.keep(inRepl);
      const map = new Map(placed.map(([from, to]) => [`/work/${from}`, `/work/${to}`]));
      const moved = (p: string) => {
        const top = p.split("/").slice(0, 3).join("/");
        const to = map.get(top);
        return to ? to + p.slice(top.length) : null;
      };
      const kept = origins.flatMap((o) => {
        const dir = moved(o.dir);
        return dir ? [{ ...o, dir }] : [];
      });
      store(originsKey, [...load<Origin[]>(originsKey, []).filter((o) => !kept.some((k) => k.dir === o.dir)), ...kept]);
      const replCopy = inRepl ? moved(SCRATCH_FILE) : null;
      sessionStorage.setItem(keptKey, JSON.stringify({ placed, active: replCopy ?? (active && moved(active)), repl: replCopy === SCRATCH_FILE, previous }));
      store(modeKey, inRepl && replCopy === SCRATCH_FILE ? "repl" : "project");
      leaving.current = true;
      location.replace(withoutLink());
    } catch (e) {
      notify(`Keeping a copy failed: ${message(e)}`, "error");
    }
  };
  const leave = () => {
    if (edited && !confirm("Leave this session? Its files and your changes will be lost.")) return;
    leaving.current = true;
    location.href = withoutLink();
  };

  const setProxy = (p: string) => {
    localStorage.setItem(proxyKey, p);
    setProxyState(p);
    notify("The new proxy applies after a reload", "info", { label: "Reload", run: () => location.reload() });
  };

  const setMode = async (m: Mode) => {
    if (m === mode) return;
    setModeState(m);
    if (m === "repl") { setReplShown(true); return; }
    refreshTree();
    for (const [path, f] of Object.entries(filesRef.current)) {
      if (f.text !== f.saved) continue;
      const text = await kernel.read(path).catch(() => null);
      if (text !== null && text !== f.saved) setFiles((fs) => (fs[path]?.text === fs[path]?.saved ? { ...fs, [path]: { text, saved: text } } : fs));
    }
  };
  const panel = inRepl && (side === "files" || side === "examples") ? null : side;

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
    setGoto((g) => ({ path, line, col, n: (g?.n ?? 0) + 1 }));
  };
  const nextProblem = (step: number) => {
    if (!problems.length) return true;
    problemAt.current = (problemAt.current + step + problems.length) % problems.length;
    const d = problems[problemAt.current];
    gotoDefinition(d.file, d.line, d.col);
    return true;
  };
  const saveRepl = useCallback(async () => { await repl.current?.save(); }, []);
  const prepareShare = saveAll;

  const appDrop = {
    onDragOver: (e: React.DragEvent) => { if (!link.embed && e.dataTransfer.types.includes("Files")) e.preventDefault(); },
    onDrop: (e: React.DragEvent) => {
      if (link.embed || e.defaultPrevented || !e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      importDropped("/work", e.dataTransfer.items);
    },
  };

  if (status !== "ready") {
    return (
      <div className="boot">
        <div className="boot-title">OCaml Web</div>
        {status === "booting" ? <div className="boot-msg"><Loader2 className="spin" size={16} /> {progress}…</div> : <div className="boot-error">{progress}</div>}
        {status === "error" && <div className="boot-hint">This page needs WebAssembly JSPI (Chrome or Edge 137, Firefox 153, Safari 27 or later).</div>}
        <Notices notices={notices} onClose={dismiss} />
      </div>
    );
  }

  const sideButton = (s: Exclude<Side, null>, Icon: typeof Files, title: string) => (
    <span title={title} className={side === s ? "on" : ""} onClick={() => setSide(side === s ? null : s)}><Icon size={22} /></span>
  );

  const dockButton = (s: Exclude<Sheet, null>, Icon: typeof Files, label: string) => (
    <button className={sheet === s ? "on" : ""} onClick={() => setSheet(sheet === s ? null : s)}><Icon size={18} /><span>{label}</span></button>
  );

  return (
    <div className={["app", link.embed && "embed", mobile && "mobile", typing && "typing", typing === "editor" && "typing-code"].filter(Boolean).join(" ")} {...appDrop}>
      <div className="topbar">
        <span className="brand">OCaml Web</span>
        {!mobile && (
          <div className="segmented modes">
            <button className={inRepl ? "on" : ""} onClick={() => setMode("repl")} title="One file, evaluated phrase by phrase">REPL</button>
            <button className={inRepl ? "" : "on"} onClick={() => setMode("project")} title="Files, dune projects and a terminal">Project</button>
          </div>
        )}
        {inRepl ? (
          replRunning
            ? <button onClick={() => repl.current?.stop()} title="Interrupt the evaluation"><Square size={14} /> Stop</button>
            : <button className={mobile ? "primary" : ""} onClick={() => repl.current?.run()} title="Evaluate the file from the start (Ctrl+Enter)"><Play size={14} /> Run</button>
        ) : (
          <>
            <button disabled={busy} onClick={build} title="dune build (Ctrl+B)"><Hammer size={14} /> Build</button>
            <button disabled={busy} onClick={run} title="Build and run the executable (Ctrl+Enter)"><Play size={14} /> Run</button>
            <button onClick={() => toplevel()} title="OCaml toplevel with the project's libraries. Shift+Enter in the editor sends the selection to it"><SquareTerminal size={14} /> Toplevel</button>
          </>
        )}
        {!link.embed && <button onClick={() => setDialog("share")} title="A link to these files"><Share2 size={14} />{!mobile && " Share"}</button>}
        <span className="topbar-status">
          {busy && <><Loader2 className="spin" size={14} />{!mobile && " working"}</>}
          {mobile ? (
            <span className={"lsp-dot " + lspState} title={`ocaml-lsp-server: ${lspState}`} />
          ) : (
            <span className={"lsp-state " + lspState} title="ocaml-lsp-server">
              {lspState === "starting" ? <><Loader2 className="spin" size={12} /> starting ocaml-lsp</> : lspState === "ready" ? "ocaml-lsp" : lspState === "failed" ? "ocaml-lsp failed" : ""}
            </span>
          )}
          {newVersion && (
            <button className="badge" title="A new version is ready. Reload to use it" onClick={async () => {
              if (temporary && edited && !confirm("Reloading loses this temporary session. Reload?")) return;
              await saveAll();
              await repl.current?.save();
              await kernel.flush();
              leaving.current = true;
              update();
            }}>
              {mobile ? "New" : "New version"}
            </button>
          )}
          {temporary && !link.embed && <SessionBadge repl={inRepl} compact={mobile} onKeep={keep} onDownload={async () => { if (!inRepl) return download("/work", true); await repl.current?.save(); await download(SCRATCH_FILE, false); }} onLeave={leave} />}
          {link.embed && <a className="open-full" href={standaloneUrl()} target="_blank" rel="noreferrer">{mobile ? "Open" : "Open in OCaml Web"} <ExternalLink size={12} /></a>}
        </span>
      </div>
      <div className="main">
        {!link.embed && !mobile && (
          <div className="activity">
            {!inRepl && sideButton("files", Files, "Files")}
            {sideButton("packages", Package, "Packages")}
            {!inRepl && sideButton("examples", BookOpen, "Examples")}
            <div className="spacer" />
            <span title={theme === "dark" ? "Light theme" : "Dark theme"} onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
              {theme === "dark" ? <Sun size={20} /> : <Moon size={20} />}
            </span>
            {sideButton("about", Info, "About, settings")}
          </div>
        )}
        {!link.embed && !mobile && panel && (
          <>
            <div className="side" style={{ width: sideWidth }}>
              {panel === "files" && (
                <FileTree tree={tree} active={active} onOpen={open} onRefresh={refreshTree}
                  onNewFile={(d) => newEntry(d, false)} onNewFolder={(d) => newEntry(d, true)} onDelete={remove} onRename={rename}
                  onMove={(from, dir) => moveTo(from, `${dir}/${base(from)}`)} onDownload={download}
                  onImportFiles={importFiles} onImportDropped={importDropped} onImportRepo={() => setDialog("import")} />
              )}
              {panel === "packages" && <Packages busy={busy} runOpam={runOpam} version={pkgVersion} />}
              {panel === "examples" && <Examples onOpen={openExample} onCopied={(t) => notify(t)} />}
              {panel === "about" && <AboutPanel temporary={temporary} theme={theme} setTheme={setTheme} proxy={proxy} setProxy={setProxy} version={pkgVersion} />}
            </div>
            <div className="sash vertical" onMouseDown={(e) => drag(e, "x", sideWidth, setSideWidth, 160, 700)} />
          </>
        )}
        {(replShown || mobile) && (
          <Repl ref={repl} visible={inRepl} stacked={mobile} dark={theme === "dark"} wrap={wrap} lspDiags={lspDiags[SCRATCH_FILE] ?? []}
            autoRun={link.mode === "repl" && link.files} packagesVersion={pkgVersion} exclusive={exclusive} notify={notify}
            onEdited={() => setEdited(true)} onPackages={() => setPkgVersion((v) => v + 1)} onRunning={setReplRunning} />
        )}
        <div className="center" style={{ display: inRepl ? "none" : undefined }}>
          <div className="tabs">
            {tabs.map((p) => {
              const f = files[p];
              const dirty = f && f.text !== f.saved;
              return (
                <div key={p} className={"tab" + (p === active ? " active" : "")} onClick={() => setActive(p)} title={rel(p)}
                  onAuxClick={(e) => { if (e.button === 1) close(p); }}>
                  {base(p)}{dirty ? " ●" : ""}
                  <X size={12} onClick={(e) => { e.stopPropagation(); close(p); }} />
                </div>
              );
            })}
          </div>
          {active && current ? (
            <Editor key={active} path={active} text={current.text} diagnostics={fileDiags} dark={theme === "dark"} wrap={wrap}
              onChange={(text) => setFiles((fs) => ({ ...fs, [active]: { ...fs[active], text } }))}
              onSave={() => save(active, recheck)}
              extraKeys={[
                { key: "Mod-b", run: () => { build(); return true; } },
                { key: "Mod-Enter", run: () => { run(); return true; } },
                { key: "Shift-Enter", run: (v) => {
                  const sel = v.state.selection.main;
                  toplevelRef.current(sel.empty ? v.state.doc.lineAt(sel.head).text : v.state.sliceDoc(sel.from, sel.to));
                  return true;
                } },
                { key: "F8", run: () => nextProblem(1) },
                { key: "Shift-F8", run: () => nextProblem(-1) },
              ]}
              goto={goto && goto.path === active ? goto : null} onDefinition={gotoDefinition} />
          ) : (
            <div className="empty">
              <p>Open a file from the explorer, or drop files, folders and archives here.</p>
              <p>Ctrl+S saves, Ctrl+B builds, Ctrl+Enter runs, Shift+Enter sends the selection to the toplevel.</p>
            </div>
          )}
          <div className="sash horizontal" onMouseDown={(e) => drag(e, "y", bottomHeight, setBottomHeight, 80, innerHeight - 160, true)} />
          <div className="bottom" style={{ height: bottomHeight }}>
            <div className="bottom-tabs">
              {(["terminal", "output", "problems"] as Bottom[]).map((b) => (
                <span key={b} className={bottom === b ? "on" : ""} onClick={() => { setBottom(b); if (b === "terminal") term.current?.focus(); }}>
                  {b.toUpperCase()}{b === "problems" && problems.length ? ` (${problems.length})` : ""}
                </span>
              ))}
              {bottom === "output" && <span className="clear" onClick={() => setOutput("")}>clear</span>}
            </div>
            <div className="bottom-body">
              <div style={{ display: bottom === "terminal" ? "block" : "none", height: "100%" }}><Terminal ref={term} visible={bottom === "terminal"} theme={theme} /></div>
              {bottom === "output" && <pre className="output" ref={outRef}>{output}</pre>}
              {bottom === "problems" && (
                <div className="problems">
                  {problems.length === 0 && <div className="muted">No problems.</div>}
                  {problems.map((d, i) => (
                    <div key={i} className={"problem " + d.severity} onClick={() => { problemAt.current = i; gotoDefinition(d.file, d.line, d.col); }}>
                      <span className="where">{rel(d.file)}:{d.line}:{d.col}</span>
                      <pre>{d.message}</pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
      {typing === "editor" && <KeyBar />}
      {mobile && !link.embed && !typing && (
        <nav className="dock">
          {dockButton("packages", Package, "Packages")}
          <button onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}<span>Theme</span>
          </button>
          {dockButton("about", Info, "About")}
        </nav>
      )}
      {mobile && sheet && (
        <div className="sheet-back" onClick={() => setSheet(null)}>
          <div className="sheet" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-handle" />
            {sheet === "packages" && <Packages busy={busy} runOpam={runOpam} version={pkgVersion} />}
            {sheet === "about" && <AboutPanel temporary={temporary} theme={theme} setTheme={setTheme} proxy={proxy} setProxy={setProxy} version={pkgVersion} />}
          </div>
        </div>
      )}
      {dialog === "share" && (
        inRepl
          ? <ShareDialog key="repl" repl active={SCRATCH_FILE} project={SCRATCH} origins={[]} prepare={saveRepl} onClose={() => setDialog(null)} />
          : <ShareDialog active={active} project={projectOf(active)} origins={origins} prepare={prepareShare} onClose={() => setDialog(null)} />
      )}
      {dialog === "import" && <ImportDialog proxy={proxy} onClose={() => setDialog(null)} onImport={importRepo} />}
      <Notices notices={notices} onClose={dismiss} />
    </div>
  );
}
