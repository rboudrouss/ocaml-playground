// The usual commands, for build scripts and dune rules

import { JsProgram } from './kernel.mjs';
import { tar, untar, untarInto, gunzip, gzip } from './tar.mjs';


function abs(ctx, p) {
  if (p.startsWith('/')) return p;
  return (ctx.cwd === '/' ? '' : ctx.cwd) + '/' + p;
}

function stat(FS, p) { try { return FS.stat(p); } catch (e) { return null; } }

const corsHosts = new Set(['raw.githubusercontent.com', 'api.github.com', 'objects.githubusercontent.com']);

async function fetchVia(url, env) {
  const proxy = env.OW_PROXY;
  if (!proxy || corsHosts.has(new URL(url).host)) return fetch(url);
  return fetch(proxy + url);
}

const cmds = {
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
  async sleep(ctx) {
    const secs = ctx.argv.slice(1).reduce((t, a) => t + (parseFloat(a) || 0) * ({ m: 60, h: 3600, d: 86400 }[a.slice(-1)] ?? 1), 0);
    await new Promise((r) => setTimeout(r, secs * 1000));
    return 0;
  },
  uname(ctx) {
    const a = ctx.argv.slice(1);
    const parts = [];
    if (a.length === 0 || a.includes('-s') || a.includes('-a')) parts.push('Linux');
    if (a.includes('-n') || a.includes('-a')) parts.push('ocaml-playground');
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
  'pkg-config'(ctx) {
    const args = ctx.argv.slice(1);
    if (args.includes('--version')) { ctx.write(1, '0.29.2\n'); return 0; }
    if (args.includes('--help')) { ctx.write(1, 'Usage: pkg-config [OPTION...] PACKAGE...\n'); return 0; }
    const dirs = (ctx.env.PKG_CONFIG_PATH || '').split(':').filter(Boolean).concat(['/opam/lib/pkgconfig', '/usr/lib/pkgconfig', '/usr/lib/emscripten/sysroot/lib/pkgconfig']);
    const out = [];
    for (const name of args.filter((a) => !a.startsWith('-') && !/^[<>=]/.test(a) && !/^[0-9]/.test(a))) {
      const file = dirs.map((d) => `${d}/${name}.pc`).find((f) => stat(ctx.fs, f));
      if (!file) {
        if (args.includes('--print-errors') || !args.includes('--exists')) ctx.write(2, `Package ${name} was not found in the pkg-config search path.\n`);
        return 1;
      }
      const vars = {};
      const fields = {};
      const subst = (v) => v.replace(/\$\{([^}]+)\}/g, (m, k) => vars[k] ?? '');
      for (const line of ctx.fs.readFile(file, { encoding: 'utf8' }).split('\n')) {
        const m = line.match(/^([A-Za-z0-9_.]+)\s*([=:])\s*(.*)$/);
        if (m && m[2] === '=') vars[m[1]] = subst(m[3]);
        else if (m) fields[m[1]] = subst(m[3]);
      }
      if (args.includes('--modversion')) out.push(fields.Version ?? '');
      if (args.includes('--cflags')) out.push(fields.Cflags ?? '');
      if (args.includes('--libs')) out.push(fields.Libs ?? '');
      for (const a of args) if (a.startsWith('--variable=')) out.push(vars[a.slice(11)] ?? '');
    }
    if (out.length) ctx.write(1, out.join(' ').trim() + '\n');
    return 0;
  },
  getconf(ctx) {
    if (ctx.argv[1] === 'PATH') { ctx.write(1, '/bin:/usr/bin\n'); return 0; }
    if (ctx.argv[1] === 'LONG_BIT') { ctx.write(1, '64\n'); return 0; }
    return 1;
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

export function installCoreutils(kernel) {
  for (const [name, f] of Object.entries(cmds)) {
    const p = new JsProgram(f);
    kernel.register('/bin/' + name, p);
    kernel.register('/usr/bin/' + name, p);
  }
}
