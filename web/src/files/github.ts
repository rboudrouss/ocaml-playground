import { archiveFiles, type FileEntry, folderName, skippedPath } from "./files";

export type Repo = { owner: string; repo: string; ref: string | null };
export type Opened = Repo & { folder: string };

export function gitHubRepository(spec: string): Repo | null {
  const s = spec.trim();
  let m = /^([\w.-]+)\/([\w.-]+?)(?:@([^\s]+))?$/.exec(s);
  if (m) return { owner: m[1], repo: m[2], ref: m[3] ?? null };
  m = /^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^?#]+))?\/?(?:[?#].*)?$/.exec(s);
  if (m) return { owner: m[1], repo: m[2], ref: m[3] ?? null };
  m = /^https?:\/\/(?:github\.com\/([\w.-]+)\/([\w.-]+)\/archive|codeload\.github\.com\/([\w.-]+)\/([\w.-]+)\/(?:zip|tar\.gz)|api\.github\.com\/repos\/([\w.-]+)\/([\w.-]+)\/(?:zip|tar)ball)\/(?:refs\/(?:heads|tags)\/)?([^?#]+?)(?:\.zip|\.tar\.gz)?(?:[?#].*)?$/.exec(s);
  if (m) return { owner: m[1] ?? m[3] ?? m[5], repo: m[2] ?? m[4] ?? m[6], ref: m[7] };
  return null;
}

export function gitHubFolder(spec: string): Opened | null {
  const s = spec.trim();
  const url = /^https?:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/tree\/([^/?#]+)((?:\/[^?#]*)?))?\/?(?:[?#].*)?$/.exec(s);
  if (url) return { owner: url[1], repo: url[2], ref: url[3] ?? null, folder: trim(url[4] ?? "") };
  if (/^https?:/.test(s)) {
    const gh = gitHubRepository(s);
    return gh && { ...gh, folder: "" };
  }
  const [repo, ...rest] = s.split(":");
  const gh = gitHubRepository(repo);
  return gh && { ...gh, folder: trim(rest.join(":")) };
}

const trim = (folder: string) => folder.replace(/^\/+|\/+$/g, "");

export const openSpec = ({ owner, repo, ref, folder }: Opened) =>
  `${owner}/${repo}${ref ? `@${ref}` : ""}${folder ? `:${folder}` : ""}`;

export const openable = (spec: string) => gitHubFolder(spec) !== null || /^https?:\/\/\S+$/.test(spec.trim());

export const isCommit = (ref: string) => /^[0-9a-f]{40}$/i.test(ref);

export async function latestCommit(owner: string, repo: string, ref = "HEAD"): Promise<string> {
  if (isCommit(ref)) return ref;
  const r = await fetch(`https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(ref)}`, {
    headers: { Accept: "application/vnd.github.sha" },
  });
  if (r.status === 404 || r.status === 422)
    throw new Error(ref === "HEAD" ? `${owner}/${repo} is not a public GitHub repository` : `${owner}/${repo}@${ref} not found`);
  if (r.status === 403 || r.status === 429)
    throw new Error(`GitHub is limiting requests (HTTP ${r.status}). Try again later, or give a commit hash with owner/repo@commit`);
  if (!r.ok) throw new Error(`GitHub answered HTTP ${r.status}`);
  const sha = (await r.text()).trim();
  if (!isCommit(sha)) throw new Error(`GitHub gave no commit for ${owner}/${repo}@${ref}`);
  return sha;
}

const maxFiles = 3000;
const maxBytes = 64 * 1024 * 1024;

async function jsDelivrFile(at: string, path: string): Promise<FileEntry> {
  const r = await fetch(`https://cdn.jsdelivr.net/gh/${at}/${path.split("/").map(encodeURIComponent).join("/")}`);
  if (!r.ok) throw new Error(`${at}/${path}: HTTP ${r.status}`);
  return { path, data: new Uint8Array(await r.arrayBuffer()) };
}

async function jsDelivrFiles(at: string, paths: string[], progress: (done: number, total: number) => void) {
  const files: FileEntry[] = [];
  let next = 0;
  const worker = async () => {
    while (next < paths.length) {
      files.push(await jsDelivrFile(at, paths[next++]));
      progress(files.length, paths.length);
    }
  };
  await Promise.all(Array.from({ length: 8 }, worker));
  return files;
}

const tryFetch = (url: string) => fetch(url).catch(() => null);

async function download(spec: string, proxy: string) {
  const url = spec.trim();
  const r = (await tryFetch(url)) ?? (proxy ? await tryFetch(proxy + url) : null);
  if (!r)
    throw new Error(`${url} could not be downloaded, its server may not let other sites download it (CORS). Download it, then import the archive`);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return [new URL(url).pathname, new Uint8Array(await r.arrayBuffer())] as const;
}

export type Project = { name: string; files: FileEntry[]; spec: string; pinned: string };

export async function fetchProject(spec: string, proxy: string, progress: (done: number, total: number) => void): Promise<Project> {
  const gh = gitHubFolder(spec);
  if (!gh) {
    const { name, files } = await archiveFiles(...(await download(spec, proxy)));
    return { name, files, spec: spec.trim(), pinned: spec.trim() };
  }
  const sha = await latestCommit(gh.owner, gh.repo, gh.ref ?? "HEAD");
  const at = `${gh.owner}/${gh.repo}@${sha}`;
  const r = await fetch(`https://data.jsdelivr.com/v1/packages/gh/${at}?structure=flat`);
  if (r.status === 404) throw new Error(`${at} not found: no public repository with this branch, tag or commit`);
  if (r.status === 403 || r.status === 429) throw new Error(`jsDelivr refuses more requests for now (HTTP ${r.status})`);
  if (!r.ok) throw new Error(`jsDelivr answered HTTP ${r.status}`);
  const listing: { files: { name: string; size: number }[] } = await r.json();
  const prefix = gh.folder ? `${gh.folder}/` : "";
  const wanted = listing.files
    .map((f) => ({ path: f.name.replace(/^\//, ""), size: f.size }))
    .filter((f) => f.path.startsWith(prefix) && !skippedPath(f.path.slice(prefix.length)));
  if (gh.folder && wanted.length === 0) throw new Error(`${at} has no folder ${gh.folder}`);
  if (wanted.length > maxFiles) throw new Error(`${at} has ${wanted.length} files, more than ${maxFiles}: open one of its folders (owner/repo:folder)`);
  if (wanted.reduce((n, f) => n + f.size, 0) > maxBytes) throw new Error(`${at} is larger than ${maxBytes >> 20} MB: open one of its folders (owner/repo:folder)`);
  const files = (await jsDelivrFiles(at, wanted.map((f) => f.path), progress)).map((f) => ({ path: f.path.slice(prefix.length), data: f.data }));
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return {
    name: folderName(gh.folder.split("/").pop() || gh.repo),
    files,
    spec: openSpec(gh),
    pinned: openSpec({ ...gh, ref: sha }),
  };
}
