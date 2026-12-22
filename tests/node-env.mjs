// Node harness: a kernel whose root file system holds a copy of the switch's files
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { Kernel, EmscriptenProgram, SinkEnd, SourceEnd } from '../kernel/kernel.mjs';
import { installCoreutils } from '../kernel/coreutils.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(new URL(import.meta.url).pathname);
export const prefix = process.env.OPAM_SWITCH_PREFIX;

export async function makeKernel() {
  const createOcamlrun = require(path.join(here, '../runtime/out/ocamlrun.js'));
  const wasmModule = await WebAssembly.compile(fs.readFileSync(path.join(here, '../runtime/out/ocamlrun.wasm')));
  const rootModule = await createOcamlrun({
    noInitialRun: true,
    instantiateWasm(imports, receive) {
      WebAssembly.instantiate(wasmModule, imports).then((i) => receive(i, wasmModule));
      return {};
    },
  });
  const FS = rootModule.FS;
  const ocamlrun = new EmscriptenProgram(createOcamlrun, wasmModule, { generic: true });
  const k = new Kernel({ rootFS: FS, ocamlrun });
  for (const d of k.shared) try { FS.mkdirTree(d); } catch (e) {}
  installCoreutils(k);
  // the C of these libraries is in ocamlrun: their dll*.so are empty side modules
  const empty = fs.readFileSync(path.join(here, '../runtime/out/empty.so'));
  FS.mkdirTree('/opam/lib/ow-stublibs');
  for (const n of ['unixbyt', 'camlstrbyt', 'threads', 'camlruntime_eventsbyt'])
    FS.writeFile(`/opam/lib/ow-stublibs/dll${n}.so`, empty);
  return k;
}

export async function addDune(k, dir) {
  const createDune = require(path.join(dir, 'dune.js'));
  const mod = await WebAssembly.compile(fs.readFileSync(path.join(dir, 'dune.wasm')));
  k.register('/opam/bin/dune', new EmscriptenProgram(createDune, mod));
}

export function copyIn(FS, src, dst, filter = () => true) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    try { FS.mkdirTree(dst); } catch (e) {}
    for (const f of fs.readdirSync(src)) {
      const s = path.join(src, f);
      if (!filter(s)) continue;
      copyIn(FS, s, dst + '/' + f, filter);
    }
  } else if (st.isFile()) {
    try { FS.mkdirTree(dst.slice(0, dst.lastIndexOf('/'))); } catch (e) {}
    FS.writeFile(dst, fs.readFileSync(src));
    if (st.mode & 0o111) FS.chmod(dst, 0o755);
  }
}

export async function run(k, argv, { cwd = '/work', env = {}, input } = {}) {
  const out = [], err = [];
  const dec = new TextDecoder();
  const proc = await k.run(argv, {
    cwd,
    env: { PATH: '/opam/bin:/bin:/usr/bin', OCAMLLIB: '/opam/lib/ocaml', HOME: '/home', TMPDIR: '/tmp', OCAML_EMCC_STUBLIBS: '/opam/lib/ow-stublibs', ...env },
    stdin: input !== undefined ? new SourceEnd(k, input) : undefined,
    stdout: new SinkEnd((b) => out.push(dec.decode(b))),
    stderr: new SinkEnd((b) => err.push(dec.decode(b))),
  });
  const code = await proc.done;
  return { code, out: out.join(''), err: err.join('') };
}
