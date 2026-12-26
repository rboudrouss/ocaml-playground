// the kernel's programs and the base images: served path -> file, relative to the repository.
// Those of the wasm32 build (make compat) are served under wasm32/
const programs = [
  'ocamlrun', 'chost', 'dune', 'opam', 'ocamllsp', 'ocamlc', 'ocamldep', 'ocamllex', 'ocamlobjinfo',
  'ocamlyacc', 'repl', 'make', 'sed', 'gawk', 'coreutils', 'grep', 'diff', 'cmp', 'find', 'xargs', 'dash',
  'clang', 'lld', 'llvm-ar',
];

/** @type {Record<string, string>} */
export const assets = {};
for (const [served, out] of [['', 'out/'], ['wasm32/', 'out/wasm32/']]) {
  for (const b of ['base', 'cc']) assets[`${served}bundle/${b}.tar.gz`] = `${out}bundle/${b}.tar.gz`;
  for (const name of programs)
    for (const ext of ['.js', '.wasm']) assets[`${served}wasm/${name}${ext}`] = `${out}wasm/${name}${ext}`;
}

/** @type {Record<string, string>} */
export const types = { '.wasm': 'application/wasm', '.js': 'text/javascript', '.gz': 'application/gzip' };
