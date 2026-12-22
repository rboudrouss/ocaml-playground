import { makeKernel, copyIn, prefix } from './node-env.mjs';
const k = await makeKernel();
copyIn(k.rootFS, `${prefix}/bin/ocamlc.byte`, `/opam/bin/ocamlc`);
console.log(k.rootFS.readdir('/opam/bin'), k.isFile('/opam/bin/ocamlc'));
try { console.log(k.rootFS.stat('/opam/bin/ocamlc')); } catch (e) { console.log('stat err', e); }
console.log(k.resolve('ocamlc', true, { PATH: '/opam/bin' }, '/work', ['ocamlc']));
