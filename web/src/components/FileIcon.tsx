import { Binary, File, FileArchive, FileCode, FileCog, FileImage, FileJson, FileTerminal, FileText, FileType, Folder, FolderCheck, FolderCode, FolderCog, FolderDot, FolderGit2, FolderOpen, Package, type LucideIcon } from "lucide-react";

type Look = [LucideIcon, string];

const byName: Record<string, Look> = {
  dune: [FileCog, "--i-build"],
  "dune-project": [FileCog, "--i-build"],
  "dune-workspace": [FileCog, "--i-build"],
  Makefile: [FileCog, "--i-build"],
  GNUmakefile: [FileCog, "--i-build"],
  "CMakeLists.txt": [FileCog, "--i-build"],
  opam: [Package, "--i-pkg"],
  ".gitignore": [FileCog, "--muted"],
  ".gitattributes": [FileCog, "--muted"],
  ".ocamlformat": [FileCog, "--muted"],
  ".merlin": [FileCog, "--muted"],
};

const byExt: Record<string, Look> = {
  ml: [FileCode, "--i-ml"],
  mli: [FileType, "--i-ml"],
  mll: [FileCode, "--i-lex"],
  mly: [FileCode, "--i-lex"],
  c: [FileCode, "--i-c"],
  h: [FileType, "--i-lex"],
  cc: [FileCode, "--i-c"],
  cpp: [FileCode, "--i-c"],
  cxx: [FileCode, "--i-c"],
  hh: [FileType, "--i-lex"],
  hpp: [FileType, "--i-lex"],
  opam: [Package, "--i-pkg"],
  sh: [FileTerminal, "--i-green"],
  json: [FileJson, "--i-build"],
  yml: [FileCog, "--muted"],
  yaml: [FileCog, "--muted"],
  toml: [FileCog, "--muted"],
  md: [FileText, "--i-c"],
  txt: [FileText, "--fg"],
  csv: [FileText, "--i-green"],
  zip: [FileArchive, "--i-archive"],
  tar: [FileArchive, "--i-archive"],
  gz: [FileArchive, "--i-archive"],
  tgz: [FileArchive, "--i-archive"],
  tbz: [FileArchive, "--i-archive"],
  bz2: [FileArchive, "--i-archive"],
  xz: [FileArchive, "--i-archive"],
  png: [FileImage, "--i-lex"],
  jpg: [FileImage, "--i-lex"],
  jpeg: [FileImage, "--i-lex"],
  gif: [FileImage, "--i-lex"],
  svg: [FileImage, "--i-lex"],
  webp: [FileImage, "--i-lex"],
};

const binary = new Set(["byte", "exe", "bc", "wasm", "o", "a", "so", "cmo", "cmi", "cma", "cmx", "cmxa", "cmt", "cmti", "cmj"]);

const folders: Record<string, Look> = {
  ".git": [FolderGit2, "--i-archive"],
  _build: [FolderCog, "--muted"],
  _opam: [FolderCog, "--muted"],
  node_modules: [FolderCog, "--muted"],
  bin: [FolderCode, "--i-c"],
  src: [FolderCode, "--i-c"],
  lib: [FolderCode, "--i-c"],
  test: [FolderCheck, "--i-green"],
  tests: [FolderCheck, "--i-green"],
};

function look(name: string, dir: boolean, open: boolean): Look {
  if (dir) return folders[name] ?? (name.startsWith(".") ? [FolderDot, "--muted"] : [open ? FolderOpen : Folder, "--i-folder"]);
  if (byName[name]) return byName[name];
  if (/^(README|LICENSE|LICENCE|CHANGES|CHANGELOG|COPYING)/i.test(name)) return [FileText, "--i-c"];
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  if (binary.has(ext)) return [Binary, "--muted"];
  return byExt[ext] ?? [File, "--muted"];
}

export function FileIcon({ name, dir = false, open = false }: { name: string; dir?: boolean; open?: boolean }) {
  const [Icon, color] = look(name, dir, open);
  return <Icon size={14} style={{ color: `var(${color})` }} />;
}
