import { makeKernel, run, writeTree } from './node-env.mjs';

const k = await makeKernel();
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok' : 'FAIL'} ${name}`);
  if (!ok) { failed = 1; if (detail) console.log(detail); }
};

writeTree(k.rootFS, '/work/flow', {
  'lines.ml': 'let () = for _ = 1 to 300_000 do print_endline "hello world" done\n',
});
const c = await run(k, ['sh', '-c', 'for p in lines; do ocamlc $p.ml -o $p.byte || exit 1; done'], { cwd: '/work/flow' });
check('ocamlc', c.code === 0, c.err);

const t0 = Date.now();
const p = await run(k, ['sh', '-c', './lines.byte | wc -l'], { cwd: '/work/flow' });
const ms = Date.now() - t0;
check('a pipe of many small writes', p.out.trim() === '300000' && ms < 10000, `${JSON.stringify(p)} in ${ms} ms`);

process.exit(failed);
