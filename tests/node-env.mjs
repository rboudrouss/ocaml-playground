// Node harness: the kernel booted as in the browser, with out/bundle/base.tar.gz
import fs from 'fs';
import path from 'path';
import { SinkEnd, SourceEnd } from '../kernel/kernel.mjs';
import { boot, defaultEnv } from '../kernel/boot.mjs';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const dirs = { ocamlrun: 'runtime/out', dune: 'dune-wasm/out', opam: 'opam-wasm/out', ocamllsp: 'lsp-wasm/out', ocamlyacc: 'tools/out', make: 'tools/out', sed: 'tools/out', gawk: 'tools/out', coreutils: 'tools/out', grep: 'tools/out', diff: 'tools/out', cmp: 'tools/out', find: 'tools/out', xargs: 'tools/out', dash: 'tools/out', clang: 'clang-wasm/out', lld: 'clang-wasm/out', 'llvm-ar': 'clang-wasm/out', chost: 'runtime/out' };

export async function load(name) {
  const factory = (await import(path.join(root, dirs[name], name + '.js'))).default;
  const module = await WebAssembly.compile(fs.readFileSync(path.join(root, dirs[name], name + '.wasm')));
  return { factory, module };
}

export async function makeKernel({ bundles = ['base', 'cc'].map((b) => path.join(root, `out/bundle/${b}.tar.gz`)).filter((f) => fs.existsSync(f)) } = {}) {
  return boot({ load, bundles: bundles.map((f) => new Uint8Array(fs.readFileSync(f))) });
}

export function writeTree(FS, dir, files) {
  for (const [p, s] of Object.entries(files)) {
    const f = dir + '/' + p;
    FS.mkdirTree(f.slice(0, f.lastIndexOf('/')));
    FS.writeFile(f, s);
  }
}

export async function run(k, argv, { cwd = '/work', env = {}, input } = {}) {
  const out = [], err = [];
  const dec = new TextDecoder();
  const proc = await k.run(argv, {
    cwd,
    env: { ...defaultEnv, ...env },
    stdin: input !== undefined ? new SourceEnd(k, input) : undefined,
    stdout: new SinkEnd((b) => out.push(dec.decode(b))),
    stderr: new SinkEnd((b) => err.push(dec.decode(b))),
  });
  const code = await proc.done;
  return { code, out: out.join(''), err: err.join('') };
}
