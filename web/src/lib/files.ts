import { readArchive } from "./archive";

export type FileEntry = { path: string; data: Uint8Array };

const skippedDir = (name: string) => name.startsWith(".") || name === "_build" || name === "node_modules";
export const skippedPath = (path: string) => path.split("/").slice(0, -1).some(skippedDir);

export const isArchive = (name: string) => /\.(zip|tar|tar\.gz|tgz)$/i.test(name);

export const folderName = (n: string) => n.replace(/[^A-Za-z0-9_.-]/g, "_").replace(/^[.-]/, "_") || "imported";

const bytes = async (f: File) => new Uint8Array(await f.arrayBuffer());

export async function readInput(list: FileList | File[]): Promise<FileEntry[]> {
  const out: FileEntry[] = [];
  for (const f of Array.from(list)) {
    const path = f.webkitRelativePath || f.name;
    if (!skippedPath(path)) out.push({ path, data: await bytes(f) });
  }
  return out;
}

type FsEntry = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (ok: (f: File) => void, fail: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (es: FsEntry[]) => void, fail: (e: unknown) => void) => void };
};

export async function readDropped(items: DataTransferItemList): Promise<FileEntry[]> {
  const roots = Array.from(items)
    .map((i) => (i as unknown as { webkitGetAsEntry?: () => FsEntry | null }).webkitGetAsEntry?.() ?? null)
    .filter((e): e is FsEntry => e !== null);
  const out: FileEntry[] = [];
  const walk = async (e: FsEntry, at: string): Promise<void> => {
    const path = at + e.name;
    if (e.isDirectory) {
      if (at && skippedDir(e.name)) return;
      const reader = e.createReader!();
      for (;;) {
        const batch = await new Promise<FsEntry[]>((ok, fail) => reader.readEntries(ok, fail));
        if (batch.length === 0) break;
        for (const c of batch) await walk(c, path + "/");
      }
    } else {
      const f = await new Promise<File>((ok, fail) => e.file!(ok, fail));
      out.push({ path, data: await bytes(f) });
    }
  };
  for (const e of roots) await walk(e, "");
  return out;
}

export async function archiveFiles(fileName: string, data: Uint8Array): Promise<{ name: string; files: FileEntry[] }> {
  const entries = (await readArchive(fileName, data)).map((e) => ({ path: e.name.replace(/^\.\//, ""), data: e.data }));
  const tops = new Set(entries.map((e) => (e.path.includes("/") ? e.path.split("/")[0] : "")));
  const top = tops.size === 1 && !tops.has("") ? [...tops][0] : null;
  const files = entries
    .map((e) => ({ path: top ? e.path.slice(top.length + 1) : e.path, data: e.data }))
    .filter((e) => e.path && !skippedPath(e.path));
  const base = (top ?? fileName.split("/").pop()!).replace(/\.(zip|tar|tar\.gz|tgz)$/i, "");
  return { name: folderName(base), files };
}

export function splitTop(found: FileEntry[]): { name: string; files: FileEntry[] }[] {
  const groups = new Map<string, FileEntry[]>();
  for (const f of found) {
    const i = f.path.indexOf("/");
    const top = i < 0 ? "" : f.path.slice(0, i);
    groups.set(top, [...(groups.get(top) ?? []), { path: i < 0 ? f.path : f.path.slice(i + 1), data: f.data }]);
  }
  return [...groups].map(([name, files]) => ({ name, files }));
}

export const isText = (data: Uint8Array) => {
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(data);
    return !data.includes(0);
  } catch {
    return false;
  }
};

export function fingerprint(data: Uint8Array) {
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) h = Math.imul(h ^ data[i], 0x01000193);
  return (h >>> 0).toString(16) + ":" + data.length;
}

export type Origin = { dir: string; name: string; spec: string; pinned: string; files: Record<string, string> };
