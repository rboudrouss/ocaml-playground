import fs from 'fs';
import { makeKernel, run } from './node-env.mjs';

const k = await makeKernel();
const FS = k.rootFS;
const index = process.env.OW_INDEX || new URL('../_build/index.tar.gz', import.meta.url).pathname;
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
