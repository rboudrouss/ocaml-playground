import type { FileEntry } from "./files";
import { zip } from "./zip";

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
