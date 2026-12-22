import fs from 'fs';
import { makeKernel, run, writeTree } from './node-env.mjs';

const k = await makeKernel();
const FS = k.rootFS;
FS.mkdirTree('/opam/.ow');
FS.writeFile('/opam/.ow/index.tar.gz', fs.readFileSync(process.env.OW_INDEX || new URL('../_build/index.tar.gz', import.meta.url).pathname));
const env = { OW_OPAM_INDEX: 'file:///opam/.ow/index.tar.gz' };
await run(k, ['opam', 'update'], { env });
const uses = {
  zarith: 'print_endline (Z.to_string (Z.fac 30))',
  sqlite3: 'ignore (Sqlite3.exec (Sqlite3.db_open ":memory:") ~cb:(fun r _ -> print_endline (Option.get r.(0))) "select 20 + 22")',
  camlzip: 'let oc = Gzip.open_out "t.gz" in Gzip.output_string oc "gzip ok"; Gzip.close_out oc; let ic = Gzip.open_in "t.gz" in let b = Bytes.create 7 in Gzip.really_input ic b 0 7; print_endline (Bytes.to_string b)',
};
const results = [];
for (const pkg of (process.env.PKGS || 'fmt cmdliner re menhir ppx_deriving sexplib0 angstrom').split(' ')) {
  const t = Date.now();
  const r = await run(k, ['opam', 'install', pkg], { env });
  const line = `${pkg}: exit ${r.code} in ${((Date.now() - t) / 1000).toFixed(1)} s`;
  results.push(line);
  console.log(line);
  if (r.code) console.log((r.out + r.err).slice(-2500));
  else if (uses[pkg]) {
    writeTree(FS, `/work/use_${pkg}`, { 'prog.ml': `let () = ${uses[pkg]}\n` });
    const u = await run(k, ['sh', '-c', `cd /work/use_${pkg} && ocamlfind ocamlc -package ${pkg} -linkpkg prog.ml -o prog.bc && ./prog.bc`]);
    const used = `${pkg} used: exit ${u.code} ${u.out.trim()}`;
    results.push(used);
    console.log(used);
    if (u.code) console.log(u.err.slice(-1500));
  }
}
console.log(results.join('\n'));
console.log((await run(k, ['opam', 'list'])).out);
