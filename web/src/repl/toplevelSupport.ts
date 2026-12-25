import { kernel } from "../kernel/kernel";
import { archiveOf, requirementsOf } from "./libraries";

const LIB = "/opam/lib/";

const loadedArchives = (setup: string) => [...setup.matchAll(/^#load "([^"]+)"/gm)].map((m) => m[1]);
const packageAt = (archive: string) => (archive.startsWith(LIB) ? archive.slice(LIB.length).split("/")[0] : null);

async function supportOf(pkg: string, loaded: string[]) {
  const archive = await archiveOf(`${pkg}.top`);
  if (!archive || loaded.includes(archive) || !(await kernel.exists(archive))) return null;
  for (const lib of await requirementsOf(`${pkg}.top`)) {
    const required = lib.startsWith("compiler-libs") ? null : await archiveOf(lib);
    if (required && !loaded.includes(required)) return null;
  }
  return archive;
}

export async function toplevelSupport(setup: string) {
  const loaded = loadedArchives(setup);
  const packages = new Set(loaded.map(packageAt).filter((p): p is string => p !== null));
  const archives = await Promise.all([...packages].map((p) => supportOf(p, loaded)));
  return archives.filter((a): a is string => a !== null).map((a) => `#load "${a}";;\n`);
}
