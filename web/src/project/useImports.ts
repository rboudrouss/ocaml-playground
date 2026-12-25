import { type FileEntry, archiveFiles, isArchive, splitTop } from "../files/files";
import type { Project } from "../files/github";
import { flatten, mainFile, relative } from "../files/paths";
import { readDropped, readInput } from "../files/transfer";
import { kernel } from "../kernel/kernel";
import { type Notify, messageOf } from "../ui/useNotices";
import { addExample, addFolder, addProject } from "./addFiles";
import type { Example } from "./examples";
import type { Workspace } from "./useWorkspace";

const LISTED_MAX = 3;

type Options = { workspace: Workspace; notify: Notify; installPackages: (names: string[]) => Promise<void> };

export function useImports({ workspace, notify, installPackages }: Options) {
  const { markEdited, refreshTree, open } = workspace;

  const addLooseFiles = async (dir: string, files: FileEntry[]) => {
    const clashes: string[] = [];
    for (const f of files) if (await kernel.exists(`${dir}/${f.path}`)) clashes.push(f.path);
    if (clashes.length && !confirm(`Replace ${clashes.join(", ")} in ${relative(dir) || "your files"}?`)) return [];
    await kernel.importFiles(dir, files);
    for (const f of files) workspace.replaceOpen(`${dir}/${f.path}`, f.data);
    return files.map((f) => `${dir}/${f.path}`);
  };

  const addFound = async (dir: string, found: FileEntry[]) => {
    if (!found.length) return;
    const isTopArchive = (f: FileEntry) => !f.path.includes("/") && isArchive(f.path);
    const placed: string[] = [];
    try {
      for (const archive of found.filter(isTopArchive)) {
        const { name, files } = await archiveFiles(archive.path, archive.data);
        placed.push(await addFolder(dir, name, files));
      }
      for (const { name, files } of splitTop(found.filter((f) => !isTopArchive(f)))) {
        if (name) placed.push(await addFolder(dir, name, files));
        else placed.push(...(await addLooseFiles(dir, files)));
      }
    } catch (e) {
      notify(messageOf(e), "error");
    }
    markEdited();
    await refreshTree();
    if (placed.length) notify(`Imported ${placed.length > LISTED_MAX ? `${placed.length} items` : placed.map(relative).join(", ")}`);
  };

  const importFiles = async (dir: string, list: FileList) => addFound(dir, await readInput(list));

  const importDropped = (dir: string, items: DataTransferItemList) =>
    readDropped(items).then((found) => addFound(dir, found), (e) => notify(messageOf(e), "error"));

  const importRepository = async (project: Project) => {
    const origin = await addProject(project);
    workspace.addOrigin(origin);
    markEdited();
    const main = mainFile(flatten(await refreshTree()).map((e) => e.path), origin.dir);
    if (main) await open(main);
    notify(`${project.spec} imported into ${relative(origin.dir)}`);
  };

  const openExample = async (example: Example) => {
    const dir = await addExample(example);
    markEdited();
    await open(`${dir}/${example.main}`);
    await refreshTree();
    if (example.pkg) await installPackages(example.pkg);
  };

  return { importFiles, importDropped, importRepository, openExample };
}
