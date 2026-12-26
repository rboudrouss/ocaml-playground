import { makeKernel, run, writeTree } from './node-env.mjs';
import { SinkEnd, SourceEnd } from '../kernel/kernel.mjs';
import { defaultEnv } from '../kernel/boot.mjs';

const k = await makeKernel();
const dec = new TextDecoder();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok' : 'FAIL'} ${name}`);
  if (!ok) { failed = 1; if (detail) console.log(detail); }
};
const until = async (f, ms = 20000) => {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(50)) if (f()) return true;
  return false;
};

let out = '';
const input = new SourceEnd(k);
const sink = new SinkEnd((b) => { out += dec.decode(b); });
const top = await k.run(['ocaml'], { cwd: '/work', env: defaultEnv, stdin: input, stdout: sink, stderr: sink });
input.push('let rec loop () = loop ();;\nloop ();;\n');
await sleep(1500);
const other = await run(k, ['sh', '-c', 'echo meanwhile']);
check('another process runs during a loop', other.out === 'meanwhile\n', JSON.stringify(other));
top.signal(2);
check('Ctrl-C interrupts the loop', await until(() => out.includes('Interrupted.')), out);
out = '';
input.push('1 + 1;;\n');
check('the toplevel goes on', await until(() => out.includes('- : int = 2')), out);
out = '';
top.signal(2);
check('Ctrl-C at the prompt', await until(() => out.includes('Interrupted.')), out);
input.eof();
const code = await Promise.race([top.done, sleep(10000).then(() => 'timeout')]);
check('Ctrl-D ends the toplevel', code === 0, String(code));

writeTree(k.rootFS, '/work/sig', { 'loop.ml': 'let () = print_endline "start"; while true do () done\n' });
const c = await run(k, ['ocamlc', 'loop.ml', '-o', 'loop.byte'], { cwd: '/work/sig' });
check('ocamlc', c.code === 0, c.err);
let lout = '';
const loop = await k.run(['./loop.byte'], {
  cwd: '/work/sig', env: defaultEnv, stdout: new SinkEnd((b) => { lout += dec.decode(b); }), stderr: new SinkEnd(() => {}),
});
await until(() => lout.includes('start'));
await sleep(300);
loop.signal(2);
const lcode = await Promise.race([loop.done, sleep(10000).then(() => 'timeout')]);
check('SIGINT ends a program without handler', lcode === -2, String(lcode));

writeTree(k.rootFS, '/work/sig', { 'long.ml': Array.from({ length: 60000 }, (_, i) => `let f${i} l = List.map (fun x -> x + ${i}) l\n`).join('') });
const compiler = await k.run(['ocamlc', '-c', 'long.ml'], { cwd: '/work/sig', env: defaultEnv });
await sleep(300);
const during = await run(k, ['sh', '-c', 'echo meanwhile']);
check('another process runs during a compilation', during.out === 'meanwhile\n' && compiler.status === null, JSON.stringify(during));
compiler.signal(2);
const ccode = await Promise.race([compiler.done, sleep(10000).then(() => 'timeout')]);
check('SIGINT ends a compilation', ccode === -2, String(ccode));

const parent = await k.run(['sh', '-c', './loop.byte > /dev/null; echo resumed > /work/sig/after'], { cwd: '/work/sig', env: defaultEnv });
await until(() => [...parent.children].some((c) => c.status === null));
await sleep(300);
const chain = [];
for (let p = parent; p; p = [...p.children].find((c) => c.status === null)) chain.unshift(p);
for (const p of chain) p.terminate(-9);
await sleep(1500);
check('a killed process does not resume once its child dies', !k.rootFS.analyzePath('/work/sig/after').exists);
process.exit(failed);
