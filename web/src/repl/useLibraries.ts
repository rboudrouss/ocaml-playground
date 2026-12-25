import { useEffect, useRef, useState } from "react";
import type { Exclusive } from "../app/useJobs";
import { kernel } from "../kernel/kernel";
import { lsp } from "../kernel/lsp";
import { ensureIndex } from "../kernel/packageIndex";
import { useLatest } from "../ui/useLatest";
import { hasOwnLibrary, packageOf } from "./libraries";
import { SCRATCH, SCRATCH_FILE, writeLibs } from "./scratch";
import { lastLine } from "./text";
import type { Transcript } from "./Transcript";
import type { Processes } from "./useProcesses";
import type { Scratch } from "./useScratch";

export type LibraryState = { state: "installing" | "error"; message?: string };
type Failure = { pkgs: string[]; message: string };
type Progress = ReturnType<Transcript["info"]>;

type Options = {
  scratch: Scratch;
  processes: Processes;
  transcript: Transcript;
  packagesVersion: number;
  exclusive: Exclusive;
  killSession: () => void;
  onPackages: () => void;
};

const packagesOf = (libs: string[]) => [...new Set(libs.map(packageOf).filter((p): p is string => p !== null))];

export function useLibraries({ scratch, processes, transcript, packagesVersion, exclusive, killSession, onPackages }: Options) {
  const [states, setStates] = useState<Record<string, LibraryState>>({});
  const known = useRef<Record<string, string> | null>(null);
  const syncing = useRef(Promise.resolve());
  const packagesChanged = useLatest(onPackages);
  const { libsRef, changeLibs } = scratch;
  const { exec, stopped, unlessStopped } = processes;

  const checkScratch = () => exclusive(async () => {
    await (await kernel.exec(["dune", "build", "@check"], () => {}, { cwd: SCRATCH })).finished;
    lsp.refresh(SCRATCH_FILE);
  });

  const installMissing = async (missing: string[], progress: Progress): Promise<Failure | null> => {
    if (stopped.current) return null;
    progress.text("Fetching the list of opam packages");
    const indexed = await unlessStopped(ensureIndex((argv, cwd) => exec(argv, cwd, progress.log)));
    if (stopped.current) return null;
    if (!indexed) return { pkgs: missing, message: "The list of opam packages could not be fetched" };
    const { names } = await kernel.packages();
    const unknown = missing.filter((n) => !names.includes(n));
    if (unknown.length) return { pkgs: unknown, message: `No opam package named ${unknown.join(", ")}` };
    progress.text(`Installing ${missing.join(", ")} and what they need`);
    if (stopped.current) return null;
    const { code } = await exec(["opam", "install", ...missing], "/work", progress.log);
    return code === 0 ? null : { pkgs: missing, message: `Installing ${missing.join(", ")} failed` };
  };

  const install = async (libs: string[]) => {
    const { installed } = await kernel.packages();
    const missing = packagesOf(libs).filter((n) => installed[n] === undefined);
    if (!missing.length) return true;
    const setStateOf = (pkgs: string[], state?: LibraryState) => setStates((s) => {
      const next = { ...s };
      for (const lib of libs) {
        if (!pkgs.includes(packageOf(lib) ?? "")) continue;
        if (state) next[lib] = state;
        else delete next[lib];
      }
      return next;
    });

    setStateOf(missing, { state: "installing" });
    const progress = transcript.info(`Installing ${missing.join(", ")}`);
    const failure = await processes.whileRunning(() => exclusive(() => installMissing(missing, progress)));
    packagesChanged.current();
    setStateOf(missing);
    if (stopped.current) {
      progress.end("error", `Stopped before installing ${missing.join(", ")}`);
      return false;
    }
    if (failure) {
      setStateOf(failure.pkgs, { state: "error", message: failure.message });
      progress.end("error", failure.message);
      return false;
    }
    const now = (await kernel.packages()).installed;
    await writeLibs(libsRef.current);
    progress.end("ok", `Installed ${missing.map((n) => `${n} ${now[n] ?? ""}`.trim()).join(", ")}`);
    return true;
  };

  const add = async (name: string) => {
    const lib = name.trim();
    if (!lib || libsRef.current.includes(lib)) return;
    await changeLibs([...libsRef.current, lib]);
    killSession();
    if (!(await install([lib]))) return;
    transcript.info(`${lib} is ready: Ctrl+Enter runs the file with it`).end("ok");
    checkScratch();
  };

  const uninstall = async (pkg: string) => {
    const progress = transcript.info(`Removing ${pkg}`);
    const { code, log } = await exclusive(() => exec(["opam", "remove", pkg], "/work", progress.log));
    packagesChanged.current();
    if (code === 0) progress.end("ok", lastLine(log));
    else progress.end("error", `Removing ${pkg} failed`);
  };

  const remove = async (lib: string) => {
    await changeLibs(libsRef.current.filter((l) => l !== lib));
    setStates(({ [lib]: _, ...others }) => others);
    killSession();
    const pkg = packageOf(lib);
    const unused = pkg && !libsRef.current.some((l) => packageOf(l) === pkg);
    if (unused && (await kernel.packages()).roots.includes(pkg)) await uninstall(pkg);
    checkScratch();
  };

  const followPackages = async () => {
    if (processes.isRunning.current) return;
    const { installed, roots } = await kernel.packages();
    const before = known.current;
    known.current = installed;
    const wasRemoved = (lib: string) => {
      const pkg = packageOf(lib);
      return !!pkg && before?.[pkg] !== undefined && installed[pkg] === undefined;
    };
    const kept = libsRef.current.filter((l) => !wasRemoved(l));
    const added: string[] = [];
    for (const r of roots) if (!kept.some((l) => packageOf(l) === r) && (await hasOwnLibrary(r))) added.push(r);
    if (kept.length === libsRef.current.length && !added.length) return;
    await changeLibs([...kept, ...added]);
    killSession();
    checkScratch();
  };

  const loaded = scratch.text !== null;
  useEffect(() => {
    if (loaded && !processes.running) syncing.current = syncing.current.then(followPackages).catch(() => {});
  }, [loaded, processes.running, packagesVersion]);

  return { states, install, add, remove, checkScratch };
}
