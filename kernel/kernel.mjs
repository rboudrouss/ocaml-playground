// A small kernel for emscripten processes sharing one file system.
//
// Each process is an instance of an emscripten module (ocamlrun, dune...)
// whose shared directories are PROXYFS mounts of the root file system.
// Processes are coroutines: they suspend (JSPI) when they wait for a
// child, read an empty pipe or poll, and the others run meanwhile.

import { E, POLLIN, POLLHUP, Pipe, PipeReadEnd, PipeWriteEnd, SinkEnd, SourceEnd, FileEnd, concat } from './io.mjs';

export { E, SinkEnd, SourceEnd, concat };
const O_ACCMODE = 3, O_RDONLY = 0, O_WRONLY = 1, O_CREAT = 64, O_EXCL = 128, O_TRUNC = 512, O_NONBLOCK = 2048;
const OW_DEV = 'owend';
const YIELD_MS = 50;

const decoder = new TextDecoder();
const encoder = new TextEncoder();

// the stdio of a process: an end, or a file of the shared file system
// (reopened in the child at the parent's position)
function stdioOfStream(stream) {
  if (stream.owEnd) return { end: stream.owEnd };
  const path = stream.path;
  if (!path || path.startsWith('/dev/')) return { path: path || '/dev/null', flags: stream.flags, position: 0 };
  return { path, flags: stream.flags, position: stream.position, shared: stream.shared };
}

class Proc {
  constructor(kernel, parent, { argv, env, cwd, stdio }) {
    this.kernel = kernel;
    this.pid = kernel.nextPid++;
    this.ppid = parent ? parent.pid : 1;
    this.parent = parent;
    this.argv = argv;
    this.env = env;
    this.cwd = cwd;
    this.stdio = stdio;
    for (const s of stdio) if (s.end) s.end.ref();
    this.children = new Set();
    this.status = null;
    this.module = null;
    this.memory = null;
    this.overLimit = false;
    this.FS = null;
    this.waiters = new Set();
    this.handled = new Set();
    this.pendingSignal = 0;
    this.lastYield = performance.now();
    this.done = new Promise((resolve) => { this.resolveDone = resolve; });
    if (parent) parent.children.add(this);
    kernel.procs.set(this.pid, this);
  }

  // emscripten hooks (pre.js)
  preRun(Module, FS, ENV) {
    this.module = Module;
    this.FS = FS;
    const k = this.kernel;
    for (const d of k.shared) {
      try { FS.mkdirTree(d); } catch (e) {}
      FS.mount(Module.PROXYFS, { root: d, fs: k.rootFS }, d);
    }
    Module.PROXYFS.stream_ops.dup = (stream) => { stream.nfd = k.rootFS.dupStream(stream.nfd); };
    for (const key of Object.keys(ENV)) delete ENV[key];
    Object.assign(ENV, this.env);
    const ops = {
      open() {},
      close(stream) { if (stream.owEnd) { const e = stream.owEnd; stream.owEnd = null; e.unref(); } },
      dup(stream) { if (stream.owEnd) stream.owEnd.ref(); },
      read(stream, buffer, offset, length) {
        const e = stream.owEnd;
        if (!e || !e.canRead()) throw new FS.ErrnoError(E.EBADF);
        const b = e.read(length);
        if (b === null) throw new FS.ErrnoError(E.EAGAIN);
        buffer.set(b, offset);
        return b.length;
      },
      write(stream, buffer, offset, length) {
        const e = stream.owEnd;
        if (!e || !e.canWrite()) throw new FS.ErrnoError(E.EBADF);
        try { return e.write(buffer.subarray(offset, offset + length)); }
        catch (err) { if (typeof err === 'number') throw new FS.ErrnoError(err); throw err; }
      },
      llseek() { throw new FS.ErrnoError(E.ESPIPE); },
      poll(stream) { return stream.owEnd ? stream.owEnd.pollMask() : 0; },
    };
    const dev = FS.makedev(64, 0);
    FS.registerDevice(dev, ops);
    FS.mkdev('/dev/' + OW_DEV, dev);
    try { FS.chdir(this.cwd); } catch (e) { FS.chdir('/'); }
  }

  runtimeInitialized(Module, FS) {
    for (let fd = 0; fd < 3; fd++) {
      const s = FS.getStream(fd);
      if (s) FS.close(s);
    }
    if (this.forkOf) this.cloneStreams(FS, this.forkOf.FS);
    else for (let fd = 0; fd < 3; fd++) this.openStdio(FS, this.stdio[fd], fd);
  }

  // the open files of a forked process: the parent's, sharing their offsets
  cloneStreams(FS, parentFS) {
    for (const s of parentFS.streams) {
      if (!s) continue;
      let stream;
      if (s.owEnd) {
        stream = FS.open('/dev/' + OW_DEV, s.flags & O_ACCMODE);
        stream.owEnd = s.owEnd;
        s.owEnd.ref();
      } else {
        try { stream = FS.open(s.path, s.flags & ~(O_CREAT | O_TRUNC | O_EXCL)); }
        catch (e) { stream = FS.open('/dev/null', s.flags & O_ACCMODE); }
      }
      if (stream.fd !== s.fd) {
        FS.streams[stream.fd] = null;
        stream.fd = s.fd;
        FS.streams[s.fd] = stream;
      }
      stream.shared = s.shared;
    }
  }

  openStdio(FS, s, fd) {
    let stream;
    if (s.end) {
      stream = FS.open('/dev/' + OW_DEV, s.end.canRead() ? O_RDONLY : O_WRONLY);
      stream.owEnd = s.end;
      s.end.ref();
    } else {
      try {
        stream = FS.open(s.path, s.flags & ~(O_CREAT | O_TRUNC | O_EXCL));
        if (s.shared && FS.isFile(stream.node.mode)) stream.shared = s.shared;
        else if (s.position && FS.isFile(stream.node.mode)) stream.position = s.position;
      } catch (e) {
        stream = FS.open('/dev/null', fd === 0 ? O_RDONLY : O_WRONLY);
      }
    }
    if (stream.fd !== fd) throw new Error(`stdio ${fd} opened as ${stream.fd}`);
  }

  openEnd(end, flags) {
    const stream = this.FS.open('/dev/' + OW_DEV, flags);
    stream.owEnd = end;
    end.ref();
    return stream.fd;
  }

  // imports of library_ow.js
  async spawn(blob, fds) {
    const fields = decoder.decode(blob).split('\0');
    let i = 0;
    const path = fields[i++];
    const usepath = fields[i++] === '1';
    const cwd = fields[i++];
    const argv = fields.slice(i + 1, i + 1 + +fields[i]);
    i += 1 + argv.length;
    const envList = fields.slice(i + 1, i + 1 + +fields[i]);
    const env = {};
    for (const kv of envList) {
      const j = kv.indexOf('=');
      if (j > 0) env[kv.slice(0, j)] = kv.slice(j + 1);
    }
    const stdio = [];
    for (const fd of fds) {
      const stream = this.FS.getStream(fd);
      if (!stream) return 'EBADF';
      stdio.push(stdioOfStream(stream));
    }
    return this.kernel.spawn(this, { path, usepath, argv, env, cwd, stdio });
  }

  async fork(snapshot) {
    const stdio = [0, 1, 2].map((fd) => {
      const s = this.FS.getStream(fd);
      return s ? stdioOfStream(s) : { path: '/dev/null', flags: 2, position: 0 };
    });
    const child = new Proc(this.kernel, this, { argv: this.argv, env: this.env, cwd: this.FS.cwd(), stdio });
    child.forkOf = { FS: this.FS, snapshot };
    await this.program.start(child);
    if (this.status === null) return child.pid;
    child.terminate(-9);
    return forever;
  }

  reap(pid) {
    const candidates = [...this.children].filter((c) => pid === -1 || c.pid === pid);
    if (candidates.length === 0) return 'ECHILD';
    const dead = candidates.find((c) => c.status !== null);
    if (!dead) return null;
    this.children.delete(dead);
    this.kernel.procs.delete(dead.pid);
    return { pid: dead.pid, code: dead.status };
  }

  async waitChild(pid) {
    await this.kernel.waitChange(this, -1);
  }

  wouldBlock(fd, events) {
    const s = this.FS.getStream(fd);
    if (!s || !s.owEnd || (s.flags & O_NONBLOCK)) return false;
    return (events & POLLIN) !== 0 && s.owEnd.readBlocks();
  }

  ready(fd, events) {
    const s = this.FS.getStream(fd);
    if (!s) return true;
    if (!s.owEnd) return true;
    return (s.owEnd.pollMask() & (events | POLLHUP)) !== 0;
  }

  async waitFds(list, timeout) {
    if (list.some(([fd, ev]) => this.ready(fd, ev))) return true;
    return this.kernel.waitChange(this, timeout);
  }

  pipe(flags) {
    const p = new Pipe(this.kernel);
    const nb = flags & O_NONBLOCK;
    return [this.openEnd(new PipeReadEnd(p), O_RDONLY | nb), this.openEnd(new PipeWriteEnd(p), O_WRONLY | nb)];
  }

  kill(pid, sig) {
    const p = this.kernel.procs.get(pid);
    if (!p) return 'ESRCH';
    if (sig !== 0) p.signal(sig);
    return 0;
  }

  // a handled signal waits for the process to poll; a second one while it waits kills it
  signal(sig) {
    if (this.status !== null) return;
    if (sig === 9 || !this.handled.has(sig) || this.pendingSignal) { this.terminate(-sig); return; }
    this.pendingSignal = sig;
    this.kernel.changed();
  }

  setHandled(sig, handled) {
    if (handled) this.handled.add(sig); else this.handled.delete(sig);
  }

  takeSignal() {
    const sig = this.pendingSignal;
    this.pendingSignal = 0;
    return sig;
  }

  congested() {
    const s = this.FS && this.FS.streams;
    return !!s && (!!s[1]?.owEnd?.congested() || !!s[2]?.owEnd?.congested());
  }

  shouldYield() {
    return this.pendingSignal !== 0 || performance.now() - this.lastYield >= YIELD_MS || this.congested();
  }

  async yield() {
    await this.kernel.waitChange(this, 0);
    while (this.status === null && this.pendingSignal === 0 && this.congested()) await this.kernel.waitChange(this, 100);
    this.lastYield = performance.now();
  }

  // the end of the process
  terminate(code) {
    if (this.status !== null) return;
    this.status = code;
    if (this.FS) {
      for (const s of this.FS.streams) if (s && s.owEnd) { const e = s.owEnd; s.owEnd = null; e.unref(); }
    }
    for (const s of this.stdio) if (s.end) s.end.unref();
    for (const w of this.waiters) w.reject(new Error('killed'));
    this.waiters.clear();
    for (const c of this.children) c.parent = null;
    if (!this.parent) this.kernel.procs.delete(this.pid);
    this.resolveDone(code);
    this.kernel.changed();
    this.kernel.onExit?.(this);
  }
}

const forever = new Promise(() => {});

const textHead = (bytes) => decoder.decode(bytes.subarray(0, Math.min(bytes.length, 256)));

export class Kernel {
  // rootFS: the emscripten FS holding the shared directories
  constructor({ rootFS, shared = ['/opam', '/work', '/tmp', '/home', '/bin', '/usr'], ocamlrun }) {
    this.rootFS = rootFS;
    this.shared = shared;
    this.procs = new Map();
    this.nextPid = 100;
    this.programs = new Map(); // absolute path -> program
    this.ocamlrun = ocamlrun;
    this.generation = 0;
    this.wakeups = new Set();
    this.memoryLimit = Infinity;
  }

  heapTotal() {
    let n = 0;
    for (const p of this.procs.values()) if (p.status === null && p.memory) n += p.memory.buffer.byteLength;
    return n;
  }

  changed() {
    this.generation++;
    const ws = [...this.wakeups];
    this.wakeups.clear();
    for (const w of ws) w();
  }

  // resolves true when something changed, false on timeout; never settles once proc is killed
  async waitChange(proc, timeout) {
    const changed = await new Promise((resolve, reject) => {
      let timer = null;
      const w = { reject };
      const wake = () => {
        if (timer) clearTimeout(timer);
        proc.waiters.delete(w);
        resolve(true);
      };
      w.reject = (e) => { if (timer) clearTimeout(timer); this.wakeups.delete(wake); reject(e); };
      proc.waiters.add(w);
      this.wakeups.add(wake);
      if (timeout >= 0) {
        timer = setTimeout(() => {
          this.wakeups.delete(wake);
          proc.waiters.delete(w);
          resolve(false);
        }, timeout);
      }
    });
    return proc.status === null ? changed : forever;
  }

  register(path, program) {
    this.programs.set(path, program);
    const FS = this.rootFS;
    const dir = path.slice(0, path.lastIndexOf('/')) || '/';
    try { FS.mkdirTree(dir); } catch (e) {}
    try { FS.stat(path); } catch (e) { FS.writeFile(path, '#!/ow' + path + '\n'); FS.chmod(path, 0o755); }
  }

  isFile(path) {
    try { return this.rootFS.isFile(this.rootFS.stat(path).mode); } catch (e) { return false; }
  }

  readHeadTail(path) {
    const FS = this.rootFS;
    const s = FS.open(path, O_RDONLY);
    try {
      const size = FS.stat(path).size;
      const head = new Uint8Array(Math.min(256, size));
      FS.read(s, head, 0, head.length, 0);
      const tail = new Uint8Array(Math.min(16, size));
      FS.read(s, tail, 0, tail.length, size - tail.length);
      return { head, tail };
    } finally {
      FS.close(s);
    }
  }

  // [program, argv] for an executable path
  resolve(path, usepath, env, cwd, argv, depth = 0) {
    const abs = (p) => (p.startsWith('/') ? p : (cwd.endsWith('/') ? cwd : cwd + '/') + p);
    let candidates;
    if (path.includes('/') || !usepath) candidates = [abs(path)];
    else candidates = (env.PATH || '/opam/bin:/bin:/usr/bin').split(':').filter(Boolean).map((d) => abs(d + '/' + path));
    for (const c of candidates) {
      const p = normalize(c);
      if (this.programs.has(p)) return [this.programs.get(p), [argv[0] ?? p, ...argv.slice(1)], p];
      if (!this.isFile(p)) continue;
      if (depth > 4) return 'ELOOP';
      const { head, tail } = this.readHeadTail(p);
      if (decoder.decode(tail.subarray(-12)).startsWith('Caml1999X')) return [this.ocamlrun, ['ocamlrun', p, ...argv.slice(1)], p];
      if (head[0] === 0x23 && head[1] === 0x21) {
        const line = textHead(head).split('\n')[0].slice(2).trim();
        const parts = line.split(/\s+/);
        let interp = parts[0];
        let rest = parts.slice(1);
        if (interp.endsWith('/env') && rest.length) { interp = rest[0]; rest = rest.slice(1); }
        if (interp.startsWith('/ow/')) return [this.programs.get(interp.slice(3)) ?? null, argv, p];
        if (interp.endsWith('ocamlrun')) return [this.ocamlrun, ['ocamlrun', ...rest, p, ...argv.slice(1)], p];
        const r = this.resolve(interp, !interp.includes('/'), env, cwd, [interp, ...rest, p, ...argv.slice(1)], depth + 1);
        return r;
      }
      if (head[0] === 0 && head[1] === 0x61 && head[2] === 0x73 && head[3] === 0x6d) {
        const chost = this.programs.get('/usr/lib/ow/chost');
        return chost ? [chost, ['chost', p, argv[0] ?? p, ...argv.slice(1)], p] : 'ENOEXEC';
      }
      const sh = this.programs.get('/bin/sh');
      if (sh) return [sh, ['sh', p, ...argv.slice(1)], p];
      return 'ENOEXEC';
    }
    return 'ENOENT';
  }

  // starts a process, returns its pid (or an errno name)
  async spawn(parent, { path, usepath, argv, env, cwd, stdio }) {
    const r = this.resolve(path, usepath, env, cwd, argv);
    if (typeof r === 'string') return r;
    const [program, args] = r;
    if (!program) return 'ENOENT';
    const proc = new Proc(this, parent, { argv: args, env, cwd, stdio });
    await program.start(proc);
    if (!parent || parent.status === null) return proc.pid;
    proc.terminate(-9);
    return forever;
  }

  // a process started by the page; stdio: ends (SinkEnd, SourceEnd...)
  async run(argv, { env = {}, cwd = '/', stdin, stdout, stderr } = {}) {
    const dnull = { path: '/dev/null', flags: 2, position: 0 };
    const io = [stdin, stdout, stderr].map((e) => (e ? { end: e } : dnull));
    const r = this.resolve(argv[0], true, env, cwd, argv);
    if (typeof r === 'string') throw new Error(`${argv[0]}: ${r}`);
    const [program, args] = r;
    const proc = new Proc(this, null, { argv: args, env, cwd, stdio: io });
    await program.start(proc);
    return proc;
  }
}

function errorText(e) {
  if (e && e.message) return e.message;
  if (e && e.code) return e.code;
  if (e && e.errno !== undefined) return `errno ${e.errno}`;
  return String(e);
}

function normalize(p) {
  const out = [];
  for (const s of p.split('/')) {
    if (s === '' || s === '.') continue;
    if (s === '..') out.pop();
    else out.push(s);
  }
  return '/' + out.join('/');
}

// an emscripten program built with pre.js and library_ow.js
export class EmscriptenProgram {
  constructor(factory, wasmModule, { generic = false } = {}) {
    this.factory = factory;
    this.wasmModule = wasmModule;
    this.generic = generic;
  }

  async start(proc) {
    const wasmModule = this.wasmModule;
    const stderr = (s) => {
      const e = proc.stdio[2] && proc.stdio[2].end;
      if (e && e.canWrite()) try { e.write(encoder.encode(s + '\n')); } catch (_) {}
    };
    const opts = {
      owProc: proc,
      owGeneric: this.generic,
      noInitialRun: true,
      thisProgram: proc.argv[0],
      instantiateWasm(imports, receive) {
        const resize = imports.env.emscripten_resize_heap;
        imports.env.emscripten_resize_heap = (size) => {
          const k = proc.kernel;
          if (k.heapTotal() - proc.memory.buffer.byteLength + Number(size) <= k.memoryLimit) return resize(size);
          if (!proc.overLimit) stderr(`ocaml-playground: out of memory, the programs running may use ${Math.round(k.memoryLimit / 2 ** 20)} MB in all`);
          proc.overLimit = true;
          return false;
        };
        WebAssembly.instantiate(wasmModule, imports).then((inst) => {
          proc.memory = inst.exports.memory;
          receive(inst, wasmModule);
        });
        return {};
      },
      quit: (status, toThrow) => { throw toThrow; },
      onExit: (code) => proc.terminate(code),
      print: stderr,
      printErr: stderr,
    };
    proc.program = this;
    const M = await this.factory(opts);
    let running;
    if (proc.forkOf) {
      const { snapshot } = proc.forkOf;
      proc.forkOf = null;
      running = M.owFork.resume(snapshot);
    } else {
      running = M.callMain(proc.argv.slice(1));
      if (!(running instanceof Promise)) running = (M.owFork && M.owFork.whenDone()) || Promise.resolve(running);
    }
    running.then(
      (code) => proc.terminate(code | 0),
      (e) => {
        if (proc.status === null) {
          stderr(String(e && e.stack ? e.stack : e));
          proc.terminate(e && e.name === 'ExitStatus' ? e.status : 134);
        }
      },
    );
  }
}

// a program written in JavaScript: run(ctx) returns the exit code
export class JsProgram {
  constructor(run) { this.run = run; }
  async start(proc) {
    const k = proc.kernel;
    const io = proc.stdio.map((s) => {
      if (s.end) return s.end;
      return new FileEnd(k.rootFS, s);
    });
    const ctx = {
      argv: proc.argv, env: proc.env, cwd: proc.cwd, kernel: k, proc, fs: k.rootFS,
      write: (fd, data) => {
        const b = typeof data === 'string' ? encoder.encode(data) : data;
        try { io[fd].write(b); } catch (e) {}
      },
      read: async () => {
        for (;;) {
          const b = io[0].canRead() ? io[0].read(65536) : new Uint8Array(0);
          if (b === null) { await k.waitChange(proc, -1); continue; }
          return b.length ? b : null;
        }
      },
      readAll: async () => {
        const chunks = [];
        for (;;) {
          const b = io[0].canRead() ? io[0].read(65536) : new Uint8Array(0);
          if (b === null) { await k.waitChange(proc, -1); continue; }
          if (b.length === 0) break;
          chunks.push(b);
        }
        return concat(chunks);
      },
      spawn: (argv, opts = {}) => k.spawn(proc, {
        path: argv[0], usepath: true, argv, env: opts.env ?? proc.env, cwd: opts.cwd ?? proc.cwd,
        stdio: opts.stdio ?? proc.stdio,
      }),
      wait: async (pid) => {
        for (;;) {
          const r = proc.reap(pid);
          if (r === 'ECHILD') return 127;
          if (r) return r.code;
          await k.waitChange(proc, -1);
        }
      },
    };
    Promise.resolve().then(() => this.run(ctx)).then(
      (code) => { for (const e of io) if (e instanceof FileEnd) e.close(); proc.terminate(code | 0); },
      (e) => { ctx.write(2, `${proc.argv[0]}: ${errorText(e)}\n`); proc.terminate(1); },
    );
  }
}

