import { makeKernel, writeTree, run } from './node-env.mjs';
import { SinkEnd, SourceEnd } from '../kernel/kernel.mjs';
import { defaultEnv } from '../kernel/boot.mjs';

const k = await makeKernel({ programs: ['dune', 'opam', 'ocamllsp'] });
writeTree(k.rootFS, '/work/p', {
  'dune-project': '(lang dune 3.0)\n',
  'bin/dune': '(executable (name main) (libraries mylib))\n',
  'bin/main.ml': 'let () = print_endline (Mylib.Greet.hello "x")\nlet bad : int = "no"\n',
  'lib/dune': '(library (name mylib))\n',
  'lib/greet.ml': 'let hello s = "hello " ^ s\n',
});
console.log((await run(k, ['dune', 'build'], { cwd: '/work/p' })).err.slice(0, 300));
const enc = new TextEncoder();
const input = new SourceEnd(k);
let buf = '';
const msgs = [];
let wake = null;
const out = new SinkEnd((b) => {
  buf += new TextDecoder().decode(b);
  for (;;) {
    const m = /^Content-Length: (\d+)\r\n(?:[^\r\n]+\r\n)*\r\n/.exec(buf);
    if (!m || buf.length < m[0].length + +m[1]) break;
    msgs.push(JSON.parse(buf.slice(m[0].length, m[0].length + +m[1])));
    buf = buf.slice(m[0].length + +m[1]);
    if (wake) wake();
  }
});
let err = '';
const proc = await k.run(['ocamllsp'], { cwd: '/work/p', env: defaultEnv, stdin: input, stdout: out, stderr: new SinkEnd((b) => { err += new TextDecoder().decode(b); }) });
const send = (o) => { const s = JSON.stringify({ jsonrpc: '2.0', ...o }); input.push(`Content-Length: ${enc.encode(s).length}\r\n\r\n${s}`); };
const waitFor = async (pred, ms = 120000) => {
  const t = Date.now();
  for (;;) {
    const m = msgs.find(pred);
    if (m) return m;
    if (Date.now() - t > ms) throw new Error('timeout; got ' + JSON.stringify(msgs.map((x) => x.method ?? x.id)) + ' stderr ' + err.slice(-2000));
    await new Promise((r) => { wake = r; setTimeout(r, 200); });
  }
};
const uri = 'file:///work/p/bin/main.ml';
let t = Date.now();
send({ id: 1, method: 'initialize', params: { processId: null, rootUri: 'file:///work/p', capabilities: {} } });
await waitFor((m) => m.id === 1);
console.log('initialize', Date.now() - t, 'ms');
send({ method: 'initialized', params: {} });
t = Date.now();
send({ method: 'textDocument/didOpen', params: { textDocument: { uri, languageId: 'ocaml', version: 1, text: k.rootFS.readFile('/work/p/bin/main.ml', { encoding: 'utf8' }) } } });
const d = await waitFor((m) => m.method === 'textDocument/publishDiagnostics' && m.params.uri === uri);
console.log('diagnostics', Date.now() - t, 'ms', JSON.stringify(d.params.diagnostics.map((x) => [x.range.start, x.message])));
t = Date.now();
send({ id: 2, method: 'textDocument/hover', params: { textDocument: { uri }, position: { line: 0, character: 30 } } });
const h = await waitFor((m) => m.id === 2);
console.log('hover', Date.now() - t, 'ms', JSON.stringify(h.result));
t = Date.now();
send({ id: 3, method: 'textDocument/completion', params: { textDocument: { uri }, position: { line: 0, character: 35 } } });
const c = await waitFor((m) => m.id === 3);
console.log('completion', Date.now() - t, 'ms', JSON.stringify((c.result?.items ?? c.result ?? []).slice(0, 5).map((i) => i.label)));
t = Date.now();
send({ id: 4, method: 'textDocument/definition', params: { textDocument: { uri }, position: { line: 0, character: 36 } } });
const df = await waitFor((m) => m.id === 4);
console.log('definition', Date.now() - t, 'ms', JSON.stringify(df.result));
send({ id: 5, method: 'shutdown' });
await waitFor((m) => m.id === 5);
send({ method: 'exit' });
input.close();
console.log('exit', await proc.done);
