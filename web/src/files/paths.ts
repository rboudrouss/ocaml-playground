import type { Entry } from "../kernel/kernel";

export const WORK = "/work";

export const relative = (path: string) => path.replace(/^\/work\/?/, "");
export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1);
export const parentOf = (path: string) => path.slice(0, path.lastIndexOf("/")) || WORK;
export const within = (path: string, dir: string) => path === dir || path.startsWith(dir + "/");

export const projectRoots = (paths: string[], dir = WORK) =>
  paths.filter((p) => p.endsWith("/dune-project") && within(p, dir)).map(parentOf);

export const flatten = (entries: Entry[]): Entry[] => entries.flatMap((e) => [e, ...flatten(e.children ?? [])]);

export function mainFile(paths: string[], dir = WORK) {
  const mine = paths.filter((p) => within(p, dir));
  return mine.find((p) => p.endsWith("/bin/main.ml")) ?? mine.find((p) => p.endsWith("/main.ml")) ?? mine.find((p) => p.endsWith(".ml"));
}
