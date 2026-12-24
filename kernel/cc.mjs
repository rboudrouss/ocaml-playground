// cc, gcc: a gcc-style driver over the kernel's clang and wasm-ld.  Objects are
// PIC for the target of the cc image (TARGET_FILE: wasm64 or wasm32), libraries and
// executables are side modules: the C library is the one of the program loading them
// (ocamlrun, or chost for executables), whose wrapped functions (getpid, waitpid...)
// runtime/pre.js puts under their names.

import { JsProgram } from './kernel.mjs';

export const SYSROOT = '/usr/lib/emscripten/sysroot';
export const RESOURCE_DIR = '/usr/lib/clang/23';
export const LLVM_BIN = '/usr/lib/llvm/bin';
export const TARGET_FILE = '/usr/lib/emscripten/target';
const SYSTEM_LIBS = new Set(['c', 'm', 'dl', 'rt', 'pthread', 'util', 'zstd', 'gcc', 'gcc_s', 'atomic']);
const WASM_M_FLAGS = /^-m(llvm|simd128|bulk-memory|nontrapping-fptoint|sign-ext|multivalue|reference-types|exception-handling|mutable-globals|tail-call|extended-const)$/;

function target(ctx) {
  try { return ctx.fs.readFile(TARGET_FILE, { encoding: 'utf8' }).trim(); } catch (e) { return 'wasm64'; }
}

const compileFlags = (ctx) => [
  '-target', `${target(ctx)}-unknown-emscripten`, `--sysroot=${SYSROOT}`, '-resource-dir', RESOURCE_DIR,
  '-Xclang', '-iwithsysroot/include/fakesdl', '-Xclang', '-iwithsysroot/include/compat',
  '-fPIC', '-fvisibility=default', '-fwasm-exceptions',
  '-mllvm', '-combiner-global-alias-analysis=false', '-mllvm', '-wasm-enable-sjlj',
  '-mllvm', '-wasm-use-legacy-eh', '-mllvm', '-disable-lsr',
];

const linkFlags = (ctx) => [
  ...(target(ctx) === 'wasm64' ? ['-mwasm64'] : []), '-Bdynamic', '--strip-debug', '-shared', '--no-stack-first', '--extra-features=extended-const',
  '--unresolved-symbols=import-dynamic', '--export=__wasm_call_ctors', '--export-if-defined=main',
  '--export-if-defined=__main_argc_argv', '--export-if-defined=__original_main',
];

const isSource = (a) => /\.(c|i|s|S|cc|cpp|cxx|C)$/.test(a);

// the flags of a host compiler that clang refuses or that make no sense for wasm
function dropped(a) {
  if (a === '-pthread' || a === '-pthreads' || a === '-fno-plt' || a === '-rdynamic') return true;
  if (/^-f(cf-protection|stack-clash-protection|stack-protector)/.test(a)) return true;
  if (a.startsWith('-m') && !WASM_M_FLAGS.test(a)) return true;
  return false;
}

function findLib(ctx, dirs, name) {
  for (const d of dirs) {
    for (const f of [`${d}/lib${name}.a`, `${d}/lib${name}.so`]) {
      try { if (ctx.fs.isFile(ctx.fs.stat(f).mode)) return f; } catch (e) {}
    }
  }
  return null;
}

async function run(ctx, argv) {
  const pid = await ctx.spawn(argv);
  if (typeof pid === 'string') { ctx.write(2, `${argv[0]}: ${pid}\n`); return 127; }
  return ctx.wait(pid);
}

const abs = (ctx, p) => (p.startsWith('/') ? p : (ctx.cwd.endsWith('/') ? ctx.cwd : ctx.cwd + '/') + p);

export async function cc(ctx) {
  const args = ctx.argv.slice(1);
  const clang = `${LLVM_BIN}/clang`;
  if (args.length === 0) { ctx.write(2, 'cc: no input files\n'); return 1; }
  if (args.some((a) => a === '--version' || a === '-v' && args.length === 1 || a.startsWith('-print-') || a.startsWith('-dump')))
    return run(ctx, [clang, ...compileFlags(ctx), ...args]);
  const compiling = args.some((a) => a === '-c' || a === '-E' || a === '-S' || a === '-M' || a === '-MM' || a === '-fsyntax-only');
  const kept = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-mllvm') { kept.push(a, args[++i]); continue; }
    if (dropped(a)) continue;
    kept.push(a);
  }
  if (compiling) return run(ctx, [clang, ...compileFlags(ctx), ...kept]);

  // link: sources compiled first, then wasm-ld
  const out = [];
  const inputs = [];
  const dirs = [];
  const libs = [];
  const sources = [];
  const cflags = [];
  let output = 'a.out';
  for (let i = 0; i < kept.length; i++) {
    const a = kept[i];
    if (a === '-o') output = kept[++i];
    else if (a.startsWith('-L')) dirs.push(abs(ctx, a.length > 2 ? a.slice(2) : kept[++i]));
    else if (a.startsWith('-l')) libs.push(a.length > 2 ? a.slice(2) : kept[++i]);
    else if (a === '-shared' || a.startsWith('-Wl,') || a === '-static' || a === '-s') continue;
    else if (a === '-Xlinker') i++;
    else if (/^-[ID]/.test(a) && a.length === 2) cflags.push(a, kept[++i]);
    else if (a.startsWith('-')) cflags.push(a);
    else if (isSource(a)) sources.push(a);
    else inputs.push(a);
  }
  for (const s of sources) {
    const obj = `/tmp/cc-${ctx.proc.pid}-${out.length}.o`;
    const code = await run(ctx, [clang, ...compileFlags(ctx), ...cflags, '-c', s, '-o', obj]);
    if (code) return code;
    out.push(obj);
  }
  for (const l of libs) {
    const f = findLib(ctx, [...dirs, `${SYSROOT}/lib`], l);
    if (f && f.endsWith('.a')) inputs.push(f);
    else if (!f && !SYSTEM_LIBS.has(l)) { ctx.write(2, `cc: cannot find -l${l}\n`); return 1; }
  }
  const code = await run(ctx, [`${LLVM_BIN}/wasm-ld`, ...linkFlags(ctx), ...out, ...inputs, '-o', output]);
  for (const o of out) try { ctx.fs.unlink(o); } catch (e) {}
  if (code === 0) try { ctx.fs.chmod(abs(ctx, output), 0o755); } catch (e) {}
  return code;
}

const CPP_OPTIONS_WITH_VALUE = new Set(['-I', '-D', '-U', '-include', '-imacros', '-isystem', '-idirafter', '-iquote', '-x', '-MF', '-MT', '-MQ', '-o']);

// cpp [options] [infile [outfile]]
export async function cpp(ctx) {
  const options = [];
  const files = [];
  const args = ctx.argv.slice(1);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (CPP_OPTIONS_WITH_VALUE.has(a)) options.push(a, args[++i]);
    else if (a === '-' || !a.startsWith('-')) files.push(a);
    else if (!dropped(a)) options.push(a);
  }
  const [input = '-', output] = files;
  const language = options.includes('-x') ? [] : ['-x', 'c'];
  return run(ctx, [`${LLVM_BIN}/clang`, ...compileFlags(ctx), '-E', ...language, ...options, input, ...(output ? ['-o', output] : [])]);
}

export function installCc(kernel) {
  const p = new JsProgram(cc);
  for (const n of ['cc', 'gcc', 'c99', 'clang']) {
    kernel.register('/bin/' + n, p);
    kernel.register('/usr/bin/' + n, p);
  }
  const pp = new JsProgram(cpp);
  kernel.register('/bin/cpp', pp);
  kernel.register('/usr/bin/cpp', pp);
}
