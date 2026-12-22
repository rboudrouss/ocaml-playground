// The usual commands, for build scripts and dune rules

import { JsProgram } from './kernel.mjs';
import { shMain, Shell } from './sh.mjs';
import { tar, untar, untarInto, gunzip, gzip } from './tar.mjs';

const enc = new TextEncoder();
const dec = new TextDecoder();

function abs(ctx, p) {
  if (p.startsWith('/')) return p;
  return (ctx.cwd === '/' ? '' : ctx.cwd) + '/' + p;
}

function flags(argv, known) {
  const opts = new Set();
  const rest = [];
  let done = false;
  for (const a of argv.slice(1)) {
    if (!done && a === '--') { done = true; continue; }
    if (!done && /^-[A-Za-z]+$/.test(a) && [...a.slice(1)].every((c) => known.includes(c))) { for (const c of a.slice(1)) opts.add(c); continue; }
    rest.push(a);
  }
  return [opts, rest];
}

function stat(FS, p) { try { return FS.stat(p); } catch (e) { return null; } }
function lstat(FS, p) { try { return FS.lstat(p); } catch (e) { return null; } }
const base = (p) => p.replace(/\/+$/, '').split('/').pop();

function copy(FS, src, dst, recursive) {
  const s = FS.lstat(src);
  if (FS.isLink(s.mode)) { FS.symlink(FS.readlink(src), dst); return; }
  if (FS.isDir(s.mode)) {
    if (!recursive) throw new Error(`-r not specified; omitting directory '${src}'`);
    if (!stat(FS, dst)) FS.mkdir(dst);
    for (const n of FS.readdir(src)) if (n !== '.' && n !== '..') copy(FS, src + '/' + n, dst + '/' + n, true);
    return;
  }
  FS.writeFile(dst, FS.readFile(src));
  FS.chmod(dst, s.mode & 0o777);
}

function remove(FS, p, recursive) {
  const s = lstat(FS, p);
  if (!s) return false;
  if (FS.isDir(s.mode)) {
    if (!recursive) throw new Error(`cannot remove '${p}': Is a directory`);
    for (const n of FS.readdir(p)) if (n !== '.' && n !== '..') remove(FS, p + '/' + n, true);
    FS.rmdir(p);
  } else FS.unlink(p);
  return true;
}

function mkdirP(FS, p) {
  let cur = '';
  for (const seg of p.split('/').filter(Boolean)) {
    cur += '/' + seg;
    if (!stat(FS, cur)) FS.mkdir(cur);
  }
}

const corsHosts = new Set(['raw.githubusercontent.com', 'api.github.com', 'objects.githubusercontent.com']);

async function fetchVia(url, env) {
  const proxy = env.OW_PROXY;
  if (!proxy || corsHosts.has(new URL(url).host)) return fetch(url);
  return fetch(proxy + url);
}

const cmds = {
  sh: shMain,
  bash: shMain,
  async curl(ctx) {
    const args = ctx.argv.slice(1);
    let out = null;
    let fail = false;
    const urls = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === '-o' || a === '--output') out = args[++i];
      else if (a === '-f' || a === '--fail') fail = true;
      else if (a === '-O' || a === '--remote-name') out = '';
      else if (/^-[a-zA-Z]+$/.test(a)) {
        if (a.includes('f')) fail = true;
        if (a.endsWith('o')) out = args[++i];
        else if (a.includes('O')) out = '';
      } else if (!a.startsWith('-')) urls.push(a);
    }
    for (const url of urls) {
      if (url.startsWith('file://')) {
        const src = stat(ctx.fs, url.slice(7)) && ctx.fs.readFile(url.slice(7));
        if (!src) { ctx.write(2, `curl: (37) ${url}: no such file\n`); return 37; }
        if (out === null) ctx.write(1, src);
        else ctx.fs.writeFile(abs(ctx, out || base(url)), src);
        continue;
      }
      let res;
      try { res = await fetchVia(url, ctx.env); } catch (e) { ctx.write(2, `curl: (7) ${url}: ${e.message}\n`); return 7; }
      if (fail && !res.ok) { ctx.write(2, `curl: (22) ${url}: ${res.status}\n`); return 22; }
      const data = new Uint8Array(await res.arrayBuffer());
      if (out === null) ctx.write(1, data);
      else ctx.fs.writeFile(abs(ctx, out || base(new URL(url).pathname)), data);
    }
    return 0;
  },
  async cat(ctx) {
    const files = ctx.argv.slice(1).filter((a) => a !== '-u');
    if (files.length === 0) { ctx.write(1, await ctx.readAll()); return 0; }
    let st = 0;
    for (const f of files) {
      if (f === '-') { ctx.write(1, await ctx.readAll()); continue; }
      try { ctx.write(1, ctx.fs.readFile(abs(ctx, f))); } catch (e) { ctx.write(2, `cat: ${f}: No such file or directory\n`); st = 1; }
    }
    return st;
  },
  cp(ctx) {
    const [o, args] = flags(ctx.argv, 'rRfpPaLdv');
    const FS = ctx.fs;
    const rec = o.has('r') || o.has('R') || o.has('a');
    const dst = abs(ctx, args.pop());
    const ds = stat(FS, dst);
    for (const a of args) {
      const src = abs(ctx, a);
      const target = ds && FS.isDir(ds.mode) ? dst + '/' + base(src) : dst;
      if (!o.has('f') && stat(FS, target) && FS.isDir(FS.stat(target).mode) && !FS.isDir(FS.stat(src).mode)) throw new Error(`cp: cannot overwrite directory '${target}'`);
      if (stat(FS, target) && !FS.isDir(FS.stat(target).mode)) FS.unlink(target);
      copy(FS, src, target, rec);
    }
    return 0;
  },
  mv(ctx) {
    const [, args] = flags(ctx.argv, 'fivn');
    const FS = ctx.fs;
    const dst = abs(ctx, args.pop());
    const ds = stat(FS, dst);
    for (const a of args) {
      const src = abs(ctx, a);
      const target = ds && FS.isDir(ds.mode) ? dst + '/' + base(src) : dst;
      const ts = lstat(FS, target);
      if (ts && !FS.isDir(ts.mode)) FS.unlink(target);
      FS.rename(src, target);
    }
    return 0;
  },
  rm(ctx) {
    const [o, args] = flags(ctx.argv, 'rRfiv');
    let st = 0;
    for (const a of args) {
      try {
        if (!remove(ctx.fs, abs(ctx, a), o.has('r') || o.has('R')) && !o.has('f')) { ctx.write(2, `rm: cannot remove '${a}': No such file or directory\n`); st = 1; }
      } catch (e) { ctx.write(2, `rm: ${e.message}\n`); st = 1; }
    }
    return st;
  },
  rmdir(ctx) { for (const a of ctx.argv.slice(1)) if (!a.startsWith('-')) ctx.fs.rmdir(abs(ctx, a)); return 0; },
  mkdir(ctx) {
    const [o, args] = flags(ctx.argv, 'pv');
    for (const a of args.filter((x) => !/^-m/.test(x))) {
      const p = abs(ctx, a);
      if (o.has('p')) mkdirP(ctx.fs, p);
      else ctx.fs.mkdir(p);
    }
    return 0;
  },
  ln(ctx) {
    const [o, args] = flags(ctx.argv, 'sfnrTv');
    const FS = ctx.fs;
    const dst = abs(ctx, args.pop());
    for (const a of args) {
      const ds = stat(FS, dst);
      const target = ds && FS.isDir(ds.mode) && !o.has('n') && !o.has('T') ? dst + '/' + base(a) : dst;
      if (o.has('f') && lstat(FS, target)) FS.unlink(target);
      if (o.has('s')) FS.symlink(a, target);
      else copy(FS, abs(ctx, a), target, false);
    }
    return 0;
  },
  touch(ctx) {
    for (const a of ctx.argv.slice(1)) {
      if (a.startsWith('-')) continue;
      const p = abs(ctx, a);
      if (!stat(ctx.fs, p)) ctx.fs.writeFile(p, '');
      else ctx.fs.utime(p, Date.now(), Date.now());
    }
    return 0;
  },
  chmod(ctx) {
    const args = ctx.argv.slice(1).filter((a) => !/^-[Rfv]+$/.test(a));
    const mode = args.shift();
    for (const a of args) {
      const p = abs(ctx, a);
      const s = ctx.fs.stat(p);
      let m = s.mode & 0o7777;
      if (/^[0-7]+$/.test(mode)) m = parseInt(mode, 8);
      else if (mode.includes('+x')) m |= 0o111;
      else if (mode.includes('-x')) m &= ~0o111;
      else if (mode.includes('+w')) m |= 0o200;
      else if (mode.includes('-w')) m &= ~0o222;
      ctx.fs.chmod(p, m);
    }
    return 0;
  },
  ls(ctx) {
    const [o, args] = flags(ctx.argv, 'la1AF');
    const FS = ctx.fs;
    for (const a of args.length ? args : ['.']) {
      const p = abs(ctx, a);
      const s = stat(FS, p);
      if (!s) { ctx.write(2, `ls: cannot access '${a}'\n`); return 2; }
      const names = FS.isDir(s.mode) ? FS.readdir(p).filter((n) => o.has('a') ? true : !n.startsWith('.')).sort() : [a];
      ctx.write(1, names.map((n) => n + '\n').join(''));
    }
    return 0;
  },
  env(ctx) {
    const args = ctx.argv.slice(1);
    const env = { ...ctx.env };
    while (args.length && (args[0].includes('=') || args[0] === '-i' || args[0] === '-u')) {
      const a = args.shift();
      if (a === '-i') for (const k of Object.keys(env)) delete env[k];
      else if (a === '-u') delete env[args.shift()];
      else env[a.slice(0, a.indexOf('='))] = a.slice(a.indexOf('=') + 1);
    }
    if (args.length === 0) { ctx.write(1, Object.entries(env).map(([k, v]) => `${k}=${v}\n`).join('')); return 0; }
    return ctx.spawn(args, { env }).then((pid) => (typeof pid === 'string' ? (ctx.write(2, `env: ${args[0]}: ${pid}\n`), 127) : ctx.wait(pid)));
  },
  basename(ctx) {
    let b = base(ctx.argv[1] ?? '');
    if (ctx.argv[2] && b.endsWith(ctx.argv[2])) b = b.slice(0, -ctx.argv[2].length);
    ctx.write(1, b + '\n');
    return 0;
  },
  dirname(ctx) {
    const p = (ctx.argv[1] ?? '').replace(/\/+$/, '');
    const i = p.lastIndexOf('/');
    ctx.write(1, (i < 0 ? '.' : i === 0 ? '/' : p.slice(0, i)) + '\n');
    return 0;
  },
  async head(ctx) { return headTail(ctx, true); },
  async tail(ctx) { return headTail(ctx, false); },
  async wc(ctx) {
    const [o, files] = flags(ctx.argv, 'lwc');
    const data = files.length ? ctx.fs.readFile(abs(ctx, files[0])) : await ctx.readAll();
    const s = dec.decode(data);
    const l = (s.match(/\n/g) || []).length, w = s.split(/\s+/).filter(Boolean).length, c = data.length;
    const out = o.size === 0 ? [l, w, c] : [o.has('l') && l, o.has('w') && w, o.has('c') && c].filter((x) => x !== false);
    ctx.write(1, out.join(' ') + (files[0] ? ' ' + files[0] : '') + '\n');
    return 0;
  },
  async sort(ctx) {
    const [o, files] = flags(ctx.argv, 'urn');
    let lines = dec.decode(files.length ? ctx.fs.readFile(abs(ctx, files[0])) : await ctx.readAll()).split('\n');
    if (lines[lines.length - 1] === '') lines.pop();
    lines.sort(o.has('n') ? (a, b) => parseFloat(a) - parseFloat(b) : undefined);
    if (o.has('r')) lines.reverse();
    if (o.has('u')) lines = lines.filter((l, i) => i === 0 || l !== lines[i - 1]);
    ctx.write(1, lines.map((l) => l + '\n').join(''));
    return 0;
  },
  async tr(ctx) {
    const args = ctx.argv.slice(1);
    const del = args[0] === '-d';
    const s = dec.decode(await ctx.readAll());
    const expand = (set) => set.replace(/(.)-(.)/g, (m, a, b) => { let r = ''; for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) r += String.fromCharCode(c); return r; });
    if (del) { const d = expand(args[1]); ctx.write(1, [...s].filter((c) => !d.includes(c)).join('')); return 0; }
    const a = expand(args[0]), b = expand(args[1]);
    ctx.write(1, [...s].map((c) => { const i = a.indexOf(c); return i < 0 ? c : b[Math.min(i, b.length - 1)]; }).join(''));
    return 0;
  },
  async grep(ctx) {
    const [o, args] = flags(ctx.argv, 'qvicnEFs');
    const pat = args.shift();
    const re = o.has('F') ? null : new RegExp(pat, o.has('i') ? 'i' : '');
    const test = (l) => (re ? re.test(l) : l.includes(pat)) !== o.has('v');
    const text = dec.decode(args.length ? ctx.fs.readFile(abs(ctx, args[0])) : await ctx.readAll());
    const lines = text.split('\n').filter((l, i, a) => i < a.length - 1 || l !== '').filter(test);
    if (o.has('c')) ctx.write(1, lines.length + '\n');
    else if (!o.has('q')) ctx.write(1, lines.map((l) => l + '\n').join(''));
    return lines.length ? 0 : 1;
  },
  sleep() { return 0; },
  uname(ctx) {
    const a = ctx.argv.slice(1);
    const parts = [];
    if (a.length === 0 || a.includes('-s') || a.includes('-a')) parts.push('Linux');
    if (a.includes('-n') || a.includes('-a')) parts.push('ocaml-web');
    if (a.includes('-r') || a.includes('-a')) parts.push('6.0');
    if (a.includes('-m') || a.includes('-p') || a.includes('-a')) parts.push('x86_64');
    ctx.write(1, parts.join(' ') + '\n');
    return 0;
  },
  which(ctx) {
    let st = 0;
    for (const n of ctx.argv.slice(1)) {
      const r = ctx.kernel.resolve(n, true, ctx.env, ctx.cwd, [n]);
      if (Array.isArray(r)) ctx.write(1, r[2] + '\n'); else st = 1;
    }
    return st;
  },
  mktemp(ctx) {
    const [o, args] = flags(ctx.argv, 'dtuq');
    const tmpl = args[0] ?? 'tmp.XXXXXXXXXX';
    const name = tmpl.replace(/X+$/, (x) => Math.random().toString(36).slice(2, 2 + x.length).padEnd(x.length, '0'));
    const p = name.startsWith('/') ? name : (ctx.env.TMPDIR || '/tmp') + '/' + name;
    if (o.has('d')) ctx.fs.mkdir(p); else ctx.fs.writeFile(p, '');
    ctx.write(1, p + '\n');
    return 0;
  },
  getconf(ctx) {
    if (ctx.argv[1] === 'PATH') { ctx.write(1, '/bin:/usr/bin\n'); return 0; }
    if (ctx.argv[1] === 'LONG_BIT') { ctx.write(1, '64\n'); return 0; }
    return 1;
  },
  date(ctx) { ctx.write(1, new Date().toUTCString() + '\n'); return 0; },
  install(ctx) {
    const args = [];
    let mode = null, dir = false, mkParents = false;
    const a = ctx.argv.slice(1);
    for (let i = 0; i < a.length; i++) {
      if (a[i] === '-m') { mode = parseInt(a[++i], 8); continue; }
      if (a[i] === '-d') { dir = true; continue; }
      if (a[i] === '-D') { mkParents = true; continue; }
      if (/^-[cCpsv]$/.test(a[i])) continue;
      args.push(a[i]);
    }
    const FS = ctx.fs;
    if (dir) { for (const d of args) mkdirP(FS, abs(ctx, d)); return 0; }
    const dst = abs(ctx, args.pop());
    if (mkParents) mkdirP(FS, dst.slice(0, dst.lastIndexOf('/')));
    for (const s of args) {
      const ds = stat(FS, dst);
      const t = ds && FS.isDir(ds.mode) ? dst + '/' + base(s) : dst;
      FS.writeFile(t, FS.readFile(abs(ctx, s)));
      if (mode !== null) FS.chmod(t, mode);
    }
    return 0;
  },

  async tar(ctx) {
    const FS = ctx.fs;
    const args = ctx.argv.slice(1);
    if (args.length && /^[a-zA-Z]/.test(args[0])) args[0] = '-' + args[0];
    let mode = null, gz = false, file = null, dir = ctx.cwd, verbose = false, strip = 0;
    const names = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a.startsWith('--')) {
        const [k, v] = [a.split('=')[0], a.slice(a.indexOf('=') + 1)];
        if (k === '--strip-components') strip = +v;
        else if (k === '--file') file = v;
        else if (k === '--directory') dir = abs(ctx, v);
        else if (k === '--gzip' || k === '--gunzip') gz = true;
        else if (k === '--extract' || k === '--get') mode = 'x';
        else if (k === '--create') mode = 'c';
        else if (k === '--list') mode = 't';
        continue;
      }
      if (a.startsWith('-') && a.length > 1) {
        for (let j = 1; j < a.length; j++) {
          const c = a[j];
          if ('xct'.includes(c)) mode = c;
          else if (c === 'z') gz = true;
          else if (c === 'v') verbose = true;
          else if (c === 'f') { file = a.slice(j + 1) || args[++i]; break; }
          else if (c === 'C') { dir = abs(ctx, a.slice(j + 1) || args[++i]); break; }
          else if ('jJ'.includes(c)) { ctx.write(2, 'tar: only gzip compression is supported\n'); return 2; }
        }
        continue;
      }
      names.push(a);
    }
    if (mode === 'c') {
      const entries = [];
      const add = (rel) => {
        const p = (dir === '/' ? '' : dir) + '/' + rel;
        const st = FS.lstat(p);
        if (verbose) ctx.write(2, rel + '\n');
        if (FS.isLink(st.mode)) entries.push({ path: rel, type: 'symlink', link: FS.readlink(p) });
        else if (FS.isDir(st.mode)) {
          entries.push({ path: rel, type: 'dir' });
          for (const n of FS.readdir(p).sort()) if (n !== '.' && n !== '..') add(rel.replace(/\/$/, '') + '/' + n);
        } else entries.push({ path: rel, type: 'file', data: FS.readFile(p), mode: st.mode & 0o777 });
      };
      try { for (const n of names) add(n.replace(/^\.\/$/, '.')); } catch (e) { ctx.write(2, `tar: ${e.message}\n`); return 2; }
      let out = tar(entries);
      if (gz || /\.t?gz$/.test(file ?? '')) out = await gzip(out);
      if (file && file !== '-') FS.writeFile(abs(ctx, file), out); else ctx.write(1, out);
      return 0;
    }
    if (mode !== 'x' && mode !== 't') { ctx.write(2, 'tar: one of -c, -x or -t is required\n'); return 2; }
    let bytes = file && file !== '-' ? FS.readFile(abs(ctx, file)) : await ctx.readAll();
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await gunzip(bytes);
    const keep = (p) => names.length === 0 || names.some((n) => p === n.replace(/\/$/, '') || p.startsWith(n.replace(/\/$/, '') + '/'));
    try {
      if (mode === 't') untar(bytes, (e) => { if (keep(e.path)) ctx.write(1, e.path + '\n'); });
      else untarInto(FS, bytes, dir, { strip, keep, onEntry: (p) => { if (verbose) ctx.write(1, p + '\n'); } });
    } catch (e) { ctx.write(2, `tar: ${e.message}\n`); return 2; }
    return 0;
  },
};

for (const name of ['echo', 'printf', 'test', '[', 'true', 'false', 'pwd']) {
  cmds[name] = async (ctx) => {
    const sh = new Shell(ctx);
    return sh.runSource([name, ...ctx.argv.slice(1)].map((a) => "'" + a.replace(/'/g, "'\\''") + "'").join(' '));
  };
}

async function headTail(ctx, head) {
  const args = ctx.argv.slice(1);
  let n = 10;
  const files = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-n') n = +args[++i];
    else if (/^-[0-9]+$/.test(args[i])) n = +args[i].slice(1);
    else if (/^-n[0-9]+$/.test(args[i])) n = +args[i].slice(2);
    else files.push(args[i]);
  }
  const text = dec.decode(files.length ? ctx.fs.readFile(abs(ctx, files[0])) : await ctx.readAll());
  let lines = text.split('\n');
  const trailing = lines[lines.length - 1] === '';
  if (trailing) lines.pop();
  lines = head ? lines.slice(0, n) : lines.slice(Math.max(0, lines.length - n));
  ctx.write(1, lines.map((l) => l + '\n').join(''));
  return 0;
}

export function installCoreutils(kernel) {
  for (const [name, f] of Object.entries(cmds)) {
    const p = new JsProgram(f);
    kernel.register('/bin/' + name, p);
    kernel.register('/usr/bin/' + name, p);
  }
}
