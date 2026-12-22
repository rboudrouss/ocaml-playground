// Packages of the host switch, as files of the kernel's /opam
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';

const isElf = (b) => b.length > 4 && b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46;
const isBytecode = (b) => b.length > 16 && Buffer.from(b.subarray(b.length - 12)).toString('latin1').startsWith('Caml1999X');
const isScript = (b) => b.length > 2 && b[0] === 0x23 && b[1] === 0x21;
const dropped = /\.(cmx|cmxa|cmxs|a|o|so|lib|dll|opt)$|^(doc|man)\/|^bin\/(ocamlopt|ocamlnat|ocamloptp)/;

// a bytecode executable without its DBUG section (debugging events)
export function stripDebug(b) {
  const n = b.length;
  const count = b.readUInt32BE(n - 16);
  const table = n - 16 - count * 8;
  const secs = [];
  let end = table;
  for (let i = count - 1; i >= 0; i--) {
    const name = b.toString('latin1', table + i * 8, table + i * 8 + 4);
    const len = b.readUInt32BE(table + i * 8 + 4);
    secs.unshift({ name, start: end - len, len });
    end -= len;
  }
  const kept = secs.filter((s) => s.name !== 'DBUG');
  if (kept.length === secs.length) return b;
  const parts = [b.subarray(0, end), ...kept.map((s) => b.subarray(s.start, s.start + s.len))];
  const tbl = Buffer.alloc(kept.length * 8 + 4);
  kept.forEach((s, i) => { tbl.write(s.name, i * 8, 'latin1'); tbl.writeUInt32BE(s.len, i * 8 + 4); });
  tbl.writeUInt32BE(kept.length, kept.length * 8);
  return Buffer.concat([...parts, tbl, b.subarray(n - 12)]);
}

export function closure(prefix, roots) {
  const out = execFileSync('opam', ['list', `--switch=${path.basename(prefix)}`, '--installed', '--recursive',
    `--required-by=${roots.join(',')}`, '--columns=package', '--short'], { encoding: 'utf8' });
  const pkgs = new Map();
  for (const line of out.split('\n')) {
    const m = line.trim().match(/^([^.]+)\.(.+)$/);
    if (m) pkgs.set(m[1], m[2]);
  }
  const all = execFileSync('opam', ['list', `--switch=${path.basename(prefix)}`, '--installed', '--columns=package', '--short'], { encoding: 'utf8' });
  for (const line of all.split('\n')) {
    const m = line.trim().match(/^([^.]+)\.(.+)$/);
    if (m && roots.includes(m[1])) pkgs.set(m[1], m[2]);
  }
  return pkgs;
}

// [{ rel, data, exec }] of a package, bytecode-only
export function packageFiles(prefix, name) {
  const changes = path.join(prefix, '.opam-switch/install', name + '.changes');
  if (!fs.existsSync(changes)) return [];
  const text = fs.readFileSync(changes, 'utf8');
  const added = text.slice(text.indexOf('added:'));
  const rels = [...added.matchAll(/"([^"]+)" \{"([FL])/g)].map((m) => m[1]);
  const set = new Set(rels);
  const files = [];
  for (const rel of rels) {
    if (dropped.test(rel)) continue;
    const abs = path.join(prefix, rel);
    let data;
    try { data = fs.readFileSync(abs); } catch (e) { continue; }
    const exec = (fs.statSync(abs).mode & 0o111) !== 0;
    if (rel.startsWith('bin/') && isElf(data)) {
      if (set.has(rel + '.byte')) files.push({ rel, data: fs.readFileSync(abs + '.byte'), exec: true });
      continue;
    }
    if (rel.startsWith('bin/') && !isBytecode(data) && !isScript(data)) continue;
    files.push({ rel, data, exec });
  }
  return files;
}

export function opamFile(prefix, name, version) {
  return fs.readFileSync(path.join(prefix, '.opam-switch/packages', `${name}.${version}`, 'opam'));
}

// writes the packages into an emscripten FS whose /opam is the switch
export function installHost(FS, prefix, roots, { versions = {} } = {}) {
  const pkgs = closure(prefix, roots);
  const mkdirs = (p) => { try { FS.mkdirTree(p); } catch (e) {} };
  for (const [name, version] of pkgs) {
    const files = packageFiles(prefix, name);
    for (const { rel, data, exec } of files) {
      const dst = '/opam/' + rel;
      mkdirs(dst.slice(0, dst.lastIndexOf('/')));
      FS.writeFile(dst, data);
      if (exec) FS.chmod(dst, 0o755);
    }
    const d = `/opam/.ow/installed/${name}`;
    mkdirs(d);
    FS.writeFile(d + '/version', (versions[name] || version) + '\n');
    FS.writeFile(d + '/opam', opamFile(prefix, name, version));
    FS.writeFile(d + '/files', files.map((f) => '/opam/' + f.rel).join('\n') + '\n');
  }
  return pkgs;
}
