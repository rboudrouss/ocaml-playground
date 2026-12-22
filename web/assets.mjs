// the kernel's programs and the base images: served path -> file, relative to the repository
const programs = {
  ocamlrun: 'runtime/out',
  dune: 'dune-wasm/out',
  opam: 'opam-wasm/out',
  ocamllsp: 'lsp-wasm/out',
  ocamlyacc: 'tools/out',
  make: 'tools/out',
  sed: 'tools/out',
  gawk: 'tools/out',
  coreutils: 'tools/out',
  grep: 'tools/out',
  diff: 'tools/out',
  cmp: 'tools/out',
  find: 'tools/out',
  xargs: 'tools/out',
  dash: 'tools/out',
  clang: 'clang-wasm/out',
  lld: 'clang-wasm/out',
  'llvm-ar': 'clang-wasm/out',
  chost: 'runtime/out',
};

/** @type {Record<string, string>} */
export const assets = { 'bundle/base.tar.gz': 'out/bundle/base.tar.gz', 'bundle/cc.tar.gz': 'out/bundle/cc.tar.gz' };
for (const [name, dir] of Object.entries(programs))
  for (const ext of ['.js', '.wasm']) assets[`wasm/${name}${ext}`] = `${dir}/${name}${ext}`;

/** @type {Record<string, string>} */
export const types = { '.wasm': 'application/wasm', '.js': 'text/javascript', '.gz': 'application/gzip' };
