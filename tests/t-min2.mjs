import { createRequire } from 'module';
import fs from 'fs';
import { makeKernel, copyIn, prefix } from './node-env.mjs';
const require = createRequire(import.meta.url);
const k = await makeKernel();
copyIn(k.rootFS, `${prefix}/bin/ocamlc.byte`, `/opam/bin/ocamlc`);
const prog = k.ocamlrun;
const fakeProc = {
  pid: 5, ppid: 1, preRun(M, FS, ENV) { console.log('preRun'); this.FS = FS; }, runtimeInitialized() { console.log('rtinit'); },
};
const opts = {
  owProc: fakeProc, noInitialRun: true,
  instantiateWasm(imports, receive) { console.log('inst'); WebAssembly.instantiate(prog.wasmModule, imports).then((i) => { console.log('instd'); receive(i, prog.wasmModule); }, e => console.log('insterr', e)); return {}; },
  quit: (s, t) => { console.log('quit', s); throw t; }, print: s => console.log('OUT', s), printErr: s => console.log('ERR', s),
};
try {
  const M = await prog.factory(opts);
  console.log('factory ok');
  const r = await M.callMain(['/opam/bin/ocamlc', '-version']);
  console.log('ret', r);
} catch (e) { console.log('caught', e); }
