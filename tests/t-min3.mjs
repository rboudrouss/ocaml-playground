import { createRequire } from 'module';
import fs from 'fs';
const require = createRequire(import.meta.url);
const createOcamlrun = require('../runtime/out/ocamlrun.js');
const wasmModule = await WebAssembly.compile(fs.readFileSync('../runtime/out/ocamlrun.wasm'));
console.log('compiled');
const p = createOcamlrun({
  noInitialRun: true,
  print: s => console.log('OUT', s), printErr: s => console.log('ERR', s),
  onAbort: (w) => console.log('abort', w),
  instantiateWasm(imports, receive) {
    console.log('inst');
    WebAssembly.instantiate(wasmModule, imports).then((i) => { console.log('instd'); try { receive(i, wasmModule); } catch (e) { console.log('recv err', e); } }, (e) => console.log('insterr', e));
    return {};
  },
});
p.then(M => console.log('module ok', typeof M.FS), e => console.log('factory rejected', e));
