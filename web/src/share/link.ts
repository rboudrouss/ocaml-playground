function toBase64Url(bytes: Uint8Array) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const fromBase64Url = (s: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function pipe(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}
const deflate = async (text: string) => toBase64Url(await pipe(new TextEncoder().encode(text), new CompressionStream("deflate-raw")));
const inflate = async (s: string) => new TextDecoder().decode(await pipe(fromBase64Url(s), new DecompressionStream("deflate-raw")));

export type Shared = { active: string | null; files: [string, string][] };
export type LinkParams = { open: string[]; pkg: string[]; file?: string | null; mode?: "repl" | "project" | null };

const linkParams = ["open", "pkg", "file", "temp", "example", "embed", "repl", "project"];

export const validPath = (p: string) =>
  p.length > 0 && !p.startsWith("/") && p.split("/").every((s) => s !== "" && s !== "." && s !== "..");

export async function shareUrl(shared: Shared, params: LinkParams, base = location.href) {
  const url = new URL(base);
  for (const p of linkParams) url.searchParams.delete(p);
  for (const o of params.open) url.searchParams.append("open", o);
  for (const p of params.pkg) url.searchParams.append("pkg", p);
  if (params.file) url.searchParams.set("file", params.file);
  if (params.mode) url.searchParams.set(params.mode, "");
  url.hash = shared.files.length ? `files=${await deflate(JSON.stringify(shared))}` : "";
  return url.href;
}

export async function sharedFiles(): Promise<Shared | null> {
  const m = /^#files=(.+)$/.exec(location.hash);
  if (!m) return null;
  try {
    const s = JSON.parse(await inflate(m[1]));
    const pair = (f: unknown): f is [string, string] =>
      Array.isArray(f) && f.length === 2 && f.every((x) => typeof x === "string") && validPath(f[0]);
    return {
      active: typeof s?.active === "string" ? s.active : null,
      files: Array.isArray(s?.files) ? s.files.filter(pair) : [],
    };
  } catch {
    return null;
  }
}

const query = new URLSearchParams(location.search);
const unique = (l: string[]) => [...new Set(l.map((s) => s.trim()).filter(Boolean))];

export const link = {
  embed: query.has("embed"),
  temp: query.has("temp"),
  open: unique(query.getAll("open")),
  pkg: unique(query.getAll("pkg")),
  file: query.get("file"),
  example: query.get("example"),
  files: /^#files=/.test(location.hash),
  mode: (query.has("repl") ? "repl" : query.has("project") ? "project" : null) as "repl" | "project" | null,
};

export const temporary =
  link.embed || link.temp || link.files || link.open.length > 0 || link.pkg.length > 0 || link.example !== null;

export function withoutLink(href = location.href) {
  const url = new URL(href);
  for (const p of linkParams) url.searchParams.delete(p);
  url.hash = "";
  return url.href;
}

export function embedUrl(href: string) {
  const url = new URL(href);
  const rest = url.searchParams.toString();
  url.search = `?embed${rest ? `&${rest}` : ""}`;
  return url.href;
}

export function standaloneUrl(href = location.href) {
  const url = new URL(href);
  url.searchParams.delete("embed");
  return url.href;
}

const attribute = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
export const embedCode = (src: string) =>
  `<iframe src="${attribute(src)}" title="OCaml" width="100%" height="600" ` +
  `style="border: 1px solid #ccc; border-radius: 6px" loading="lazy"></iframe>`;

export const longUrl = 8 * 1024;
export const maxUrl = 2 * 1024 * 1024;
