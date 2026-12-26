import { Kernel, EmscriptenProgram, JsProgram } from './kernel.mjs';
import { installCoreutils } from './coreutils.mjs';
import { installCc } from './cc.mjs';
import { untarInto, gunzip } from './tar.mjs';

// load(name) -> { factory, module: WebAssembly.Module } for ocamlrun and the programs;
// bundles: tar (or tar.gz) images of / to unpack
export const programs = {
  dune: ['/opam/bin/dune'],
  opam: ['/opam/bin/opam'],
  ocamllsp: ['/opam/bin/ocamllsp'],
  ocamlc: ['/opam/bin/ocamlc'],
  ocamldep: ['/opam/bin/ocamldep'],
  ocamllex: ['/opam/bin/ocamllex'],
  ocamlobjinfo: ['/opam/bin/ocamlobjinfo'],
  ocamlyacc: ['/opam/bin/ocamlyacc'],
  repl: ['/usr/lib/ow/repl'],
  make: ['/bin/make', '/usr/bin/make'],
  sed: ['/bin/sed', '/usr/bin/sed'],
  gawk: ['/bin/awk', '/usr/bin/awk', '/bin/gawk', '/usr/bin/gawk'],
  grep: ['/bin/grep', '/usr/bin/grep'],
  diff: ['/bin/diff', '/usr/bin/diff'],
  cmp: ['/bin/cmp', '/usr/bin/cmp'],
  find: ['/bin/find', '/usr/bin/find'],
  xargs: ['/bin/xargs', '/usr/bin/xargs'],
  clang: ['/usr/lib/llvm/bin/clang'],
  lld: ['/usr/lib/llvm/bin/wasm-ld', '/usr/bin/wasm-ld'],
  'llvm-ar': ['/usr/bin/ar', '/bin/ar', '/usr/bin/ranlib', '/bin/ranlib', '/usr/bin/llvm-ar', '/usr/bin/llvm-ranlib'],
  chost: ['/usr/lib/ow/chost'],
  dash: ['/bin/sh', '/usr/bin/sh', '/bin/dash', '/usr/bin/dash', '/bin/bash', '/usr/bin/bash'],
  coreutils: `cat cp mv rm rmdir mkdir ln touch chmod chown chgrp ls dir env basename dirname echo printf test [ true
    false pwd mktemp date install cut expr tee uniq od comm join paste seq yes nl fold expand unexpand tac md5sum
    sha1sum sha256sum sha512sum b2sum cksum sum stat readlink realpath du df id whoami nproc printenv tsort split
    csplit truncate sync fmt pr base64 base32 basenc shuf numfmt factor dd timeout head tail wc sort tr link unlink
    logname arch mkfifo nice nohup env tty`
    .split(/\s+/).flatMap((n) => ['/bin/' + n, '/usr/bin/' + n]),
};

export async function boot({ load, bundles = [] }) {
  const ocamlrun = await load('ocamlrun');
  const root = await ocamlrun.factory({
    noInitialRun: true,
    instantiateWasm(imports, receive) {
      WebAssembly.instantiate(ocamlrun.module, imports).then((i) => receive(i, ocamlrun.module));
      return {};
    },
  });
  const FS = root.FS;
  const k = new Kernel({ rootFS: FS, ocamlrun: new EmscriptenProgram(ocamlrun.factory, ocamlrun.module, { generic: true }) });
  for (const d of k.shared) try { FS.mkdirTree(d); } catch (e) {}
  for (const path of ['/opam/bin/ocamlrun', '/usr/bin/ocamlrun']) k.register(path, k.ocamlrun);
  installCoreutils(k);
  installCc(k);
  for (const b of bundles) {
    const bytes = b[0] === 0x1f && b[1] === 0x8b ? await gunzip(b) : b;
    untarInto(FS, bytes);
  }
  for (const [name, paths] of Object.entries(programs)) {
    const p = new LazyProgram(() => load(name));
    for (const path of paths) k.register(path, p);
  }
  for (const [name, flag] of [['egrep', '-E'], ['fgrep', '-F']]) {
    const p = new JsProgram(async (ctx) => {
      const pid = await ctx.spawn(['grep', flag, ...ctx.argv.slice(1)]);
      return typeof pid === 'string' ? 127 : ctx.wait(pid);
    });
    k.register('/bin/' + name, p);
    k.register('/usr/bin/' + name, p);
  }
  return k;
}

// an emscripten program loaded when it first runs
export class LazyProgram {
  constructor(load) {
    this.load = load;
    this.program = null;
  }

  async start(proc) {
    if (!this.program) this.program = this.load().then((p) => new EmscriptenProgram(p.factory, p.module));
    return (await this.program).start(proc);
  }
}

export const defaultEnv = {
  PATH: '/opam/bin:/bin:/usr/bin',
  OCAMLLIB: '/opam/lib/ocaml',
  OCAML_TOPLEVEL_PATH: '/opam/lib/toplevel',
  OPAM_SWITCH_PREFIX: '/opam',
  HOME: '/home',
  TMPDIR: '/tmp',
  OCAML_EMCC_STUBLIBS: '/opam/lib/ow-stublibs:/opam/lib/stublibs:/opam/lib/ocaml/stublibs',
  CAML_LD_LIBRARY_PATH: '/opam/lib/stublibs:/opam/lib/ocaml/stublibs',
  LWT_ASYNC_METHOD: 'none',
  OUNIT_RUNNER: 'sequential',
};
