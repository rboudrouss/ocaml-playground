import { useEffect, useState } from "react";
import type { FileEntry, Origin } from "../files/files";
import { WORK, within } from "../files/paths";
import { kernel } from "../kernel/kernel";
import { SCRATCH, SCRATCH_FILE, libsOf } from "../repl/scratch";
import { messageOf } from "../ui/useNotices";
import { type ShareContents, type ShareLink, buildShareLink } from "./buildShareLink";

const DUNE = `${SCRATCH}/dune`;
const DUNE_PROJECT = `${SCRATCH}/dune-project`;
const REPL_TEXT = [SCRATCH_FILE, DUNE_PROJECT];
const REPL_LIBS = [DUNE, `${SCRATCH}/scratch_libs.ml`, DUNE_PROJECT];

export type ShareSource = {
  active: string | null;
  project: string | null;
  origins: Origin[];
  prepare: () => Promise<void>;
  repl?: boolean;
};

function useShareable(prepare: () => Promise<void>, onError: (message: string) => void) {
  const [files, setFiles] = useState<FileEntry[] | null>(null);
  const [packages, setPackages] = useState<[string, string][]>([]);
  useEffect(() => {
    const loadPackages = async () => {
      const { installed, base } = await kernel.packages();
      setPackages(Object.entries(installed).filter(([name]) => !base.includes(name)));
    };
    const loadFiles = async () => {
      await prepare();
      setFiles((await kernel.files(WORK)).map((f) => ({ path: `${WORK}/${f.path}`, data: f.data })));
    };
    loadPackages();
    loadFiles().catch((e) => onError(messageOf(e)));
  }, []);
  return { files, packages };
}

function useShareLink(contents: ShareContents | null, key: string, onError: (message: string | null) => void) {
  const [built, setBuilt] = useState<(ShareLink & { key: string }) | null>(null);
  useEffect(() => {
    if (!contents) return;
    let stale = false;
    buildShareLink(contents).then(
      (link) => { if (!stale) { setBuilt({ key, ...link }); onError(null); } },
      (e) => { if (!stale) onError(messageOf(e)); },
    );
    return () => { stale = true; };
  }, [key]);
  return built?.key === key ? built : null;
}

export function useShare({ active, project, origins, prepare, repl = false }: ShareSource) {
  const [options, setOptions] = useState({
    file: !!active,
    project: !!project,
    all: !active && !project,
    replText: true,
    replLibs: true,
    references: true,
    packages: true,
    pin: false,
  });
  const [error, setError] = useState<string | null>(null);
  const { files, packages } = useShareable(prepare, setError);

  const duneFile = repl ? files?.find((f) => f.path === DUNE) : undefined;
  const libs = duneFile ? libsOf(new TextDecoder().decode(duneFile.data)) : [];
  const replPaths = [...(options.replText ? REPL_TEXT : []), ...(options.replLibs && libs.length ? REPL_LIBS : [])];

  const dir = options.all ? WORK : options.project && project ? project : options.file && active ? active : null;
  const isShared = (path: string) => (repl ? replPaths.includes(path) : dir !== null && within(path, dir));
  const related = repl || dir === null ? [] : origins.filter((o) => within(o.dir, dir) || within(dir, o.dir));
  const hasPackages = !repl && packages.length > 0;

  const contents = files && {
    files: files.filter((f) => isShared(f.path)),
    origins: options.references ? related : [],
    packages: options.packages && hasPackages ? packages : [],
    active: !repl && active && isShared(active) ? active : null,
    pin: options.pin,
    mode: repl ? "repl" as const : dir !== null && dir !== active ? "project" as const : null,
  };
  const key = JSON.stringify([
    repl ? replPaths : dir, options.references && related.length > 0, options.packages && hasPackages, options.pin, active, files?.length,
  ]);
  const link = useShareLink(contents, key, setError);

  return {
    options,
    set: (name: keyof typeof options) => (checked: boolean) => setOptions((o) => ({ ...o, [name]: checked })),
    link,
    error,
    libs,
    packages,
    hasOrigins: related.length > 0,
    hasPackages,
    countIn: (folder: string) => files?.filter((f) => within(f.path, folder)).length ?? 0,
  };
}
