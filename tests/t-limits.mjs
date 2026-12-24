import { makeKernel, run, writeTree } from './node-env.mjs';
import { SinkEnd } from '../kernel/kernel.mjs';
import { defaultEnv } from '../kernel/boot.mjs';

const k = await makeKernel();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok' : 'FAIL'} ${name}`);
  if (!ok) { failed = 1; if (detail) console.log(detail); }
};

writeTree(k.rootFS, '/work/flow', {
  'lines.ml': 'let () = for _ = 1 to 300_000 do print_endline "hello world" done\n',
  'spam.ml': 'let () = while true do print_endline "spam" done\n',
  'big.ml': 'let big = List.init 200 (fun _ -> Array.make 1_000_000 0.)\nlet () = print_float (List.hd big).(0)\n',
});
const c = await run(k, ['sh', '-c', 'for p in lines spam big; do ocamlc $p.ml -o $p.byte || exit 1; done'], { cwd: '/work/flow' });
check('ocamlc', c.code === 0, c.err);

const t0 = Date.now();
const p = await run(k, ['sh', '-c', './lines.byte | wc -l'], { cwd: '/work/flow' });
const ms = Date.now() - t0;
check('a pipe of many small writes', p.out.trim() === '300000' && ms < 10000, `${JSON.stringify(p)} in ${ms} ms`);

let congested = true;
let bytes = 0;
const sink = new SinkEnd((b) => { bytes += b.length; }, () => congested);
const spam = await k.run(['./spam.byte'], { cwd: '/work/flow', env: defaultEnv, stdout: sink, stderr: new SinkEnd(() => {}) });
await sleep(1000);
const held = bytes;
await sleep(1000);
check('a congested output holds the program', bytes === held && held < 8 << 20, `${held} then ${bytes}`);
congested = false;
k.changed();
await sleep(500);
check('it goes on once the output catches up', bytes > held, `${held} then ${bytes}`);
congested = true;
await sleep(500);
spam.signal(2);
const code = await Promise.race([spam.done, sleep(10000).then(() => 'timeout')]);
check('a signal ends a held program', code === -2, String(code));

k.memoryLimit = k.heapTotal() + (256 << 20);
const big = await run(k, ['./big.byte'], { cwd: '/work/flow' });
check('the programs together get no more memory than the limit', big.code === 2 && big.err.includes('Out_of_memory') && big.err.includes('out of memory'), JSON.stringify(big));
k.memoryLimit = Infinity;
process.exit(failed);
