import { Kernel, EmscriptenProgram } from './kernel.mjs';
import { installCoreutils } from './coreutils.mjs';
import { untarInto, gunzip } from './tar.mjs';

// load(name) -> { factory, module: WebAssembly.Module } for ocamlrun and the programs;
// bundles: tar (or tar.gz) images of / to unpack
export const programs = {
  dune: ['/opam/bin/dune'],
  opam: ['/opam/bin/opam'],
  ocamllsp: ['/opam/bin/ocamllsp'],
  ocamlyacc: ['/opam/bin/ocamlyacc'],
  make: ['/bin/make', '/usr/bin/make'],
  sed: ['/bin/sed', '/usr/bin/sed'],
  gawk: ['/bin/awk', '/usr/bin/awk', '/bin/gawk', '/usr/bin/gawk'],
};

export async function boot({ load, bundles = [] }) {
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
  for (const [name, paths] of Object.entries(programs)) {
    const p = new LazyProgram(() => load(name));
    for (const path of paths) k.register(path, p);
  }
  return k;
}

// an emscripten program loaded when it first runs
export class LazyProgram {
  constructor(load) {
    this.load = load;
    this.program = null;
  }

  async start(proc) {
    if (!this.program) this.program = this.load().then((p) => new EmscriptenProgram(p.factory, p.module));
    return (await this.program).start(proc);
  }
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
