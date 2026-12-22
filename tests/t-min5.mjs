import { makeKernel, copyIn, run, prefix } from './node-env.mjs';
const k = await makeKernel();
copyIn(k.rootFS, `${prefix}/bin/ocamlc.byte`, `/opam/bin/ocamlc`);
k.rootFS.mkdirTree('/work');
const P = Object.getPrototypeOf(k);
const origSpawn = k.spawn.bind(k);
console.log(await run(k, ['ocamlc', '-badflag']));
console.log(await run(k, ['/nonexist']).catch(e => e.message));
