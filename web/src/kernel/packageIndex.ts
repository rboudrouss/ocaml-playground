import { kernel } from "./kernel";

type Exec = (argv: string[], cwd: string) => Promise<{ code: number }>;

const execQuietly: Exec = async (argv, cwd) => ({ code: await (await kernel.exec(argv, () => {}, { cwd })).finished });

let fetching: Promise<boolean> | null = null;

export async function ensureIndex(exec = execQuietly) {
  if ((await kernel.packages()).names.length > 0) return true;
  fetching ??= exec(["opam", "update"], "/work")
    .then(({ code }) => code === 0)
    .finally(() => { fetching = null; });
  return fetching;
}
