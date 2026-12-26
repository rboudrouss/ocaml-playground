// Node harness: the kernel booted as in the browser, with out/bundle/base.tar.gz
import fs from 'fs';
import path from 'path';
import { SinkEnd, SourceEnd } from '../kernel/kernel.mjs';
import { boot, defaultEnv } from '../kernel/boot.mjs';

const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..');
const out = process.env.OW_OUT || path.join(root, 'out');

export async function load(name) {
  const create = (await import(path.join(out, 'wasm', name + '.js'))).default;
  // ocaml-emcc's node_stack.js leaves one per instance, which keeps the instance alive
  const factory = (opts) => create(opts).finally(() => process.removeAllListeners('uncaughtException'));
  const module = await WebAssembly.compile(fs.readFileSync(path.join(out, 'wasm', name + '.wasm')));
  return { factory, module };
}

export async function makeKernel({ bundles = ['base', 'cc'].map((b) => path.join(out, `bundle/${b}.tar.gz`)).filter((f) => fs.existsSync(f)) } = {}) {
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
