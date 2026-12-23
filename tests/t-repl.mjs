import { makeKernel, run, writeTree } from './node-env.mjs';
import { SinkEnd, SourceEnd } from '../kernel/kernel.mjs';
import { defaultEnv } from '../kernel/boot.mjs';

const k = await makeKernel();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'ok' : 'FAIL'} ${name}`);
  if (!ok) { failed = 1; if (detail) console.log(detail); }
};

writeTree(k.rootFS, '/work/scratch', {
  'dune-project': '(lang dune 3.0)\n',
  'dune': '(library (name scratch_libs) (modules) (libraries str))\n(executable (name main) (modules main) (libraries scratch_libs))\n',
  'main.ml': '',
});
let t0 = Date.now();
const top = await run(k, ['dune', 'top'], { cwd: '/work/scratch' });
check('dune top', top.code === 0 && top.out.includes('str.cma'), JSON.stringify(top));
console.log(`  ${Date.now() - t0} ms`);

const dec = new TextDecoder();
let out = '';
const input = new SourceEnd(k);
t0 = Date.now();
const repl = await k.run(['/usr/lib/ow/repl'], {
  cwd: '/work/scratch', env: defaultEnv, stdin: input,
  stdout: new SinkEnd((b) => { out += dec.decode(b, { stream: true }); }), stderr: new SinkEnd((b) => { out += dec.decode(b); }),
});
const messages = () => out.split('\x01').filter((_, i) => i % 2 === 1).map((s) => JSON.parse(s));
const request = async (kind, source) => {
  const n = messages().filter((m) => m.t === 'done').length;
  input.push(`${kind} ${new TextEncoder().encode(source).length}\n${source}`);
  for (let i = 0; i < 400 && messages().filter((m) => m.t === 'done').length === n; i++) await sleep(50);
  return messages().slice(-50);
};
await request('quiet', top.out);
console.log(`  ready and set up in ${Date.now() - t0} ms`);
const file = 'let words = Str.split (Str.regexp " ") "a b c"\nlet () = print_endline (String.concat "," words)\nlet n = List.length words\nlet bad = n + "x"\nlet never = 1\n';
t0 = Date.now();
let ms = await request('run', file);
console.log(`  file run in ${Date.now() - t0} ms`);
const results = ms.filter((m) => m.t === 'result');
check('values of the phrases', results[0]?.text.includes('val words : string list = ["a"; "b"; "c"]') && results[2]?.text.includes('val n : int = 3'), out);
check('output of a phrase', out.includes('a,b,c\n'), out);
check('error with its location', results[3]?.ok === false && results[3].error_line === 4 && results[3].error_col === 14, JSON.stringify(results[3]));
check('stops at the error', !results.some((r) => r.text.includes('never')), out);
ms = await request('run', 'n * 10;;');
check('the session goes on', ms.some((m) => m.t === 'result' && m.text.includes('- : int = 30')), out);

const loop = 'let rec loop () = loop ();;\nloop ();;\n';
input.push(`run ${loop.length}\n${loop}`);
await sleep(1000);
repl.signal(2);
await sleep(1000);
check('Ctrl-C interrupts', messages().some((m) => m.interrupted), out.slice(-300));
ms = await request('run', 'n + 1;;');
check('and the session goes on', ms.some((m) => m.t === 'result' && m.text.includes('- : int = 4')), out.slice(-300));
input.close();
check('ends with its input', (await Promise.race([repl.done, sleep(5000).then(() => 'timeout')])) === 0);
process.exit(failed);
