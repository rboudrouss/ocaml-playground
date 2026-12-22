const enc = new TextEncoder();
const dec = new TextDecoder();

async function through(bytes, stream) {
  const out = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(out).arrayBuffer());
}

export const gunzip = (bytes) => through(bytes, new DecompressionStream('gzip'));
export const gzip = (bytes) => through(bytes, new CompressionStream('gzip'));

function str(b, off, n) {
  let end = off;
  while (end < off + n && b[end] !== 0) end++;
  return dec.decode(b.subarray(off, end));
}

const octal = (b, off, n) => parseInt(str(b, off, n).trim() || '0', 8);

function pax(body) {
  const r = {};
  let i = 0;
  while (i < body.length) {
    let sp = i;
    while (body[sp] !== 0x20) sp++;
    const n = parseInt(dec.decode(body.subarray(i, sp)), 10);
    const rec = dec.decode(body.subarray(sp + 1, i + n - 1));
    const eq = rec.indexOf('=');
    r[rec.slice(0, eq)] = rec.slice(eq + 1);
    i += n;
  }
  return r;
}

// calls onEntry({ path, type: 'file' | 'dir' | 'symlink' | 'link', data, mode, link })
export function untar(b, onEntry) {
  let pos = 0;
  let longName = null, longLink = null, paxHdr = {};
  while (pos + 512 <= b.length) {
    if (b.subarray(pos, pos + 512).every((x) => x === 0)) break;
    const size = octal(b, pos + 124, 12);
    const type = String.fromCharCode(b[pos + 156] || 0x30);
    const body = b.subarray(pos + 512, pos + 512 + size);
    pos += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = str(body, 0, body.length); continue; }
    if (type === 'K') { longLink = str(body, 0, body.length); continue; }
    if (type === 'x') { paxHdr = pax(body); continue; }
    if (type === 'g') continue;
    const base = pos - 512 - Math.ceil(size / 512) * 512;
    let name = str(b, base, 100);
    if (str(b, base + 257, 5) === 'ustar') {
      const prefix = str(b, base + 345, 155);
      if (prefix) name = prefix + '/' + name;
    }
    const path = paxHdr.path ?? longName ?? name;
    const link = paxHdr.linkpath ?? longLink ?? str(b, base + 157, 100);
    longName = longLink = null;
    paxHdr = {};
    const mode = octal(b, base + 100, 8);
    const kind = { 0: 'file', 7: 'file', 5: 'dir', 2: 'symlink', 1: 'link' }[type];
    if (kind) onEntry({ path, type: kind, data: body, mode, link });
  }
}

function header(name, size, type, mode, link = '') {
  const h = new Uint8Array(512);
  const put = (s, off, n) => h.set(enc.encode(s).subarray(0, n), off);
  const num = (v, off, n) => put(v.toString(8).padStart(n - 1, '0'), off, n - 1);
  put(name, 0, 100);
  num(mode, 100, 8);
  num(0, 108, 8);
  num(0, 116, 8);
  num(size, 124, 12);
  num(0, 136, 12);
  h[156] = type.charCodeAt(0);
  put(link, 157, 100);
  put('ustar\x0000', 257, 8);
  h.fill(0x20, 148, 156);
  let sum = 0;
  for (const x of h) sum += x;
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return h;
}

// entries: { path, type: 'file' | 'dir' | 'symlink', data, mode, link }
export function tar(entries) {
  const parts = [];
  const pad = (n) => new Uint8Array((512 - (n % 512)) % 512);
  for (const e of entries) {
    const data = e.type === 'file' ? (typeof e.data === 'string' ? enc.encode(e.data) : e.data) : new Uint8Array(0);
    if (enc.encode(e.path).length > 100 || (e.link && enc.encode(e.link).length > 100)) {
      let recs = '';
      for (const [k, v] of [['path', e.path], ...(e.link ? [['linkpath', e.link]] : [])]) {
        const body = ` ${k}=${v}\n`;
        const len = enc.encode(body).length;
        let n = len + String(len).length;
        n = len + String(n).length;
        recs += n + body;
      }
      const pb = enc.encode(recs);
      parts.push(header('PaxHeader', pb.length, 'x', 0o644), pb, pad(pb.length));
    }
    const type = { file: '0', dir: '5', symlink: '2' }[e.type];
    parts.push(header(e.path.slice(0, 100), data.length, type, e.mode ?? (e.type === 'dir' ? 0o755 : 0o644), (e.link || '').slice(0, 100)));
    if (data.length) parts.push(data, pad(data.length));
  }
  parts.push(new Uint8Array(1024));
  const total = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

// strip: leading path components dropped; keep(path): entries to extract; onEntry(path) after each
export function untarInto(FS, bytes, root = '/', { strip = 0, keep = () => true, onEntry = () => {} } = {}) {
  const made = new Set();
  const mkdirs = (d) => {
    if (made.has(d)) return;
    try { FS.mkdirTree(d); } catch (e) {}
    made.add(d);
  };
  const rel = (p) => p.replace(/^\.?\/+/, '').replace(/\/+$/, '').split('/').slice(strip).join('/');
  const at = (r) => (root.endsWith('/') ? root : root + '/') + r;
  untar(bytes, (e) => {
    const r = rel(e.path);
    if (!r || !keep(r)) return;
    const p = at(r);
    const dir = p.slice(0, p.lastIndexOf('/')) || '/';
    if (e.type === 'dir') mkdirs(p);
    else {
      mkdirs(dir);
      if (e.type === 'symlink') {
        try { FS.unlink(p); } catch (_) {}
        FS.symlink(e.link, p);
      } else if (e.type === 'link') {
        FS.writeFile(p, FS.readFile(at(rel(e.link))));
      } else {
        FS.writeFile(p, e.data);
        if (e.mode & 0o111) FS.chmod(p, 0o755);
      }
    }
    onEntry(r);
  });
}
