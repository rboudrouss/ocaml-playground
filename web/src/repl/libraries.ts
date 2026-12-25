import { kernel } from "../kernel/kernel";

// #require "a, b" lines of the file, as the toplevel reads them
export const required = (text: string) =>
  [...text.matchAll(/^\s*#require\s+"([^"]*)"/gm)].flatMap((m) => m[1].split(/[\s,]+/).filter(Boolean));

const distributed = new Set(["str", "unix", "threads", "dynlink", "bigarray", "runtime_events", "compiler-libs", "stdlib", "ocaml"]);
// the opam package of a findlib library, null for those of the compiler
export const packageOf = (lib: string) => {
  const top = lib.split(".")[0];
  return distributed.has(top) ? null : top;
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const metaLines = (meta: string, path: string[]) => {
  const stack: string[] = [];
  const lines: string[] = [];
  for (const line of meta.split("\n")) {
    const open = /^\s*package\s+"([^"]+)"\s*\(/.exec(line);
    if (open) stack.push(open[1]);
    else if (/^\s*\)/.test(line)) stack.pop();
    else if (stack.join(".") === path.join(".")) lines.push(line);
  }
  return lines;
};
const metaField = (meta: string, path: string[], field: string) =>
  metaLines(meta, path).map((l) => new RegExp(`^\\s*${escape(field)}\\s*=\\s*"([^"]*)"`).exec(l)?.[1]).find((v) => v !== undefined) ?? "";

const readPackageFile = async (pkg: string, file: string) => {
  const path = `/opam/lib/${pkg}/${file}`;
  return (await kernel.exists(path)) ? kernel.read(path) : "";
};

// a ppx rewriter or deriver, which dune applies instead of linking
export async function isPpx(lib: string) {
  const pkg = packageOf(lib);
  if (!pkg) return false;
  if (new RegExp(`\\(name ${escape(lib)}\\)\\s*\\(kind ppx_`).test(await readPackageFile(pkg, "dune-package"))) return true;
  return metaField(await readPackageFile(pkg, "META"), lib.split(".").slice(1), "library_kind").startsWith("ppx_");
}

export async function archiveOf(lib: string) {
  const [pkg, ...path] = lib.split(".");
  const meta = await readPackageFile(pkg, "META");
  const archive = metaField(meta, path, "archive(byte)");
  if (!archive) return null;
  const directories = path.map((_, i) => metaField(meta, path.slice(0, i + 1), "directory")).filter(Boolean);
  return ["/opam/lib", pkg, ...directories, archive].join("/");
}

export async function requirementsOf(lib: string) {
  const [pkg, ...path] = lib.split(".");
  return metaField(await readPackageFile(pkg, "META"), path, "requires").split(/[\s,]+/).filter(Boolean);
}

export async function hasOwnLibrary(pkg: string) {
  const dune = await readPackageFile(pkg, "dune-package");
  if (dune) return new RegExp(`\\(library\\s*\\(name ${escape(pkg)}\\)`).test(dune);
  return metaLines(await readPackageFile(pkg, "META"), []).some((l) => /^\s*(archive|requires)\s*[(=]/.test(l));
}
