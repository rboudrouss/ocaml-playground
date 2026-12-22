import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { makeKernel, addDune, run, prefix } from './node-env.mjs';
import { installHost } from '../bundle/host.mjs';
import { EmscriptenProgram } from '../kernel/kernel.mjs';

const require = createRequire(import.meta.url);
const here = path.dirname(new URL(import.meta.url).pathname);
const k = await makeKernel();
await addDune(k, path.join(here, '../dune-wasm/out'));
const createOpam = require(path.join(here, '../opam-wasm/out/opam.js'));
k.register('/opam/bin/opam', new EmscriptenProgram(createOpam, await WebAssembly.compile(fs.readFileSync(path.join(here, '../opam-wasm/out/opam.wasm')))));
const FS = k.rootFS;
installHost(FS, prefix, ['ocaml', 'dune']);

const index = process.env.OW_INDEX || '/tank/work/data/ocaml-web/index.tar.gz';
FS.mkdirTree('/opam/.ow');
FS.writeFile('/opam/.ow/index.tar.gz', fs.readFileSync(index));
const step = async (argv) => {
  const t = Date.now();
  const r = await run(k, argv, { env: { OW_OPAM_INDEX: 'file:///opam/.ow/index.tar.gz' } });
  console.log('$', argv.join(' '), `(${Date.now() - t} ms, exit ${r.code})`);
  console.log(r.out.slice(-3000));
  if (r.err) console.log('stderr:', r.err.slice(-3000));
  return r;
};
await step(['opam', 'list']);
await step(['opam', 'update']);
await step(['opam', 'show', 'yojson']);
const pkgs = (process.env.PKGS || 'yojson').split(' ');
await step(['opam', 'install', ...pkgs]);
await step(['opam', 'list']);
FS.mkdirTree('/work/use');
FS.writeFile('/work/use/dune-project', '(lang dune 3.0)\n');
FS.writeFile('/work/use/dune', '(executable (name main) (libraries yojson))\n');
FS.writeFile('/work/use/main.ml', 'let () = print_endline (Yojson.Safe.to_string (`Assoc ["ok", `Bool true; "n", `Int 42]))\n');
console.log(await run(k, ['dune', 'build', './main.exe'], { cwd: '/work/use' }));
console.log(await run(k, ['./_build/default/main.exe'], { cwd: '/work/use' }));
