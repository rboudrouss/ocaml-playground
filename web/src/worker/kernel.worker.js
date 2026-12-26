import { boot, defaultEnv } from '../../../kernel/boot.mjs';
import { SinkEnd, SourceEnd } from '../../../kernel/kernel.mjs';
import { tar, untar, untarInto, gunzip, gzip } from '../../../kernel/tar.mjs';
import { idbGet, idbPut } from './idb.js';
import { template } from './template.js';

const base = import.meta.env.BASE_URL;
let k;
let FS;
let env;
let baseInstalled = new Set();
let baseInterfaces = '';
let installedStamp = '';
let temporary = false;
let kept = false;
let savedWork = null;
const live = new Map();
const OUTPUT_WINDOW = 1 << 20;
const tab = Math.random().toString(36).slice(2);
const channel = new BroadcastChannel('ocaml-playground');
channel.onmessage = (e) => { if (!temporary && e.data.tab !== tab) post({ t: 'stale', what: e.data.what }); };

const post = (m) => self.postMessage(m);
const progress = (msg) => post({ t: 'progress', msg });
const remote = import.meta.env.VITE_OW_ASSETS ? JSON.parse(import.meta.env.VITE_OW_ASSETS) : {};
let prefix = '';
const asset = (p) => remote[prefix + p] ?? new URL(base + prefix + p, self.location.origin).href;
let opamKey = 'opam';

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
const skipBuild = (p, n) => n === '_build' || n === '.git';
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
function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

async function storeWork() {
  if (temporary || kept) return;
  const work = tar(walk('/work', skipBuild));
  if (savedWork && sameBytes(work, savedWork)) return;
  await idbPut('work', await gzip(work));
  savedWork = work;
  channel.postMessage({ tab, what: 'work' });
}

let storing = Promise.resolve();
function saveWork() {
  clearTimeout(saveTimer);
  saveTimer = null;
  storing = storing.catch(() => {}).then(storeWork);
  return storing;
}

function saveWorkSoon() {
  if (temporary || kept) return;
  saveTimer ??= setTimeout(saveWork, 500);
}

function installedNow() {
  const index = exists('/opam/.ow/index.tar.gz') ? FS.stat('/opam/.ow/index.tar.gz').mtime.getTime() : 0;
  return index + ' ' + ls('/opam/.ow/installed').map((n) => {
    try { return n + '.' + FS.readFile(`/opam/.ow/installed/${n}/version`, { encoding: 'utf8' }).trim(); } catch (e) { return n; }
  }).join(' ');
}

const opamRunning = () => [...k.procs.values()].some((p) => p.status === null && p.argv[0] === 'opam');

let packagesChanged = false;
async function saveOpamIfChanged() {
  const stamp = installedNow();
  if (stamp !== installedStamp) {
    installedStamp = stamp;
    packagesChanged = true;
    if (!temporary) await saveOpam();
  }
  if (packagesChanged && !opamRunning()) {
    packagesChanged = false;
    post({ t: 'packages' });
  }
}

async function saveOpam() {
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
  await idbPut(opamKey, await gzip(tar(entries)));
  await idbPut(`${opamKey}-interfaces`, baseInterfaces);
  channel.postMessage({ tab, what: 'opam' });
}

async function interfacesDigest() {
  const parts = [];
  const visit = (d) => {
    for (const n of ls(d)) {
      const p = `${d}/${n}`;
      if (FS.isDir(FS.lstat(p).mode)) visit(p);
      else if (n.endsWith('.cmi')) parts.push(p, FS.readFile(p));
    }
  };
  visit('/opam/lib');
  const digest = await crypto.subtle.digest('SHA-256', await new Blob(parts).arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function restoreIndexOnly(archive) {
  const versions = new Map();
  const roots = new Set();
  const dec = new TextDecoder();
  untar(archive, (e) => {
    const [, name, file] = e.path.match(/^opam\/\.ow\/installed\/([^/]+)\/(version|root)$/) ?? [];
    if (file === 'version') versions.set(name, dec.decode(e.data).trim());
    if (file === 'root') roots.add(name);
    if (e.path === 'opam/.ow/index.tar.gz') write('/opam/.ow/index.tar.gz', e.data);
  });
  return [...versions].filter(([n]) => roots.size === 0 || roots.has(n)).map(([n, v]) => `${n}.${v}`);
}

async function restore() {
  const opam = await idbGet(opamKey);
  let outdated = [];
  if (opam) {
    const archive = await gunzip(opam);
    if ((await idbGet(`${opamKey}-interfaces`)) === baseInterfaces) {
      progress('Restoring installed packages');
      untarInto(FS, archive);
    } else outdated = restoreIndexOnly(archive);
  }
  if (exists('/opam/.ow/index.tar.gz') && !exists('/opam/repo/packages')) {
    progress('Restoring the package index');
    untarInto(FS, await gunzip(FS.readFile('/opam/.ow/index.tar.gz')), '/opam/repo');
  }
  installedStamp = installedNow();
  if (temporary) { FS.mkdirTree('/work'); return outdated; }
  const work = await idbGet('work');
  if (work) untarInto(FS, await gunzip(work));
  else writeTemplate('/work');
  savedWork = tar(walk('/work', skipBuild));
  return outdated;
}

function writeTemplate(root) {
  for (const [p, s] of Object.entries(template)) write(`${root}/${p}`, s);
}

const filesOf = (dir) => walk(dir, skipBuild).filter((e) => e.type === 'file').map((e) => ({ path: e.path.slice(dir.length), data: e.data }));

const equal = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

function holds(dir, entries) {
  if (!isDir(dir)) return false;
  const theirs = new Map(entries.map((e) => [e.path, e.data]));
  const mine = filesOf(dir);
  return mine.length === entries.length && mine.every((e) => theirs.has(e.path) && equal(theirs.get(e.path), e.data));
}

function freeName(root, name, entries) {
  const dot = entries ? -1 : name.lastIndexOf('.');
  const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  let to = name;
  for (let i = 2; exists(`${root}/${to}`) && !(entries && holds(`${root}/${to}`, entries)); i++) to = `${stem}_${i}${ext}`;
  return to;
}

function copyTree(from, to) {
  if (isDir(from)) {
    FS.mkdirTree(to);
    for (const n of ls(from)) if (!skipBuild(from, n)) copyTree(`${from}/${n}`, `${to}/${n}`);
  } else {
    FS.writeFile(to, FS.readFile(from));
    FS.chmod(to, FS.stat(from).mode & 0o777);
  }
}

function write(path, data) {
  FS.mkdirTree(path.slice(0, path.lastIndexOf('/')) || '/');
  FS.writeFile(path, data);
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
  async start({ proxy, temporary: t = false, target = 'wasm64' }) {
    temporary = t;
    if (target === 'wasm32') { prefix = 'wasm32/'; opamKey = 'opam-wasm32'; }
    progress('Downloading the OCaml toolchain');
    const bundles = await Promise.all(['base', 'cc'].map(async (b) => new Uint8Array(await (await fetch(asset(`bundle/${b}.tar.gz`))).arrayBuffer())));
    k = await boot({ load, bundles });
    FS = k.rootFS;
    k.memoryLimit = Math.min(4, (navigator.deviceMemory ?? 8) / 2) * 2 ** 30;
    k.onExit = (p) => { if (p.parent && live.has(p.parent.pid)) commandDone(); };
    baseInstalled = new Set(ls('/opam/.ow/installed'));
    baseInterfaces = await interfacesDigest();
    env = { ...defaultEnv, OW_PROXY: proxy || '', TERM: 'xterm-256color' };
    return restore();
  },
  tree: (dir) => tree(dir),
  read: (path) => FS.readFile(path, { encoding: 'utf8' }),
  exists: (path) => exists(path),
  write(path, text) { write(path, text); if (path.startsWith('/work/')) saveWorkSoon(); },
  mkdir(path) { FS.mkdirTree(path); saveWorkSoon(); },
  remove(path) { removeTree(path); saveWorkSoon(); },
  rename(a, b) { FS.rename(a, b); saveWorkSoon(); },
  flush: () => saveWork(),
  async reset() {
    for (const key of ['work', 'opam', 'opam-interfaces', 'opam-wasm32', 'opam-wasm32-interfaces']) await idbPut(key, null);
  },
  files: (dir) => filesOf(dir),
  importFiles(dir, entries) {
    for (const e of entries) write(`${dir}/${e.path}`, e.data);
    saveWorkSoon();
  },
  freeFolder: (dir, name, entries) => `${dir}/${freeName(dir, name, entries)}`,
  readBytes: (path) => FS.readFile(path),
  template() { writeTemplate('/work'); saveWorkSoon(); },
  async keep(repl = false) {
    const root = '/tmp/keep';
    if (exists(root)) removeTree(root);
    FS.mkdirTree(root);
    const saved = await idbGet('work');
    if (saved) untarInto(FS, await gunzip(saved), root, { strip: 1 });
    else writeTemplate(root);
    let previous = null;
    if (repl && isDir('/work/scratch') && isDir(`${root}/scratch`) && !holds(`${root}/scratch`, filesOf('/work/scratch'))) {
      let i = 2;
      while (exists(`${root}/scratch_${i}`)) i++;
      previous = `scratch_${i}`;
      FS.rename(`${root}/scratch`, `${root}/${previous}`);
    }
    const placed = [];
    for (const n of ls('/work')) {
      if (skipBuild('/work', n)) continue;
      const from = `/work/${n}`;
      const to = freeName(root, n, isDir(from) ? filesOf(from) : null);
      if (!exists(`${root}/${to}`)) copyTree(from, `${root}/${to}`);
      placed.push([n, to]);
    }
    const entries = walk(root, skipBuild).map((e) => ({ ...e, path: 'work' + e.path.slice(root.length - 1) }));
    await idbPut('work', await gzip(tar(entries)));
    removeTree(root);
    kept = true;
    temporary = false;
    installedStamp = '';
    await saveOpamIfChanged();
    channel.postMessage({ tab, what: 'work' });
    return { placed, previous };
  },
  packages() {
    const names = ls('/opam/repo/packages');
    const installed = {};
    const roots = [];
    for (const n of ls('/opam/.ow/installed')) {
      try { installed[n] = FS.readFile(`/opam/.ow/installed/${n}/version`, { encoding: 'utf8' }).trim(); } catch (e) {}
      if (!baseInstalled.has(n) && exists(`/opam/.ow/installed/${n}/root`)) roots.push(n);
    }
    return { names, installed, base: [...baseInstalled], roots };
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
    let pid = -1;
    const flow = { unacked: 0, queued: [], timer: null };
    const flush = () => {
      clearTimeout(flow.timer);
      flow.timer = null;
      for (const m of flow.queued.splice(0)) post({ ...m, pid });
    };
    const sink = (fd) => {
      const dec = new TextDecoder();
      return new SinkEnd((b) => {
        const data = dec.decode(b, { stream: true });
        flow.unacked += b.length;
        const last = flow.queued[flow.queued.length - 1];
        if (last && last.fd === fd) { last.data += data; last.n += b.length; }
        else flow.queued.push({ t: 'out', fd, data, n: b.length });
        if (pid >= 0 && !flow.timer) flow.timer = setTimeout(flush, 0);
      }, () => live.has(pid) && flow.unacked >= OUTPUT_WINDOW);
    };
    const proc = await k.run(argv, { cwd, env: { ...env, ...extraEnv }, stdin: input, stdout: sink(1), stderr: sink(2) });
    pid = proc.pid;
    flush();
    live.set(pid, { proc, input, flow });
    proc.done.then(async (code) => {
      flush();
      live.delete(pid);
      post({ t: 'exit', pid, code });
      saveWorkSoon();
      await saveOpamIfChanged();
    });
    return pid;
  },
  stdin(pid, data) { live.get(pid)?.input.push(data); },
  ack(pid, n) {
    const flow = live.get(pid)?.flow;
    if (!flow) return;
    const was = flow.unacked >= OUTPUT_WINDOW;
    flow.unacked -= n;
    if (was && flow.unacked < OUTPUT_WINDOW) k.changed();
  },
  eof(pid) {
    const l = live.get(pid);
    if (l && foreground(l.proc) !== l.proc) l.input.eof();
  },
  // true when the shell itself is in the foreground
  interrupt(pid) {
    const l = live.get(pid);
    if (!l) return false;
    const f = foreground(l.proc);
    if (f === l.proc && l.proc.argv[0] === 'sh') return true;
    f.signal(2);
    return false;
  },
  kill(pid) {
    const l = live.get(pid);
    if (l) for (let f = foreground(l.proc); f; f = f === l.proc ? null : f.parent) f.terminate(-9);
  },
  stop(pid) {
    const l = live.get(pid);
    if (l) for (let f = foreground(l.proc); f && f !== l.proc; f = f.parent) f.terminate(-2);
  },
  foreground(pid) {
    const l = live.get(pid);
    if (!l) return null;
    const f = foreground(l.proc);
    return { pid: f.pid, argv: f.argv };
  },
};

self.onmessage = async (e) => {
  const { id, method, args } = e.data;
  if (id === undefined) { api[method](...args); return; }
  try {
    const value = await api[method](...args);
    post({ t: 'ret', id, value });
  } catch (err) {
    post({ t: 'ret', id, error: String(err && err.message ? err.message : err) });
  }
};
