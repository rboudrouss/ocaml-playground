import { useCallback, useMemo, useState } from "react";
import type { Origin } from "../files/files";
import { WORK, baseName, flatten, parentOf, within } from "../files/paths";
import { type Entry, kernel } from "../kernel/kernel";
import { lsp } from "../kernel/lsp";
import { temporary } from "../share/link";
import { useLatest } from "../ui/useLatest";
import { usePersisted } from "../ui/usePersisted";

export const ORIGINS_KEY = "ocaml-playground-origins";

export type OpenFile = { text: string; saved: string };
export type Workspace = ReturnType<typeof useWorkspace>;

export const isUnsaved = (f: OpenFile | undefined) => f !== undefined && f.text !== f.saved;
const asSaved = (text: string): OpenFile => ({ text, saved: text });

export function useWorkspace() {
  const [tree, setTree] = useState<Entry[]>([]);
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [files, setFiles] = useState<Record<string, OpenFile>>({});
  const [origins, setOrigins] = usePersisted<Origin[]>(ORIGINS_KEY, [], !temporary);
  const [edited, setEdited] = useState(false);
  const latestFiles = useLatest(files);

  const markEdited = useCallback(() => setEdited(true), []);
  const openPaths = useCallback(() => Object.keys(latestFiles.current), [latestFiles]);
  const hasUnsaved = useCallback(() => Object.values(latestFiles.current).some(isUnsaved), [latestFiles]);

  const refreshTree = useCallback(async () => {
    const entries = await kernel.tree(WORK);
    setTree(entries);
    return entries;
  }, []);

  const rereadFiles = useCallback(async () => {
    for (const [path, file] of Object.entries(latestFiles.current)) {
      if (isUnsaved(file)) continue;
      const text = await kernel.read(path).catch(() => null);
      if (text === null || text === file.saved) continue;
      setFiles((fs) => (fs[path] && !isUnsaved(fs[path]) ? { ...fs, [path]: asSaved(text) } : fs));
    }
  }, [latestFiles]);

  const refresh = useCallback(() => {
    refreshTree();
    return rereadFiles();
  }, [refreshTree, rereadFiles]);

  const open = useCallback(async (path: string) => {
    if (!latestFiles.current[path]) {
      const text = await kernel.read(path);
      setFiles((fs) => ({ ...fs, [path]: asSaved(text) }));
    }
    setTabs((t) => (t.includes(path) ? t : [...t, path]));
    setActive(path);
  }, [latestFiles]);

  const edit = useCallback((path: string, text: string) => setFiles((fs) => ({ ...fs, [path]: { ...fs[path], text } })), []);

  const replaceOpen = useCallback((path: string, data: Uint8Array) => {
    if (latestFiles.current[path]) setFiles((fs) => ({ ...fs, [path]: asSaved(new TextDecoder().decode(data)) }));
  }, [latestFiles]);

  const save = useCallback(async (path: string) => {
    const file = latestFiles.current[path];
    if (!isUnsaved(file)) return false;
    await kernel.write(path, file.text);
    markEdited();
    setFiles((fs) => ({ ...fs, [path]: { ...fs[path], saved: file.text } }));
    return true;
  }, [latestFiles, markEdited]);

  const saveAll = useCallback(async () => { for (const p of openPaths()) await save(p); }, [openPaths, save]);

  const close = (path: string) => {
    if (isUnsaved(files[path]) && !confirm(`${baseName(path)} has unsaved changes. Close it anyway?`)) return;
    lsp.close(path);
    setFiles(({ [path]: _, ...others }) => others);
    const left = tabs.filter((p) => p !== path);
    setTabs(left);
    if (active === path) setActive(left[left.length - 1] ?? null);
  };

  const forget = (path: string) => {
    const kept = (p: string) => !within(p, path);
    setTabs((t) => t.filter(kept));
    setFiles((fs) => Object.fromEntries(Object.entries(fs).filter(([p]) => kept(p))));
    setActive((a) => (a && kept(a) ? a : null));
    setOrigins((os) => os.filter((o) => kept(o.dir)));
  };

  const relocate = (from: string, to: string) => {
    const moved = (p: string) => (within(p, from) ? to + p.slice(from.length) : p);
    setTabs((t) => t.map(moved));
    setFiles((fs) => Object.fromEntries(Object.entries(fs).map(([p, f]) => [moved(p), f])));
    setActive((a) => a && moved(a));
    setOrigins((os) => os.map((o) => ({ ...o, dir: moved(o.dir) })));
    for (const p of openPaths()) if (within(p, from)) lsp.close(p);
  };

  const addOrigin = (origin: Origin) => setOrigins((os) => [...os.filter((o) => o.dir !== origin.dir), origin]);

  const projects = useMemo(
    () => flatten(tree).filter((e) => e.name === "dune-project").map((e) => parentOf(e.path)),
    [tree],
  );
  const projectOf = (path: string | null) => {
    for (let dir = path ? parentOf(path) : WORK; dir !== WORK; dir = parentOf(dir)) if (projects.includes(dir)) return dir;
    return null;
  };
  const buildRoot = () => projectOf(active) ?? projects[0] ?? WORK;

  return {
    tree, tabs, active, files, origins, edited,
    markEdited, openPaths, hasUnsaved,
    refreshTree, refresh,
    open, setActive, edit, replaceOpen, save, saveAll, close, forget, relocate,
    setOrigins, addOrigin,
    projectOf, buildRoot,
  };
}
