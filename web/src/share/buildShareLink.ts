import { type FileEntry, type Origin, fingerprint, isText } from "../files/files";
import { relative, within } from "../files/paths";
import { shareUrl } from "./link";

export type ShareContents = {
  files: FileEntry[];
  origins: Origin[];
  packages: [name: string, version: string][];
  active: string | null;
  pin: boolean;
  mode: "repl" | "project" | null;
};
export type ShareLink = { url: string; binaries: number };

function folderNames(origins: Origin[]) {
  const names = new Map<Origin, string>();
  const taken = new Set<string>();
  for (const origin of origins) {
    let name = origin.name;
    for (let i = 2; taken.has(name); i++) name = `${origin.name}_${i}`;
    taken.add(name);
    names.set(origin, name);
  }
  return names;
}

export async function buildShareLink({ files, origins, packages, active, pin, mode }: ShareContents): Promise<ShareLink> {
  const folders = folderNames(origins);
  const locate = (path: string) => {
    const origin = origins.find((o) => within(path, o.dir));
    if (!origin) return { sharedPath: relative(path), original: undefined };
    const inner = path.slice(origin.dir.length + 1);
    return { sharedPath: `${folders.get(origin)}/${inner}`, original: origin.files[inner] };
  };

  const decoder = new TextDecoder();
  const changed = files
    .map(({ path, data }) => ({ data, ...locate(path) }))
    .filter(({ data, original }) => original === undefined || original !== fingerprint(data));
  const texts = changed.filter(({ data }) => isText(data));

  const url = await shareUrl(
    { active: null, files: texts.map(({ sharedPath, data }) => [sharedPath, decoder.decode(data)]) },
    {
      open: origins.map((o) => (pin ? o.pinned : o.spec)),
      pkg: packages.map(([name, version]) => (pin ? `${name}.${version}` : name)),
      file: active && locate(active).sharedPath,
      mode,
    },
  );
  return { url, binaries: changed.length - texts.length };
}
