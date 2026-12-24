// node bundle/cc.mjs OUT.tar.gz [SYSROOT LIB...]: the C headers of the page's clang (emscripten's sysroot and clang's own),
// and the C libraries LIB built by ocaml-emcc's recipes in SYSROOT
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { execFileSync } from 'child_process';
import { tar } from '../kernel/tar.mjs';
import { SYSROOT, RESOURCE_DIR, TARGET_FILE } from '../kernel/cc.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const outDir = process.env.OW_OUT || path.join(here, '../out');
const [out = path.join(outDir, 'bundle/cc.tar.gz'), clibs, ...names] = process.argv.slice(2);
const emcc = path.dirname(execFileSync('which', ['emcc']).toString().trim());
const skipped = /^(c\+\+|SDL2?|GL|GLES2?|GLES3|EGL|KHR|AL|X11|sanitizer|webgpu|compat\/arm_neon\.h)(\/|$)/;

const entries = [];
function add(src, dst, rel = '') {
  for (const n of fs.readdirSync(path.join(src, rel)).sort()) {
    const r = rel ? rel + '/' + n : n;
    if (skipped.test(r)) continue;
    const f = path.join(src, r);
    if (fs.statSync(f).isDirectory()) add(src, dst, r);
    else entries.push({ path: dst + '/' + r, type: 'file', data: fs.readFileSync(f) });
  }
}
add(path.join(emcc, 'cache/sysroot/include'), SYSROOT.slice(1) + '/include');
add(path.join(outDir, 'clang-resource'), RESOURCE_DIR.slice(1) + '/include');
entries.push({ path: TARGET_FILE.slice(1), type: 'file', data: (process.env.OW_TARGET || 'wasm64') + '\n' });

const headers = {
  gmp: ['gmp.h'],
  mpfr: ['mpfr.h', 'mpf2mpfr.h'],
  zlib: ['zlib.h', 'zconf.h'],
  sqlite3: ['sqlite3.h', 'sqlite3ext.h'],
  expat: ['expat.h', 'expat_config.h', 'expat_external.h'],
};
const file = (dst, src, data = fs.readFileSync(src)) => entries.push({ path: SYSROOT.slice(1) + '/' + dst, type: 'file', data });
const libs = new Set();
for (const n of names) {
  if (!headers[n]) throw new Error(`${n}: no headers listed for this library`);
  for (const h of headers[n]) file(`include/${h}`, path.join(clibs, 'include', h));
  const pc = fs.readFileSync(path.join(clibs, 'lib/pkgconfig', `${n}.pc`), 'utf8');
  file(`lib/pkgconfig/${n}.pc`, null, Buffer.from(pc.replaceAll(clibs, SYSROOT)));
  for (const [, l] of pc.matchAll(/-l(\S+)/g)) libs.add(l);
}
for (const l of libs) file(`lib/lib${l}.a`, path.join(clibs, `lib/lib${l}.a`));

const bytes = zlib.gzipSync(tar(entries), { level: 9 });
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, bytes);
console.log(`${out}: ${entries.length} files, ${(bytes.length / 1e6).toFixed(1)} MB compressed`);
