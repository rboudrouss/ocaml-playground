// node bundle/cc.mjs [OUT.tar.gz]: the C headers of the page's clang (emscripten's sysroot and clang's own)
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { execFileSync } from 'child_process';
import { tar } from '../kernel/tar.mjs';
import { SYSROOT, RESOURCE_DIR } from '../kernel/cc.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const [out = path.join(here, '../out/bundle/cc.tar.gz')] = process.argv.slice(2);
const emcc = execFileSync('bash', ['-c', 'source ~/tools/emsdk/emsdk_env.sh >/dev/null 2>&1; dirname "$(which emcc)"']).toString().trim();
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
add(path.join(here, '../clang-wasm/out/clang-resource'), RESOURCE_DIR.slice(1) + '/include');

const bytes = zlib.gzipSync(tar(entries), { level: 9 });
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, bytes);
console.log(`${out}: ${entries.length} files, ${(bytes.length / 1e6).toFixed(1)} MB compressed`);
