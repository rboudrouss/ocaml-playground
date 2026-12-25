import { zip } from "./archive";
import { type FileEntry, skippedDir, skippedPath } from "./files";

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

export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export async function saveZip(files: FileEntry[], name: string) {
  saveBlob(await zip(files.map((f) => ({ name: f.path, data: f.data }))), name);
}
