// Open file descriptions shared by processes: pipes, sinks, sources, files

export const E = {
  EAGAIN: 6, EBADF: 8, ECHILD: 12, EINVAL: 28, ENOENT: 44, ENOEXEC: 45, ENOSYS: 52,
  EPIPE: 64, ESPIPE: 70, ESRCH: 71, EACCES: 2, EISDIR: 31,
};
export const POLLIN = 1, POLLOUT = 4, POLLHUP = 16;
const PIPE_WINDOW = 1 << 20;
const O_CREAT = 64, O_EXCL = 128, O_TRUNC = 512;

const encoder = new TextEncoder();

// The ends of what a file descriptor may refer to, besides files:
// reference counted across processes.
export class End {
  constructor() { this.refs = 0; }
  ref() { this.refs++; }
  unref() { if (--this.refs === 0) this.released(); }
  released() {}
  canRead() { return false; }
  canWrite() { return false; }
  // null: would block
  read(len) { throw E.EBADF; }
  write(bytes) { throw E.EBADF; }
  readBlocks() { return false; }
  pollMask() { return 0; }
  congested() { return false; }
}

class ByteQueue {
  constructor() {
    this.chunks = [];
    this.head = 0;
    this.size = 0;
  }
  push(bytes) {
    this.chunks.push(bytes);
    this.size += bytes.length;
  }
  take(len) {
    const out = new Uint8Array(Math.min(len, this.size));
    let n = 0;
    while (n < out.length) {
      const c = this.chunks[this.head];
      const k = Math.min(c.length, out.length - n);
      out.set(c.subarray(0, k), n);
      n += k;
      if (k === c.length) this.chunks[this.head++] = null;
      else this.chunks[this.head] = c.subarray(k);
    }
    if (this.head === this.chunks.length) { this.chunks = []; this.head = 0; }
    else if (this.head >= 1024 && this.head * 2 >= this.chunks.length) { this.chunks = this.chunks.slice(this.head); this.head = 0; }
    this.size -= n;
    return out;
  }
}

export class Pipe extends ByteQueue {
  constructor(kernel) {
    super();
    this.kernel = kernel;
    this.readers = 0;
    this.writers = 0;
  }
}

export class PipeReadEnd extends End {
  constructor(pipe) { super(); this.pipe = pipe; pipe.readers++; }
  released() { this.pipe.readers--; this.pipe.kernel.changed(); }
  canRead() { return true; }
  read(len) {
    if (this.pipe.size > 0) {
      const b = this.pipe.take(len);
      this.pipe.kernel.changed();
      return b;
    }
    return this.pipe.writers > 0 ? null : new Uint8Array(0);
  }
  readBlocks() { return this.pipe.size === 0 && this.pipe.writers > 0; }
  pollMask() { return (this.pipe.size > 0 ? POLLIN : 0) | (this.pipe.writers === 0 ? POLLIN | POLLHUP : 0); }
}

export class PipeWriteEnd extends End {
  constructor(pipe) { super(); this.pipe = pipe; pipe.writers++; }
  released() { this.pipe.writers--; this.pipe.kernel.changed(); }
  canWrite() { return true; }
  write(bytes) {
    if (this.pipe.readers === 0) throw E.EPIPE;
    if (bytes.length) {
      this.pipe.push(bytes.slice());
      this.pipe.kernel.changed();
    }
    return bytes.length;
  }
  pollMask() { return POLLOUT; }
  congested() { return this.pipe.readers > 0 && this.pipe.size >= PIPE_WINDOW; }
}

// output to a callback (a terminal, a log); congested: the callback lags behind
export class SinkEnd extends End {
  constructor(onData, congested = () => false) { super(); this.onData = onData; this.congested = congested; }
  canWrite() { return true; }
  write(bytes) { this.onData(bytes.slice()); return bytes.length; }
  pollMask() { return POLLOUT; }
}

// input fed by the page: push() data, close() at the end
export class SourceEnd extends End {
  constructor(kernel, data) {
    super();
    this.kernel = kernel;
    this.queue = new ByteQueue();
    this.closed = false;
    this.eofs = 0;
    if (data !== undefined) { this.push(data); this.close(); }
  }
  push(data) {
    const b = typeof data === 'string' ? encoder.encode(data) : data;
    if (b.length) { this.queue.push(b); this.drained = false; }
    this.kernel.changed();
  }
  close() { this.closed = true; this.kernel.changed(); }
  // an end of file for the next read only, as Ctrl-D in a terminal
  eof() { this.eofs++; this.kernel.changed(); }
  canRead() { return true; }
  read(len) {
    if (this.queue.size > 0) return this.queue.take(len);
    if (this.eofs > 0) { this.eofs--; return new Uint8Array(0); }
    return this.closed ? new Uint8Array(0) : null;
  }
  readBlocks() {
    const blocks = this.queue.size === 0 && !this.closed && this.eofs === 0;
    if (blocks && !this.drained) { this.drained = true; this.onDrained?.(); }
    return blocks;
  }
  pollMask() { return this.queue.size > 0 || this.closed || this.eofs > 0 ? POLLIN : 0; }
}

export class FileEnd extends End {
  constructor(FS, { path, flags, position, shared }) {
    super();
    this.FS = FS;
    try {
      this.stream = FS.open(path, flags & ~(O_CREAT | O_TRUNC | O_EXCL));
      if (shared && FS.isFile(this.stream.node.mode)) this.stream.shared = shared;
      else if (position) this.stream.position = position;
    } catch (e) {
      this.stream = null;
    }
  }
  canRead() { return !!this.stream; }
  canWrite() { return !!this.stream; }
  read(len) {
    const b = new Uint8Array(len);
    const n = this.FS.read(this.stream, b, 0, len);
    return b.subarray(0, n);
  }
  write(bytes) { return this.FS.write(this.stream, bytes, 0, bytes.length); }
  close() { if (this.stream) { this.FS.close(this.stream); this.stream = null; } }
}

export function concat(chunks) {
  let n = 0;
  for (const c of chunks) n += c.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// a pipe whose two ends are held once by their creator
export class PipeEnds {
  constructor(kernel) {
    const p = new Pipe(kernel);
    this.r = new PipeReadEnd(p);
    this.w = new PipeWriteEnd(p);
    this.r.ref();
    this.w.ref();
    this.rHeld = this.wHeld = true;
  }
  dropReader() { if (this.rHeld) { this.rHeld = false; this.r.unref(); } }
  dropWriter() { if (this.wHeld) { this.wHeld = false; this.w.unref(); } }
}

// an end for a stdio description ({end} or {path, flags, position}),
// done() when finished with it
export function descEnd(FS, d) {
  if (d.end) return { read: (n) => d.end.read(n), write: (b) => d.end.write(b), done() {} };
  const f = new FileEnd(FS, d);
  return { read: (n) => (f.stream ? f.read(n) : new Uint8Array(0)), write: (b) => (f.stream ? f.write(b) : b.length), done: () => f.close() };
}
