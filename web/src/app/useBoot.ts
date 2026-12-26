import { useEffect, useState } from "react";
import type { Origin } from "../files/files";
import { fetchProject } from "../files/github";
import { WORK, flatten, mainFile, parentOf } from "../files/paths";
import { kernel } from "../kernel/kernel";
import type { useLanguageServer } from "../kernel/useLanguageServer";
import { useKernelEvents } from "../kernel/useKernelEvents";
import { target } from "../kernel/wasm";
import { addExample, addProject, textEntries } from "../project/addFiles";
import { examples } from "../project/examples";
import type { Workspace } from "../project/useWorkspace";
import { SCRATCH, SCRATCH_FILE, ensureScratch } from "../repl/scratch";
import { link, sharedFiles, temporary } from "../share/link";
import { type Notify, messageOf } from "../ui/useNotices";
import { load, store } from "../ui/usePersisted";
import { type KeptCopy, takeKeptCopy } from "./keptCopy";
import type { Exclusive } from "./useJobs";
import { initialMode, linkedReplFile } from "./useMode";
import { packageName, type usePackages } from "./usePackages";

const TABS_KEY = "ocaml-playground-tabs";

type Tabs = { tabs: string[]; active: string | null };
type Options = {
  workspace: Workspace;
  server: ReturnType<typeof useLanguageServer>;
  proxy: string;
  mobile: boolean;
  hold: Exclusive;
  packages: ReturnType<typeof usePackages>;
  notify: Notify;
};

const describeKept = ({ placed, repl, previous }: KeptCopy) => {
  if (repl) return previous ? `This is now your REPL file. Your previous one is in ${previous}, in Project mode` : "This is now your REPL file";
  return placed.length ? `Your copy is in ${placed.map(([, to]) => to).join(", ")}` : null;
};

export function useBoot({ workspace, server, proxy, mobile, hold, packages, notify }: Options) {
  const [status, setStatus] = useState<"booting" | "ready" | "error">("booting");
  const [settled, setSettled] = useState(false);
  const [progress, setProgress] = useState("Starting");
  const [previousTabs] = useState(() => load<Tabs>(TABS_KEY, { tabs: [], active: null }));
  const { tabs, active } = workspace;

  useKernelEvents((m) => { if (m.t === "progress") setProgress(m.msg); });

  const openLinkedProjects = async () => {
    const opened: Origin[] = [];
    for (const spec of link.open) {
      try {
        setProgress(`Opening ${spec}`);
        const project = await fetchProject(spec, proxy, (done, total) => setProgress(`Opening ${spec}: ${done}/${total} files`));
        opened.push(await addProject(project));
      } catch (e) {
        notify(`${spec}: ${messageOf(e)}`, "error");
      }
    }
    return opened;
  };

  const addSharedFiles = async () => {
    if (!link.files) return null;
    const shared = await sharedFiles();
    if (shared) await kernel.importFiles(WORK, textEntries(shared.files));
    else notify("Could not read the files in this link. It may have been cut off", "error");
    return shared;
  };

  const addLinkedExample = async () => {
    if (!link.example) return null;
    const example = examples.find((e) => e.name === link.example);
    if (example) return { example, main: `${await addExample(example)}/${example.main}` };
    notify(`No example named ${link.example}`, "error");
    return null;
  };

  const linkedReplText = async () => {
    const path = initialMode === "repl" && linkedReplFile && `${WORK}/${linkedReplFile}`;
    if (!path || path === SCRATCH_FILE || !(await kernel.exists(path))) return undefined;
    return kernel.read(path);
  };

  const openFirstFiles = async (paths: string[], linked: (string | null | undefined)[], openedDir?: string) => {
    const first = linked.find((p) => p && paths.includes(p));
    if (first) return workspace.open(first);
    const previous = temporary ? [] : previousTabs.tabs.filter((p) => paths.includes(p));
    if (previous.length) {
      for (const p of previous) await workspace.open(p);
      if (previousTabs.active && paths.includes(previousTabs.active)) workspace.setActive(previousTabs.active);
      return;
    }
    const main = mainFile(paths, openedDir);
    if (main) await workspace.open(main);
  };

  const buildProjects = (paths: string[]) => hold(async () => {
    const roots = paths.filter((p) => p.endsWith("/dune-project")).map(parentOf);
    if (initialMode === "repl") roots.sort((a, b) => Number(b === SCRATCH) - Number(a === SCRATCH));
    for (const cwd of roots) await (await kernel.exec(["dune", "build"], () => {}, { cwd })).finished;
  });

  const boot = async () => {
    const outdated = await kernel.start(proxy, temporary);
    if (mobile && initialMode === "project" && temporary) notify("Projects open on a wider screen. On a phone, only the REPL is available");
    if (target === "wasm32") notify("This browser has no WebAssembly memory64, so OCaml runs in 32-bit mode with 31-bit ints");

    const opened = await openLinkedProjects();
    const shared = await addSharedFiles();
    const linked = await addLinkedExample();
    if (initialMode === "repl" || mobile) await ensureScratch(await linkedReplText());
    if (temporary && (await kernel.tree(WORK)).length === 0) await kernel.template();
    const paths = flatten(await workspace.refreshTree()).filter((e) => !e.dir).map((e) => e.path);
    if (opened.length) workspace.setOrigins(opened);
    setStatus("ready");

    const kept = takeKeptCopy();
    const keptMessage = describeKept(kept);
    if (keptMessage) notify(keptMessage);
    await openFirstFiles(paths, [
      link.file && `${WORK}/${link.file}`,
      shared?.active && `${WORK}/${shared.active}`,
      linked?.main,
      kept.active,
      kept.placed.length ? mainFile(paths, `${WORK}/${kept.placed[0][1]}`) : null,
    ], opened[0]?.dir);

    const requested = [...link.pkg, ...(linked?.example.pkg ?? [])];
    const requestedNames = new Set(requested.map(packageName));
    const toInstall = [...outdated.filter((n) => !requestedNames.has(packageName(n))), ...requested];
    if (outdated.length) notify("OCaml was updated since your packages were built. Reinstalling them");
    if (toInstall.length) await packages.install(toInstall);

    server.listen();
    await buildProjects(paths);
    setSettled(true);
    await server.start();
    if (!link.embed) await packages.fetchIndex();
  };

  useEffect(() => {
    boot().catch((e) => {
      setStatus("error");
      setProgress(messageOf(e));
    });
  }, []);

  useEffect(() => { if (status === "ready" && !temporary) store(TABS_KEY, { tabs, active }); }, [tabs, active, status]);

  return { status, settled, progress };
}
