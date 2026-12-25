import { useMemo, useState, useSyncExternalStore } from "react";
import type { Exclusive } from "../app/useJobs";
import type { Inline } from "../editor/inlineResults";
import type { Diagnostic } from "../kernel/diagnostics";
import type { Notify } from "../ui/useNotices";
import { required } from "./libraries";
import { SCRATCH_FILE, starter } from "./scratch";
import { errorLine, firstLine } from "./text";
import { type Phrase, Transcript } from "./Transcript";
import { useLibraries } from "./useLibraries";
import { useProcesses } from "./useProcesses";
import { useScratch } from "./useScratch";
import { useOcamlSession } from "./useOcamlSession";

export type ReplOptions = {
  visible: boolean;
  autoRun: boolean;
  packagesVersion: number;
  lspDiags: Diagnostic[];
  exclusive: Exclusive;
  notify: Notify;
  onEdited: () => void;
  onPackages: () => void;
  onRunning: (running: boolean) => void;
};

const inlineOf = ({ result, line, endLine }: Phrase): Inline[] => {
  if (!result?.text.trim() || line < 1) return [];
  if (result.ok) return [{ line: endLine, text: firstLine(result.text) }];
  return [{ line: result.error?.line ?? endLine, text: result.interrupted ? "Interrupted" : errorLine(result.text), error: true }];
};

const errorOf = (phrases: Phrase[]): Diagnostic | null => {
  const failed = phrases.find((p) => p.result?.error)?.result;
  return failed?.error ? { file: SCRATCH_FILE, ...failed.error, severity: "error", message: errorLine(failed.text) } : null;
};

const isDirective = (line = "") => /^\s*#/.test(line);

export function useRepl({ visible, autoRun, packagesVersion, lspDiags, exclusive, notify, onEdited, onPackages, onRunning }: ReplOptions) {
  const [transcript] = useState(() => new Transcript());
  const blocks = useSyncExternalStore(transcript.subscribe, transcript.snapshot);
  const [inline, setInline] = useState<Inline[]>([]);
  const [runError, setRunError] = useState<Diagnostic | null>(null);

  const scratch = useScratch({
    visible,
    onLoaded: (text) => { if (autoRun || text === starter) run(); },
    onError: (e) => notify(`The REPL file could not be read: ${e}`, "error"),
    onEdited,
  });
  const processes = useProcesses(onRunning);
  const session = useOcamlSession({ processes, transcript, exclusive });
  const libraries = useLibraries({ scratch, processes, transcript, packagesVersion, exclusive, killSession: session.kill, onPackages });

  const clear = () => {
    transcript.clear();
    setInline([]);
  };

  const run = async () => {
    if (processes.isRunning.current) return;
    await processes.whileRunning(async () => {
      await scratch.save();
      const source = scratch.textRef.current;
      const extra = required(source).filter((l) => !scratch.libsRef.current.includes(l));
      if (extra.length) await scratch.changeLibs([...scratch.libsRef.current, ...extra]);
      const libs = scratch.libsRef.current;
      clear();
      setRunError(null);
      if (!(await libraries.install(libs))) return;
      if (extra.length) libraries.checkScratch();
      const started = await session.start(libs);
      if (!started) return;
      await started.request("run", source, transcript.record("file"));
      const phrases = transcript.phrases();
      setInline(phrases.flatMap(inlineOf));
      setRunError(errorOf(phrases));
    });
  };

  const evaluate = async (code: string) => {
    if (!code.trim() || processes.isRunning.current) return;
    if (!session.currentWith(scratch.libsRef.current)) await run();
    const current = session.current();
    if (!current) return;
    await processes.whileRunning(() => current.request("run", code, transcript.record("input", code.trim())));
  };

  const stop = () => {
    if (!processes.stopChild()) session.interrupt();
  };

  const diagnostics = useMemo(() => {
    const lines = (scratch.text ?? "").split("\n");
    const fromServer = lspDiags.filter((d) => !isDirective(lines[d.line - 1]));
    const reported = fromServer.some((d) => d.severity === "error" && d.line === runError?.line);
    return runError && !reported ? [...fromServer, runError] : fromServer;
  }, [lspDiags, runError, scratch.text]);

  return { scratch, libraries, blocks, inline, diagnostics, running: processes.running, run, evaluate, stop, clear };
}
