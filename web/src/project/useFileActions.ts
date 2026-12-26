import { WORK, baseName, parentOf, relative } from "../files/paths";
import { saveBlob, saveZip } from "../files/transfer";
import { kernel } from "../kernel/kernel";
import type { Notify } from "../ui/useNotices";
import type { Workspace } from "./useWorkspace";

export function useFileActions(workspace: Workspace, notify: Notify) {
  const { markEdited, refreshTree, saveAll } = workspace;

  const isTaken = async (path: string) => {
    const taken = await kernel.exists(path);
    if (taken) notify(`${relative(path)} already exists`, "error");
    return taken;
  };

  const createFile = async (dir: string) => {
    const name = prompt("File name");
    if (!name || (await isTaken(`${dir}/${name}`))) return;
    await kernel.write(`${dir}/${name}`, "");
    markEdited();
    await refreshTree();
    workspace.open(`${dir}/${name}`);
  };

  const createFolder = async (dir: string) => {
    const name = prompt("Folder name");
    if (!name || (await isTaken(`${dir}/${name}`))) return;
    await kernel.mkdir(`${dir}/${name}`);
    markEdited();
    await refreshTree();
  };

  const remove = async (path: string) => {
    if (!confirm(`Delete ${relative(path)}?`)) return;
    await kernel.remove(path);
    markEdited();
    workspace.forget(path);
    refreshTree();
  };

  const relocate = async (from: string, to: string) => {
    if (await isTaken(to)) return;
    await saveAll();
    await kernel.rename(from, to);
    markEdited();
    workspace.relocate(from, to);
    refreshTree();
  };

  const move = (from: string, dir: string) => relocate(from, `${dir}/${baseName(from)}`);

  const rename = async (path: string) => {
    const name = prompt("New name", baseName(path));
    if (name && name !== baseName(path)) await relocate(path, `${parentOf(path)}/${name}`);
  };

  const download = async (path: string, isDir: boolean) => {
    await saveAll();
    if (!isDir) {
      saveBlob(new Blob([(await kernel.readBytes(path)) as Uint8Array<ArrayBuffer>]), baseName(path));
      return;
    }
    const entries = await kernel.files(path);
    const folder = path === WORK ? "" : baseName(path);
    await saveZip(entries.map((e) => ({ path: folder ? `${folder}/${e.path}` : e.path, data: e.data })), `${folder || "ocaml-playground"}.zip`);
  };

  return { createFile, createFolder, remove, move, rename, download };
}
