import { Kernel, EmscriptenProgram } from './kernel.mjs';
import { installCoreutils } from './coreutils.mjs';
import { untarInto, gunzip } from './tar.mjs';

// load(name) -> { factory, module: WebAssembly.Module } for ocamlrun, dune and opam;
// bundles: tar (or tar.gz) images of / to unpack
export async function boot({ load, bundles = [], programs = ['dune', 'opam'] }) {
  const ocamlrun = await load('ocamlrun');
  const root = await ocamlrun.factory({
    noInitialRun: true,
    instantiateWasm(imports, receive) {
      WebAssembly.instantiate(ocamlrun.module, imports).then((i) => receive(i, ocamlrun.module));
      return {};
    },
  });
  const FS = root.FS;
  const k = new Kernel({ rootFS: FS, ocamlrun: new EmscriptenProgram(ocamlrun.factory, ocamlrun.module, { generic: true }) });
  for (const d of k.shared) try { FS.mkdirTree(d); } catch (e) {}
  installCoreutils(k);
  for (const b of bundles) {
    const bytes = b[0] === 0x1f && b[1] === 0x8b ? await gunzip(b) : b;
    untarInto(FS, bytes);
  }
  for (const name of programs) {
    const p = await load(name);
    k.register('/opam/bin/' + name, new EmscriptenProgram(p.factory, p.module));
  }
  return k;
}

export const defaultEnv = {
  PATH: '/opam/bin:/bin:/usr/bin',
  OCAMLLIB: '/opam/lib/ocaml',
  OPAM_SWITCH_PREFIX: '/opam',
  HOME: '/home',
  TMPDIR: '/tmp',
  OCAML_EMCC_STUBLIBS: '/opam/lib/ow-stublibs',
  CAML_LD_LIBRARY_PATH: '/opam/lib/stublibs:/opam/lib/ocaml/stublibs',
};
