import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { CircleAlert, Loader2, Plus, X } from "lucide-react";
import { Editor, type Inline } from "./Editor";
import { kernel } from "../lib/kernel";
import { lsp } from "../lib/lsp";
import { load, store, usePersisted } from "../lib/persist";
import { temporary } from "../lib/share";
import type { Diagnostic } from "../lib/diagnostics";
import {
  SCRATCH, SCRATCH_FILE, Session, ensureScratch, hasOwnLibrary, packageOf, required, resultOf, setupCommand, starter, writeLibs,
  type Block, type Message,
} from "../lib/repl";

export type ReplHandle = { run: () => void; stop: () => void; save: () => Promise<void>; dirty: () => boolean };

type Props = {
  visible: boolean;
  stacked: boolean;
  autoRun: boolean;
  packagesVersion: number;
  dark: boolean;
  wrap: boolean;
  lspDiags: Diagnostic[];
  exclusive: <T>(f: () => Promise<T>) => Promise<T>;
  notify: (text: string, kind?: "info" | "error") => void;
  onEdited: () => void;
  onPackages: () => void;
  onRunning: (running: boolean) => void;
};

const HISTORY_KEY = "ow.repl.history";
const OUTPUT_MAX = 200_000;
const suggested = ["containers", "yojson", "zarith", "re", "fmt", "angstrom", "ptime", "iter"];
const unique = (l: string[]) => [...new Set(l)];
const firstLine = (s: string, n = 100) => {
  const l = s.trim().split("\n")[0] ?? "";
  return l.length > n ? l.slice(0, n - 1) + "…" : l;
};
const errorMessage = (text: string) => {
  const i = text.search(/^(Error|Exception)/m);
  return firstLine(i >= 0 ? text.slice(i) : text);
};

let blockKey = 0;
const key = () => String(++blockKey);

export const Repl = forwardRef<ReplHandle, Props>(function Repl(props, ref) {
  const { visible, stacked, autoRun, packagesVersion, dark, wrap, lspDiags, exclusive, notify } = props;
  const [text, setText] = useState<string | null>(null);
  const [libs, setLibs] = useState<string[]>([]);
  const [libState, setLibState] = useState<Record<string, { state: "installing" | "error"; message?: string }>>({});
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [inline, setInline] = useState<Inline[]>([]);
  const [runError, setRunError] = useState<Diagnostic | null>(null);
  const [running, setRunningState] = useState(false);
  const [goto, setGoto] = useState<{ line: number; col: number; n: number } | null>(null);
  const [width, setWidth] = usePersisted("ow.repl.width", Math.round(innerWidth * 0.42));
  const textRef = useRef("");
  const savedRef = useRef("");
  const libsRef = useRef<string[]>([]);
  const session = useRef<Session | null>(null);
  const sessionLibs = useRef("");
  const setups = useRef(new Map<string, string>());
  const transcript = useRef<Block[]>([]);
  const frame = useRef(0);
  const runningRef = useRef(false);
  const child = useRef<number | null>(null);
  const stopped = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const scroller = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  const knownPackages = useRef<Record<string, string> | null>(null);
  const syncing = useRef(Promise.resolve());
  const cbs = useRef(props);
  cbs.current = props;

  const setRunning = (r: boolean) => { runningRef.current = r; setRunningState(r); cbs.current.onRunning(r); };

  const flush = () => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => { frame.current = 0; setBlocks([...transcript.current]); });
  };
  const push = (b: Block) => { transcript.current.push(b); flush(); return b; };
  const update = (b: Block, f: (b: Block) => Block) => {
    const i = transcript.current.indexOf(b);
    const n = f(b);
    if (i >= 0) transcript.current[i] = n;
    flush();
    return n;
  };
  const info = (text: string) => {
    let b = push({ kind: "info", key: key(), text, state: "running" });
    return {
      text: (t: string) => { b = update(b, (x) => ({ ...x, text: t })); },
      log: (l: string) => { b = update(b, (x) => ({ ...x, log: l })); },
      end: (state: "ok" | "error", t?: string) => { b = update(b, (x) => ({ ...x, state, text: t ?? (x.kind === "info" ? x.text : "") })); },
    };
  };

  useEffect(() => {
    ensureScratch().then(({ text, libs }) => {
      textRef.current = savedRef.current = text;
      libsRef.current = libs;
      setLibs(libs);
      setText(text);
      if (autoRun || text === starter) run();
    }, (e) => notify(`The REPL file could not be read: ${e}`, "error"));
    return () => { session.current?.kill(); cancelAnimationFrame(frame.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!visible || text === null || textRef.current !== savedRef.current) return;
    ensureScratch().then(({ text: t, libs: l }) => {
      if (l.join(" ") !== libsRef.current.join(" ")) { libsRef.current = l; setLibs(l); }
      if (t !== textRef.current && textRef.current === savedRef.current) { textRef.current = savedRef.current = t; setText(t); }
    }, () => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(() => {
    const el = scroller.current;
    if (el && stuck.current) el.scrollTop = el.scrollHeight;
  }, [blocks]);

  const save = useCallback(async () => {
    clearTimeout(saveTimer.current);
    const t = textRef.current;
    if (t === savedRef.current) return;
    await kernel.write(SCRATCH_FILE, t);
    savedRef.current = t;
    cbs.current.onEdited();
  }, []);

  const exec = async (argv: string[], cwd: string, onLog: (log: string) => void) => {
    let log = "";
    const { pid, finished } = await kernel.exec(argv, (d) => { log += d; onLog(log); }, { cwd });
    child.current = pid;
    try {
      return { code: await finished, log };
    } finally {
      if (child.current === pid) child.current = null;
    }
  };

  const install = async (wanted: string[]) => {
    const pkgs = unique(wanted.map(packageOf).filter((p): p is string => p !== null));
    let p = await kernel.packages();
    const missing = pkgs.filter((n) => p.installed[n] === undefined);
    if (!missing.length) return true;
    const libsOf = (ps: string[]) => wanted.filter((l) => ps.includes(packageOf(l) ?? ""));
    setLibState((s) => ({ ...s, ...Object.fromEntries(libsOf(missing).map((l) => [l, { state: "installing" as const }])) }));
    const i = info(`Installing ${missing.join(", ")}`);
    let failure: { pkgs: string[]; message: string } | null = null;
    const wasRunning = runningRef.current;
    if (!wasRunning) setRunning(true);
    stopped.current = false;
    await exclusive(async () => {
      if (stopped.current) return;
      if (p.names.length === 0) {
        i.text("Fetching the list of opam packages");
        const r = await exec(["opam", "update"], "/work", i.log);
        if (r.code !== 0) { failure = { pkgs: missing, message: "The list of opam packages could not be fetched" }; return; }
        p = await kernel.packages();
      }
      const unknown = missing.filter((n) => !p.names.includes(n));
      if (unknown.length) { failure = { pkgs: unknown, message: `No opam package named ${unknown.join(", ")}` }; return; }
      i.text(`Installing ${missing.join(", ")} and what they need`);
      if (stopped.current) return;
      const r = await exec(["opam", "install", ...missing], "/work", i.log);
      if (r.code !== 0) failure = { pkgs: missing, message: `Installing ${missing.join(", ")} failed` };
    }).finally(() => { if (!wasRunning) setRunning(false); });
    cbs.current.onPackages();
    const f = failure as { pkgs: string[]; message: string } | null;
    const halted = stopped.current;
    setLibState((s) => {
      const n = { ...s };
      for (const l of libsOf(missing)) delete n[l];
      if (f && !halted) for (const l of libsOf(f.pkgs)) n[l] = { state: "error", message: f.message };
      return n;
    });
    if (halted) { i.end("error", `Stopped before installing ${missing.join(", ")}`); return false; }
    if (f) { i.end("error", f.message); return false; }
    const now = (await kernel.packages()).installed;
    await writeLibs(libsRef.current);
    i.end("ok", `Installed ${missing.map((n) => `${n} ${now[n] ?? ""}`.trim()).join(", ")}`);
    return true;
  };

  const merlin = () => exclusive(async () => {
    await kernel.exec(["dune", "build", "@check"], () => {}, { cwd: SCRATCH }).then((r) => r.finished);
    lsp.refresh(SCRATCH_FILE);
  });

  const applyLibs = async (next: string[]) => {
    libsRef.current = next;
    setLibs(next);
    await writeLibs(next);
    cbs.current.onEdited();
  };

  const setupFor = async (wanted: string[]) => {
    const k = wanted.join(" ");
    if (!wanted.length) return "";
    if (!setups.current.has(k)) {
      const command = await setupCommand();
      const r = await exclusive(() => exec(command, SCRATCH, () => {}));
      if (r.code !== 0) throw new Error(r.log.trim() || `${command.join(" ")} failed`);
      setups.current.set(k, r.log);
    }
    return setups.current.get(k)!;
  };

  const newSession = async (wanted: string[]) => {
    session.current?.kill();
    session.current = null;
    let setup: string;
    try {
      setup = await setupFor(wanted);
    } catch (e) {
      if (stopped.current) {
        info("Stopped while loading the libraries").end("error");
        return null;
      }
      const i = info("Loading the libraries failed");
      i.log(String(e instanceof Error ? e.message : e));
      i.end("error");
      return null;
    }
    const s = new Session(SCRATCH, () => { if (session.current === s) session.current = null; });
    session.current = s;
    await s.start();
    let failed: string | null = null;
    if (setup) await s.request("quiet", setup, (m) => { if (typeof m !== "string" && m.t === "result" && !m.ok) failed = m.text ?? ""; });
    if (failed !== null) {
      const i = info("Loading the libraries failed");
      i.log(failed);
      i.end("error");
    }
    sessionLibs.current = wanted.join(" ");
    return s;
  };

  // the phrases of a request as blocks of the transcript
  const collect = (from: "file" | "input", input?: string) => {
    let current: Block | null = null;
    const fresh = (line: number, endLine: number) => {
      const shown = from === "input" && (current === null || current.kind !== "phrase");
      current = push({ kind: "phrase", key: key(), from, input: shown ? input : undefined, line, endLine, out: "" });
    };
    if (from === "input") fresh(0, 0);
    return (m: Message | string) => {
      if (typeof m === "string") {
        if (!current) fresh(0, 0);
        current = update(current!, (b) => b.kind === "phrase" && b.out.length < OUTPUT_MAX
          ? { ...b, out: b.out + m.slice(0, OUTPUT_MAX - b.out.length) + (b.out.length + m.length > OUTPUT_MAX ? "\n… output cut" : "") }
          : b);
        return;
      }
      if (m.t === "start") {
        if (from === "file" || (current?.kind === "phrase" && current.result)) fresh(m.line ?? 0, m.endLine ?? 0);
      } else if (m.t === "result") {
        const r = resultOf(m);
        if (!current || (current.kind === "phrase" && current.result)) fresh(r.error?.line ?? 0, r.error?.endLine ?? 0);
        current = update(current!, (b) => b.kind === "phrase"
          ? { ...b, result: b.result ? { ...r, text: b.result.text + r.text, ok: b.result.ok && r.ok } : r }
          : b);
      }
    };
  };

  const run = async () => {
    if (runningRef.current) return;
    setRunning(true);
    stopped.current = false;
    try {
      await save();
      const source = textRef.current;
      const extra = required(source).filter((l) => !libsRef.current.includes(l));
      if (extra.length) await applyLibs([...libsRef.current, ...extra]);
      const wanted = libsRef.current;
      transcript.current = [];
      flush();
      setInline([]);
      setRunError(null);
      if (!(await install(wanted))) return;
      if (extra.length) merlin();
      const s = await newSession(wanted);
      if (!s) return;
      const start = transcript.current.length;
      await s.request("run", source, collect("file"));
      const phrases = transcript.current.slice(start).filter((b): b is Extract<Block, { kind: "phrase" }> => b.kind === "phrase");
      setInline(phrases.flatMap((b): Inline[] => {
        const r = b.result;
        if (!r || !r.text.trim() || b.line < 1) return [];
        if (!r.ok) return [{ line: r.error?.line ?? b.endLine, text: r.interrupted ? "Interrupted" : errorMessage(r.text), error: true }];
        return [{ line: b.endLine, text: firstLine(r.text) }];
      }));
      const bad = phrases.find((b) => b.result?.error);
      const e = bad?.result?.error;
      if (e) setRunError({ file: SCRATCH_FILE, line: e.line, col: e.col, endLine: e.endLine, endCol: e.endCol, severity: "error", message: errorMessage(bad!.result!.text) });
    } finally {
      setRunning(false);
    }
  };

  const evaluate = async (code: string) => {
    if (!code.trim() || runningRef.current) return;
    if (!session.current || sessionLibs.current !== libsRef.current.join(" ")) {
      await run();
      if (!session.current) return;
    }
    setRunning(true);
    try {
      await session.current.request("run", code, collect("input", code.trim()));
    } finally {
      setRunning(false);
    }
  };

  const stop = () => {
    stopped.current = true;
    if (child.current !== null) {
      kernel.kill(child.current);
      return;
    }
    const s = session.current;
    if (!s) return;
    s.interrupt();
    setTimeout(() => {
      if (s.running && session.current === s) {
        s.kill();
        info("The session did not stop and was ended").end("error");
      }
    }, 2500);
  };

  const addLib = async (lib: string) => {
    lib = lib.trim();
    if (!lib || libsRef.current.includes(lib)) return;
    await applyLibs([...libsRef.current, lib]);
    session.current?.kill();
    if (await install([lib])) {
      info(`${lib} is ready: Ctrl+Enter runs the file with it`).end("ok");
      merlin();
    }
  };
  const removeLib = async (lib: string) => {
    await applyLibs(libsRef.current.filter((l) => l !== lib));
    setLibState((s) => { const n = { ...s }; delete n[lib]; return n; });
    session.current?.kill();
    const pkg = packageOf(lib);
    if (pkg && (await kernel.packages()).roots.includes(pkg) && !libsRef.current.some((l) => packageOf(l) === pkg)) {
      const i = info(`Removing ${pkg}`);
      const r = await exclusive(() => exec(["opam", "remove", pkg], "/work", i.log));
      cbs.current.onPackages();
      i.end(r.code === 0 ? "ok" : "error", r.code === 0 ? firstLine(r.log.trim().split("\n").pop() ?? "") : `Removing ${pkg} failed`);
    }
    merlin();
  };

  const syncLibs = async () => {
    if (runningRef.current) return;
    const p = await kernel.packages();
    const before = knownPackages.current;
    knownPackages.current = p.installed;
    const removed = (l: string) => {
      const pkg = packageOf(l);
      return !!pkg && before?.[pkg] !== undefined && p.installed[pkg] === undefined;
    };
    const kept = libsRef.current.filter((l) => !removed(l));
    const added: string[] = [];
    for (const r of p.roots) if (!kept.some((l) => packageOf(l) === r) && (await hasOwnLibrary(r))) added.push(r);
    if (kept.length === libsRef.current.length && !added.length) return;
    await applyLibs([...kept, ...added]);
    session.current?.kill();
    merlin();
  };
  const loaded = text !== null;
  useEffect(() => {
    if (loaded && !running) syncing.current = syncing.current.then(syncLibs).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, running, packagesVersion]);

  const runRef = useRef(run);
  runRef.current = run;
  const evaluateRef = useRef(evaluate);
  evaluateRef.current = evaluate;
  useImperativeHandle(ref, () => ({
    run: () => runRef.current(),
    stop,
    save,
    dirty: () => textRef.current !== savedRef.current,
  }));

  const diagnostics = useMemo(() => {
    const lines = (textRef.current ?? "").split("\n");
    const ds = lspDiags.filter((d) => !/^\s*#/.test(lines[d.line - 1] ?? ""));
    return runError && !ds.some((d) => d.severity === "error" && d.line === runError.line) ? [...ds, runError] : ds;
  }, [lspDiags, runError, text]);

  if (text === null) return <div className="repl" style={{ display: visible ? undefined : "none" }} />;

  return (
    <div className={"repl" + (stacked ? " stacked" : "")} style={{ display: visible ? undefined : "none" }}>
      <div className="repl-left">
        <LibraryBar libs={libs} state={libState} exclusive={exclusive} onAdd={addLib} onRemove={removeLib} />
        <Editor path={SCRATCH_FILE} text={text} diagnostics={diagnostics} dark={dark} wrap={wrap} inline={inline} goto={goto}
          onChange={(t) => {
            textRef.current = t;
            setText(t);
            clearTimeout(saveTimer.current);
            saveTimer.current = setTimeout(save, 400);
          }}
          onSave={save}
          extraKeys={[
            { key: "Mod-Enter", run: () => { runRef.current(); return true; } },
            { key: "Shift-Enter", run: (v) => {
              const sel = v.state.selection.main;
              evaluateRef.current(sel.empty ? v.state.doc.lineAt(sel.head).text : v.state.sliceDoc(sel.from, sel.to));
              return true;
            } },
          ]} />
      </div>
      {!stacked && <div className="sash vertical" onMouseDown={(e) => {
        e.preventDefault();
        const x0 = e.clientX, w0 = width;
        const move = (ev: MouseEvent) => setWidth(Math.max(260, Math.min(innerWidth - 320, w0 - (ev.clientX - x0))));
        const up = () => { removeEventListener("mousemove", move); removeEventListener("mouseup", up); document.body.classList.remove("dragging", "x"); };
        document.body.classList.add("dragging", "x");
        addEventListener("mousemove", move);
        addEventListener("mouseup", up);
      }} />}
      <div className="repl-right" style={stacked ? undefined : { width }}>
        <div className="repl-head">
          <span>RESULTS</span>
          {running && <span className="repl-status"><Loader2 className="spin" size={12} /> running</span>}
          <span className="spacer" />
          {running && <button className="link" onClick={stop} title="Interrupt (Ctrl+C in the prompt)">stop</button>}
          {blocks.length > 0 && !running && <button className="link" onClick={() => { transcript.current = []; flush(); setInline([]); }}>clear</button>}
        </div>
        <div className="repl-blocks" ref={scroller}
          onScroll={(e) => { const el = e.currentTarget; stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}>
          {blocks.length === 0 && !running && (
            <div className="repl-help">
              {stacked ? (
                <p><em>Run</em> runs the file and shows the value of each phrase here and next to its line. The prompt below evaluates an expression in the same session.</p>
              ) : (
                <>
                  <p><kbd>Ctrl+Enter</kbd> runs the file and shows the value of each phrase here and next to its line.</p>
                  <p><kbd>Shift+Enter</kbd> evaluates the selection or the current line in the same session, like the prompt below.</p>
                </>
              )}
              <p>Libraries added above are installed from opam.</p>
            </div>
          )}
          {blocks.map((b) => <BlockView key={b.key} b={b} onGoto={(line) => setGoto((g) => ({ line, col: 0, n: (g?.n ?? 0) + 1 }))} />)}
        </div>
        <Prompt short={stacked} onSubmit={(c) => evaluateRef.current(c)} onInterrupt={stop} />
      </div>
    </div>
  );
});

function BlockView({ b, onGoto }: { b: Block; onGoto: (line: number) => void }) {
  if (b.kind === "info") {
    return (
      <div className={"repl-block info " + b.state}>
        <div className="repl-info">
          {b.state === "running" ? <Loader2 className="spin" size={12} /> : b.state === "error" ? <CircleAlert size={12} /> : null}
          <span>{b.text}</span>
        </div>
        {b.state === "running" && b.log && <div className="repl-tail">{firstLine(b.log.trimEnd().split("\n").pop() ?? "", 120)}</div>}
        {b.state === "error" && b.log && <details><summary>log</summary><pre>{b.log}</pre></details>}
      </div>
    );
  }
  const r = b.result;
  if (!b.input && !b.out && !(r && r.text.trim())) return null;
  return (
    <div className={"repl-block" + (r && !r.ok ? " failed" : "")}>
      {b.from === "file" && b.line > 0 ? (
        <span className="repl-line" title={`Line ${b.line}${b.endLine > b.line ? `-${b.endLine}` : ""}`} onClick={() => onGoto(b.line)}>{b.line}</span>
      ) : (
        <span className="repl-line">{b.input ? "#" : ""}</span>
      )}
      <div className="repl-body">
        {b.input && <pre className="repl-input">{b.input}</pre>}
        {b.out && <pre className="repl-out">{b.out}</pre>}
        {r && r.text.trim() && <pre className={"repl-result" + (r.ok ? "" : " error")}>{r.text.trimEnd()}</pre>}
      </div>
    </div>
  );
}

function Prompt({ short, onSubmit, onInterrupt }: { short: boolean; onSubmit: (code: string) => void; onInterrupt: () => void }) {
  const [code, setCode] = useState("");
  const history = useRef<string[]>(temporary ? [] : load<string[]>(HISTORY_KEY, []));
  const at = useRef(history.current.length);
  const draft = useRef("");
  const browse = (to: number) => {
    const h = history.current;
    if (to < 0 || to > h.length) return;
    if (at.current === h.length) draft.current = code;
    at.current = to;
    setCode(to === h.length ? draft.current : h[to]);
  };
  return (
    <div className="repl-prompt">
      <span className="repl-line">#</span>
      <textarea value={code} rows={Math.min(8, code.split("\n").length)} spellCheck={false}
        title="Enter evaluates, Shift+Enter adds a line, Up and Down go through the history, Ctrl+C interrupts"
        placeholder={short ? "An expression" : "An expression to evaluate, e.g. List.rev squares"}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => {
          const el = e.currentTarget;
          if (e.key === "Enter" && !e.shiftKey) {
            e.preventDefault();
            if (!code.trim()) return;
            const h = history.current;
            if (h[h.length - 1] !== code) { h.push(code); if (h.length > 200) h.shift(); if (!temporary) store(HISTORY_KEY, h); }
            at.current = h.length;
            draft.current = "";
            onSubmit(code);
            setCode("");
          } else if (e.key === "ArrowUp" && !code.slice(0, el.selectionStart).includes("\n")) {
            e.preventDefault();
            browse(at.current - 1);
          } else if (e.key === "ArrowDown" && !code.slice(el.selectionEnd).includes("\n")) {
            e.preventDefault();
            browse(at.current + 1);
          } else if (e.key === "c" && e.ctrlKey && el.selectionStart === el.selectionEnd) {
            e.preventDefault();
            onInterrupt();
          }
        }} />
    </div>
  );
}

function LibraryBar({ libs, state, exclusive, onAdd, onRemove }: {
  libs: string[];
  state: Record<string, { state: "installing" | "error"; message?: string }>;
  exclusive: <T>(f: () => Promise<T>) => Promise<T>;
  onAdd: (lib: string) => void;
  onRemove: (lib: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [names, setNames] = useState<string[] | null>(null);
  const [installed, setInstalled] = useState<Record<string, string>>({});
  const [fetching, setFetching] = useState(false);
  const [sel, setSel] = useState(0);

  const open = async () => {
    setAdding(true);
    setQuery("");
    setSel(0);
    let p = await kernel.packages();
    if (p.names.length === 0) {
      setFetching(true);
      await exclusive(() => kernel.exec(["opam", "update"], () => {}, { cwd: "/work" }).then((r) => r.finished));
      p = await kernel.packages();
      setFetching(false);
    }
    setNames(p.names);
    setInstalled(p.installed);
  };
  const q = query.trim().toLowerCase();
  const matches = !q
    ? suggested.filter((n) => !names || names.includes(n))
    : !names ? []
    : [...names.filter((n) => n.startsWith(q)), ...names.filter((n) => !n.startsWith(q) && n.includes(q))].slice(0, 8);
  const choose = (n: string) => { setAdding(false); onAdd(n); };

  return (
    <div className="libbar-wrap">
      <div className="libbar">
        <span className="libbar-title">Libraries</span>
        {libs.map((l) => {
          const s = state[l];
          return (
            <span key={l} className={"chip" + (s ? ` ${s.state}` : "")} title={s?.message ?? (s?.state === "installing" ? "Installing" : `#require "${l}"`)}>
              {s?.state === "installing" && <Loader2 className="spin" size={11} />}
              {s?.state === "error" && <CircleAlert size={11} />}
              {l}
              <X size={11} onClick={() => onRemove(l)} />
            </span>
          );
        })}
        {adding ? (
          <span className="libpick">
            <input autoFocus value={query} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="done" placeholder={fetching ? "Fetching the package list…" : "opam package or library, e.g. yojson"}
              onChange={(e) => { setQuery(e.target.value); setSel(0); }}
              onBlur={() => setTimeout(() => setAdding(false), 150)}
              onKeyDown={(e) => {
                if (e.key === "Escape") setAdding(false);
                else if (e.key === "ArrowDown") { e.preventDefault(); setSel((i) => Math.min(i + 1, matches.length - 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setSel((i) => Math.max(i - 1, 0)); }
                else if (e.key === "Enter") { e.preventDefault(); const n = matches[sel] && (q === "" || !q.includes(".")) ? matches[sel] : q; if (n) choose(n); }
              }} />
            {(fetching || matches.length > 0) && (
              <div className="libpick-list">
                {fetching && <div className="muted"><Loader2 className="spin" size={11} /> Fetching the package list…</div>}
                {!q && matches.length > 0 && <div className="libpick-hint">Popular</div>}
                {matches.map((n, i) => (
                  <div key={n} className={i === sel ? "on" : ""} onMouseDown={(e) => { e.preventDefault(); choose(n); }}>
                    {n}{installed[n] !== undefined && <span className="muted"> installed</span>}
                  </div>
                ))}
              </div>
            )}
          </span>
        ) : (
          <button className="chip add" onClick={open} title="Install an opam package and load it in the REPL"><Plus size={11} /> Add</button>
        )}
      </div>
    </div>
  );
}
