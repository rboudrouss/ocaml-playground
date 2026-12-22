// the kernel's programs and the base images: served path -> file, relative to the repository
const programs = ['ocamlrun', 'chost', 'dune', 'opam', 'ocamllsp', 'ocamlyacc', 'make', 'sed', 'gawk', 'coreutils',
  'grep', 'diff', 'cmp', 'find', 'xargs', 'dash', 'clang', 'lld', 'llvm-ar'];

/** @type {Record<string, string>} */
export const assets = { 'bundle/base.tar.gz': 'out/bundle/base.tar.gz', 'bundle/cc.tar.gz': 'out/bundle/cc.tar.gz' };
for (const name of programs)
  for (const ext of ['.js', '.wasm']) assets[`wasm/${name}${ext}`] = `out/wasm/${name}${ext}`;

/** @type {Record<string, string>} */
export const types = { '.wasm': 'application/wasm', '.js': 'text/javascript', '.gz': 'application/gzip' };
