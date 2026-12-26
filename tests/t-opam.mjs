import fs from 'fs';
import { makeKernel, run } from './node-env.mjs';

const k = await makeKernel();
const FS = k.rootFS;
const index = process.env.OW_INDEX || new URL('../_build/index.tar.gz', import.meta.url).pathname;
FS.mkdirTree('/opam/.ow');
FS.writeFile('/opam/.ow/index.tar.gz', fs.readFileSync(index));
let failed = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'ok' : 'FAIL'} ${name}`);
  if (!ok) failed = 1;
};
const step = async (argv) => {
  const t = Date.now();
  const r = await run(k, argv, { env: { OW_OPAM_INDEX: 'file:///opam/.ow/index.tar.gz' } });
  console.log('$', argv.join(' '), `(${Date.now() - t} ms, exit ${r.code})`);
  console.log(r.out.slice(-3000));
  if (r.err) console.log('stderr:', r.err.slice(-3000));
  check(argv.join(' '), r.code === 0);
  return r;
};
await step(['opam', 'list']);
await step(['opam', 'update']);

const { unlink } = FS;
let removed = 0;
FS.unlink = (path) => { if (path.startsWith('/opam/repo/')) removed++; return unlink(path); };
await step(['opam', 'update']);
FS.unlink = unlink;
check('the index in use is replaced, not emptied', removed === 0);

await step(['opam', 'show', 'yojson']);
const pkgs = (process.env.PKGS || 'yojson').split(' ');
await step(['opam', 'install', ...pkgs]);
await step(['opam', 'list']);
FS.mkdirTree('/work/use');
FS.writeFile('/work/use/dune-project', '(lang dune 3.0)\n');
FS.writeFile('/work/use/dune', '(executable (name main) (libraries yojson))\n');
FS.writeFile('/work/use/main.ml', 'let () = print_endline (Yojson.Safe.to_string (`Assoc ["ok", `Bool true; "n", `Int 42]))\n');
const build = await run(k, ['dune', 'build', './main.exe'], { cwd: '/work/use' });
console.log(build);
const use = await run(k, ['./_build/default/main.exe'], { cwd: '/work/use' });
console.log(use);
check('a program uses yojson', build.code === 0 && use.out === '{"ok":true,"n":42}\n');
process.exit(failed);
