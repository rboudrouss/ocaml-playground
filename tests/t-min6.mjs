import { makeKernel, copyIn, prefix } from './node-env.mjs';
import { SinkEnd } from '../kernel/kernel.mjs';
const k = await makeKernel();
copyIn(k.rootFS, `${prefix}/bin/ocamlc.byte`, `/opam/bin/ocamlc`);
k.rootFS.mkdirTree('/work');
const dec = new TextDecoder();
const p = await k.run(['ocamlc', '-badflag'], { cwd: '/work', env: { PATH: '/opam/bin' },
  stdout: new SinkEnd(b => console.log('STDOUT', dec.decode(b))), stderr: new SinkEnd(b => console.log('STDERR', dec.decode(b))) });
console.log('argv', p.argv, 'module?', !!p.module, 'FS?', !!p.FS);
console.log('streams', p.FS && p.FS.streams.filter(Boolean).map(s => [s.fd, s.path, !!s.owEnd]));
console.log('code', await p.done);
console.log('ls /ocaml', p.FS.readdir('/ocaml'));
