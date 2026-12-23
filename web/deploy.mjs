// node deploy.mjs: the kernel's files into the R2 bucket, the site and its proxy on Cloudflare Workers.
// version.json records the programs: their commit, ocaml-emcc's (TOOLCHAIN) and their URLs
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assets, types } from './assets.mjs';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = join(here, '..');
const bucket = process.env.BUCKET ?? 'ocaml-wasm';
const assetsUrl = process.env.ASSETS_URL ?? 'https://ocaml-wasm.rboud.com';
const run = (cmd, args, env = {}) => execFileSync(cmd, args, { cwd: here, stdio: 'inherit', env: { ...process.env, ...env } });

// REUSE=URL of a deployed version.json: its programs, nothing uploaded
let programs;
if (process.env.REUSE) {
  programs = (await (await fetch(process.env.REUSE, { cache: 'no-store' })).json()).programs;
  if (!programs?.assets) throw new Error(`no programs in ${process.env.REUSE}`);
} else {
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  programs = { commit, toolchain: process.env.TOOLCHAIN ?? null, assets: await upload() };
}
run('pnpm', ['run', 'build'], { VITE_OW_ASSETS: JSON.stringify(programs.assets), OW_PROGRAMS: JSON.stringify(programs) });
run('pnpm', ['exec', 'wrangler', 'deploy']);

async function upload() {
  const urls = {};
  for (const [name, src] of Object.entries(assets)) {
    const file = join(root, src);
    const hash = createHash('sha256').update(readFileSync(file)).digest('hex').slice(0, 16);
    const key = `${hash}/${name}`;
    urls[name] = `${assetsUrl}/${key}`;
    if ((await fetch(urls[name], { method: 'HEAD' })).ok) continue;
    console.log(`uploading ${key}`);
    run('pnpm', ['exec', 'wrangler', 'r2', 'object', 'put', `${bucket}/${key}`, '--remote', '--file', file,
      '--content-type', types[extname(file)] ?? 'application/octet-stream',
      '--cache-control', 'public, max-age=31536000, immutable']);
  }
  return urls;
}
