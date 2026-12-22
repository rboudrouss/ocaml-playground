import { makeKernel, copyIn, run, prefix } from './node-env.mjs';
const k = await makeKernel();
console.log('kernel ok');
copyIn(k.rootFS, `${prefix}/bin/ocamlc.byte`, `/opam/bin/ocamlc`);
k.rootFS.mkdirTree('/work');
try { console.log(await run(k, ['ocamlc', '-version'])); } catch (e) { console.log('ERR', e, e && e.stack); }
