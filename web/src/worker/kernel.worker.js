import { boot, defaultEnv } from '../../../kernel/boot.mjs';
import { SinkEnd, SourceEnd } from '../../../kernel/kernel.mjs';
import { tar, untarInto, gunzip, gzip } from '../../../kernel/tar.mjs';
import { idbGet, idbPut } from './idb.js';
import { template } from './template.js';

const base = import.meta.env.BASE_URL;
const dec = new TextDecoder();
let k;
let FS;
let env;
let baseInstalled = new Set();
let installedStamp = '';
const live = new Map();

const post = (m) => self.postMessage(m);
const progress = (msg) => post({ t: 'progress', msg });
const remote = import.meta.env.VITE_OW_ASSETS ? JSON.parse(import.meta.env.VITE_OW_ASSETS) : {};
const asset = (p) => remote[p] ?? new URL(base + p, self.location.origin).href;

async function load(name) {
  progress(`Loading ${name}`);
  const [mod, module] = await Promise.all([
    import(/* @vite-ignore */ asset(`wasm/${name}.js`)),
    WebAssembly.compileStreaming(fetch(asset(`wasm/${name}.wasm`))),
  ]);
  return { factory: mod.default, module };
}

const isDir = (p) => { try { return FS.isDir(FS.stat(p).mode); } catch (e) { return false; } };
const exists = (p) => { try { FS.lstat(p); return true; } catch (e) { return false; } };
const ls = (d) => { try { return FS.readdir(d).filter((n) => n !== '.' && n !== '..').sort(); } catch (e) { return []; } };

function walk(dir, skip, out = []) {
  for (const n of ls(dir)) {
    const p = dir + '/' + n;
    if (skip(p, n)) continue;
    const st = FS.lstat(p);
    if (FS.isLink(st.mode)) out.push({ path: p.slice(1), type: 'symlink', link: FS.readlink(p) });
    else if (FS.isDir(st.mode)) { out.push({ path: p.slice(1), type: 'dir' }); walk(p, skip, out); }
    else out.push({ path: p.slice(1), type: 'file', data: FS.readFile(p), mode: st.mode & 0o777 });
  }
  return out;
}

let saveTimer = null;
function saveWorkSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const entries = walk('/work', (p, n) => n === '_build' || n === '.git');
    await idbPut('work', await gzip(tar(entries)));
  }, 500);
}

function installedNow() {
  const index = exists('/opam/.ow/index.tar.gz') ? FS.stat('/opam/.ow/index.tar.gz').mtime.getTime() : 0;
  return index + ' ' + ls('/opam/.ow/installed').map((n) => {
    try { return n + '.' + FS.readFile(`/opam/.ow/installed/${n}/version`, { encoding: 'utf8' }).trim(); } catch (e) { return n; }
  }).join(' ');
}

async function saveOpamIfChanged() {
  const stamp = installedNow();
  if (stamp === installedStamp) return;
  installedStamp = stamp;
  const entries = [];
  for (const n of ls('/opam/.ow/installed')) {
    if (baseInstalled.has(n)) continue;
    const d = `/opam/.ow/installed/${n}`;
    entries.push({ path: d.slice(1), type: 'dir' }, ...walk(d, () => false));
    let files = [];
    try { files = FS.readFile(d + '/files', { encoding: 'utf8' }).split('\n').filter(Boolean); } catch (e) {}
    for (const f of files) if (exists(f) && !isDir(f)) entries.push({ path: f.slice(1), type: 'file', data: FS.readFile(f), mode: FS.stat(f).mode & 0o777 });
  }
  if (exists('/opam/.ow/index.tar.gz')) entries.push({ path: 'opam/.ow/index.tar.gz', type: 'file', data: FS.readFile('/opam/.ow/index.tar.gz') });
  await idbPut('opam', await gzip(tar(entries)));
}

async function restore() {
  const opam = await idbGet('opam');
  if (opam) {
    progress('Restoring installed packages');
    untarInto(FS, await gunzip(opam));
  }
  if (exists('/opam/.ow/index.tar.gz') && !exists('/opam/repo/packages')) {
    progress('Restoring the package index');
    untarInto(FS, await gunzip(FS.readFile('/opam/.ow/index.tar.gz')), '/opam/repo');
  }
  const work = await idbGet('work');
  if (work) untarInto(FS, await gunzip(work));
  else for (const [p, s] of Object.entries(template)) write('/work/' + p, s);
  installedStamp = installedNow();
}

function write(path, text) {
  FS.mkdirTree(path.slice(0, path.lastIndexOf('/')) || '/');
  FS.writeFile(path, text);
}

function removeTree(p) {
  if (isDir(p)) {
    for (const n of ls(p)) removeTree(p + '/' + n);
    FS.rmdir(p);
  } else FS.unlink(p);
}

function tree(dir) {
  return ls(dir)
    .filter((n) => n !== '_build' && n !== '.git')
    .map((n) => {
      const p = dir + '/' + n;
      return isDir(p) ? { name: n, path: p, dir: true, children: tree(p) } : { name: n, path: p, dir: false };
    })
    .sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
}

let commandTimer = null;
function commandDone() {
  if (commandTimer) return;
  commandTimer = setTimeout(() => {
    commandTimer = null;
    post({ t: 'changed' });
    saveWorkSoon();
    saveOpamIfChanged();
  }, 50);
}

function foreground(p) {
  for (const c of p.children) if (c.status === null) return foreground(c);
  return p;
}

const api = {
  async start({ proxy }) {
    progress('Downloading the OCaml toolchain');
    const bundles = await Promise.all(['base', 'cc'].map(async (b) => new Uint8Array(await (await fetch(asset(`bundle/${b}.tar.gz`))).arrayBuffer())));
    k = await boot({ load, bundles });
    FS = k.rootFS;
    k.onExit = (p) => { if (p.parent && live.has(p.parent.pid)) commandDone(); };
    baseInstalled = new Set(ls('/opam/.ow/installed'));
    env = { ...defaultEnv, OW_PROXY: proxy || '', TERM: 'xterm-256color' };
    await restore();
    return true;
  },
  tree: (dir) => tree(dir),
  read: (path) => FS.readFile(path, { encoding: 'utf8' }),
  exists: (path) => exists(path),
  write(path, text) { write(path, text); if (path.startsWith('/work/')) saveWorkSoon(); },
  mkdir(path) { FS.mkdirTree(path); saveWorkSoon(); },
  remove(path) { removeTree(path); saveWorkSoon(); },
  rename(a, b) { FS.rename(a, b); saveWorkSoon(); },
  async reset() { await idbPut('work', null); await idbPut('opam', null); },
  packages() {
    const names = ls('/opam/repo/packages');
    const installed = {};
    for (const n of ls('/opam/.ow/installed')) {
      try { installed[n] = FS.readFile(`/opam/.ow/installed/${n}/version`, { encoding: 'utf8' }).trim(); } catch (e) {}
    }
    return { names, installed, base: [...baseInstalled] };
  },
  executables(root) {
    const out = [];
    const go = (d) => {
      for (const n of ls(d)) {
        const p = d + '/' + n;
        if (isDir(p)) { if (!n.startsWith('.')) go(p); } else if (n.endsWith('.exe')) out.push(p.slice(root.length + 1));
      }
    };
    go(root + '/_build/default');
    return out;
  },
  versions: (name) => ls('/opam/repo/packages/' + name).map((d) => d.slice(name.length + 1)),
  async spawn(argv, { cwd = '/work', extraEnv = {} } = {}) {
    const input = new SourceEnd(k);
    input.onDrained = commandDone;
    const sink = (fd) => new SinkEnd((b) => post({ t: 'out', pid, fd, data: dec.decode(b, { stream: true }) }));
    let pid = -1;
    const proc = await k.run(argv, { cwd, env: { ...env, ...extraEnv }, stdin: input, stdout: sink(1), stderr: sink(2) });
    pid = proc.pid;
    live.set(pid, { proc, input });
    proc.done.then(async (code) => {
      live.delete(pid);
      post({ t: 'exit', pid, code });
      saveWorkSoon();
      await saveOpamIfChanged();
    });
    return pid;
  },
  stdin(pid, data) { live.get(pid)?.input.push(data); },
  eof(pid) { live.get(pid)?.input.close(); },
  interrupt(pid) {
    const l = live.get(pid);
    if (!l) return;
    const f = foreground(l.proc);
    if (f !== l.proc || l.proc.argv[0] !== 'sh') f.terminate(-2);
  },
};

self.onmessage = async (e) => {
  const { id, method, args } = e.data;
  try {
    const value = await api[method](...args);
    post({ t: 'ret', id, value });
  } catch (err) {
    post({ t: 'ret', id, error: String(err && err.message ? err.message : err) });
  }
};
