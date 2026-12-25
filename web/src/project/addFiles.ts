import { type FileEntry, type Origin, fingerprint } from "../files/files";
import type { Project } from "../files/github";
import { WORK } from "../files/paths";
import { kernel } from "../kernel/kernel";
import type { Example } from "./examples";

export const textEntries = (files: [path: string, text: string][]): FileEntry[] => {
  const encoder = new TextEncoder();
  return files.map(([path, text]) => ({ path, data: encoder.encode(text) }));
};

export async function addFolder(parent: string, name: string, files: FileEntry[]) {
  const dir = await kernel.freeFolder(parent, name, files);
  await kernel.importFiles(dir, files);
  return dir;
}

export async function addProject({ name, files, spec, pinned }: Project): Promise<Origin> {
  const dir = await addFolder(WORK, name, files);
  return { dir, name, spec, pinned, files: Object.fromEntries(files.map((f) => [f.path, fingerprint(f.data)])) };
}

export const addExample = ({ name, files }: Example) => addFolder(WORK, name, textEntries(Object.entries(files)));
