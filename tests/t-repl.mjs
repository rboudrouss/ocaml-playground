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

const text = async (source) => {
  const at = out.length;
  await request('run', source);
  return out.slice(at).split('\x01').map((s, i) => (i % 2 ? JSON.parse(s).text || '' : s)).join('');
};
const state = `type _ Effect.t += Get : int Effect.t
let rec sum n = if n = 0 then 0 else Effect.perform Get + sum (n - 1)
let _ = Effect.Deep.match_with (fun () -> List.fold_left (fun a n -> a + sum n) 0 [1; 2; 3]) ()
  { retc = string_of_int; exnc = raise;
    effc = fun (type a) (e : a Effect.t) -> match e with
      | Get -> Some (fun (k : (a, _) Effect.Deep.continuation) -> Effect.Deep.continue k 2) | _ -> None }
`;
let shown = await text(state);
check('effects through the standard library', shown.includes('- : string = "12"'), shown);
shown = await text('let rec fact n = if n = 0 then 1 else n * fact (n - 1);;\n#trace fact;;\nfact 2;;\n#untrace fact;;\n');
check('#trace', shown.includes('fact <-- 2') && shown.includes('fact --> 2'), shown);
shown = await text('Printexc.record_backtrace true;;\nlet f x = if x <> "" then raise (Failure x) else x\nlet g x = f x ^ "."\nlet _ = g "raised"\n');
check('backtraces', shown.includes('Exception: Failure "raised".\nRaised at f in file "//toplevel//", line 2') && shown.includes('Called from g in file "//toplevel//", line 3'), shown);
shown = await text('Format.printf "@[a@,b@]";;\nlet after = ();;\n');
check('Format output shown with its phrase', /ab.*val after/s.test(shown), shown);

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
