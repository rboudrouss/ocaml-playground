import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
const createOcamlrun = require('./out/ocamlrun.js');
const wasmBytes = fs.readFileSync(new URL('./out/ocamlrun.wasm', import.meta.url));
const wasmMod = new WebAssembly.Module(wasmBytes);
const prefix = process.env.OPAM_SWITCH_PREFIX;
const cwd = process.cwd();
function run(args) {
  const out = [];
  let M;
  const opts = {
    instantiateWasm(imports, receive) {
      const inst = new WebAssembly.Instance(wasmMod, imports);
      receive(inst, wasmMod);
      return inst.exports;
    },
    owSetup(FS, Mod) {
      for (const d of [prefix, cwd]) { FS.mkdirTree(d); FS.mount(Mod.NODEFS ?? NODEFS, { root: d }, d); }
    },
    owCwd: cwd,
    quit: (status, toThrow) => { throw toThrow; },
    printErr: (s) => out.push('[err] ' + s + '\n'),
    owEnv: { PATH: prefix + '/bin', HOME: '/home' },
    owStdio: { read: () => 0, write: (fd, b) => out.push(Buffer.from(b).toString()) },
  };
  const p = createOcamlrun(opts);
  M = opts;
  let code = 0;
  try { M.callMain(args); } catch (e) { if (e && e.name === 'ExitStatus') code = e.status; else throw e; }
  return { code, out: out.join('') };
}
let t = Date.now();
console.log(run([prefix + '/bin/ocamlc.byte', 'hello.ml', '-o', 'hello.bc']), Date.now() - t, 'ms');
t = Date.now();
console.log(run(['hello.bc']), Date.now() - t, 'ms');
