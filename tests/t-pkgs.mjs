import fs from 'fs';
import { makeKernel, run } from './node-env.mjs';

const k = await makeKernel();
const FS = k.rootFS;
FS.mkdirTree('/opam/.ow');
FS.writeFile('/opam/.ow/index.tar.gz', fs.readFileSync(process.env.OW_INDEX || new URL('../_build/index.tar.gz', import.meta.url).pathname));
const env = { OW_OPAM_INDEX: 'file:///opam/.ow/index.tar.gz' };
await run(k, ['opam', 'update'], { env });
const results = [];
for (const pkg of (process.env.PKGS || 'fmt cmdliner re menhir ppx_deriving sexplib0 angstrom').split(' ')) {
  const t = Date.now();
  const r = await run(k, ['opam', 'install', pkg], { env });
  const line = `${pkg}: exit ${r.code} in ${((Date.now() - t) / 1000).toFixed(1)} s`;
  results.push(line);
  console.log(line);
  if (r.code) console.log((r.out + r.err).slice(-2500));
}
console.log(results.join('\n'));
console.log((await run(k, ['opam', 'list'])).out);
