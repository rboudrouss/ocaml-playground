// node bundle/make.mjs OUT.tar.gz [PACKAGE...]: the host switch's packages as an image of /opam
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { execFileSync } from 'child_process';
import { closure, packageFiles, opamFile, stripDebug } from './host.mjs';
import { tar } from '../kernel/tar.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const prefix = process.env.OPAM_SWITCH_PREFIX;
const target = process.env.OW_TARGET || 'wasm64';
const outDir = process.env.OW_OUT || path.join(here, '../out');
const [out = path.join(outDir, 'bundle/base.tar.gz'), ...rest] = process.argv.slice(2);
const roots = rest.length ? rest : ['ocaml', 'dune', 'ocaml-options-vanilla', 'base-bigarray', 'base-domains', 'base-effects', 'base-nnp'];
const skipped = /^lib\/ocaml\/compiler-libs\/.*\.cmt$|^bin\/(ocamldoc|ocamldebug|ocamlcmt|ocamlprof|ocamlcp|ocamlmktop)(\.byte)?$|^lib\/ocaml\/expunge$|^lib\/ocaml\/ocamldoc\//;
const sysroot = execFileSync('ocaml-emcc', ['--target', target, 'env', '--sysroot']).toString().trim();
// the runtime ID in the names of the compiler's stub libraries, which differs with 31-bit ints
const hostId = execFileSync('ocamlc', ['-config-var', 'bytecode_runtime_id']).toString().trim();
const targetId = /BYTECODE_RUNTIME_ID "(\w+)"/.exec(fs.readFileSync(path.join(sysroot, 'build/ocaml/runtime/build_config.h'), 'utf8'))[1];
// ocamlc reads the symbols of these ELF files; programs load wasm ones from ow-stublibs
function hostStublibs(name) {
  const changes = fs.readFileSync(path.join(prefix, '.opam-switch/install', name + '.changes'), 'utf8');
  return [...changes.matchAll(/"(lib\/(?:ocaml\/)?stublibs\/[^"]+\.so)"/g)]
    .map((m) => ({ rel: m[1].replace(`-${hostId}.so`, `-${targetId}.so`), data: fs.readFileSync(path.join(prefix, m[1])), exec: true }));
}
// C stubs built in the page see the configuration of the target's runtime
const wasmCaml = path.join(sysroot, 'lib/ocaml/caml');
const header = (rel) => rel.startsWith('lib/ocaml/caml/') && fs.existsSync(path.join(wasmCaml, rel.slice(15)));
const relocate = (b) => (b.includes(prefix) ? Buffer.from(b.toString('latin1').replaceAll(prefix, '/opam'), 'latin1') : b);
const isBytecode = (b) => b.length > 16 && b.toString('latin1', b.length - 12).startsWith('Caml1999X');

const empty = fs.readFileSync(path.join(outDir, 'empty.so'));
const compiler = { 'bin/ocamlc': 'ocamlc.byte', 'lib/ocaml/Makefile.config': 'Makefile.config' };
const entries = [];
const pkgs = closure(prefix, roots);
for (const [name, version] of pkgs) {
  const files = packageFiles(prefix, name);
  const rels = new Set(files.map((f) => f.rel));
  const kept = [];
  for (let f of [...files, ...hostStublibs(name)]) {
    if (skipped.test(f.rel)) continue;
    if (compiler[f.rel]) f = { ...f, data: fs.readFileSync(path.join(outDir, 'ocaml', compiler[f.rel])) };
    if (f.rel.endsWith('.byte') && rels.has(f.rel.slice(0, -5))) continue;
    const data = header(f.rel) ? fs.readFileSync(path.join(wasmCaml, f.rel.slice(15)))
      : f.exec && isBytecode(f.data) ? stripDebug(f.data) : relocate(f.data);
    entries.push({ path: 'opam/' + f.rel, type: 'file', data, mode: f.exec ? 0o755 : 0o644 });
    kept.push('/opam/' + f.rel);
  }
  const d = `opam/.ow/installed/${name}/`;
  entries.push({ path: d + 'version', type: 'file', data: version + '\n' });
  entries.push({ path: d + 'opam', type: 'file', data: opamFile(prefix, name, version) });
  entries.push({ path: d + 'files', type: 'file', data: kept.join('\n') + '\n' });
  entries.push({ path: d + 'preinstalled', type: 'file', data: '' });
}
entries.push({ path: 'opam/lib/stublibs', type: 'dir' });
entries.push({ path: 'usr/lib/ow/repl', type: 'file', data: stripDebug(fs.readFileSync(path.join(outDir, 'ocaml/repl.byte'))), mode: 0o755 });
const patches = path.join(here, '../deps/packages');
for (const d of fs.readdirSync(patches))
  for (const f of fs.readdirSync(path.join(patches, d)))
    entries.push({ path: `usr/lib/ow/patches/${d}/${f}`, type: 'file', data: fs.readFileSync(path.join(patches, d, f)) });
for (const n of ['unixbyt', 'camlstrbyt', 'threads', 'camlruntime_eventsbyt'])
  entries.push({ path: `opam/lib/ow-stublibs/dll${n}.so`, type: 'file', data: empty });

const bytes = zlib.gzipSync(tar(entries), { level: 9 });
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, bytes);
const raw = entries.reduce((a, e) => a + (e.data ? e.data.length : 0), 0);
console.log(`${out}: ${[...pkgs.keys()].join(' ')}; ${entries.length} files, ${(raw / 1e6).toFixed(1)} MB, ${(bytes.length / 1e6).toFixed(1)} MB compressed`);
