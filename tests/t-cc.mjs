// C in the kernel: clang and wasm-ld, a C program, OCaml stubs with ocamlc/ocamlmklib and with dune
import { makeKernel, run, writeTree } from './node-env.mjs';

const k = await makeKernel();
let failed = 0;
async function step(cmd, expect) {
  const t = Date.now();
  const r = await run(k, ['sh', '-c', cmd]);
  const ok = r.code === 0 && (!expect || r.out.includes(expect));
  if (!ok) failed++;
  console.log(`${ok ? 'ok' : 'FAIL'} ${((Date.now() - t) / 1000).toFixed(1)} s: ${cmd}`);
  if (!ok) console.log(r.code, r.out, r.err);
}

writeTree(k.rootFS, '/work/c', {
  'hello.c': '#include <stdio.h>\n#include <math.h>\nint main(int argc, char **argv) { printf("hello %s %.3f\\n", argc > 1 ? argv[1] : "?", sqrt(2.0)); return 0; }\n',
  'stubs.c': `#include <string.h>
#include <caml/mlvalues.h>
#include <caml/alloc.h>
#include <caml/memory.h>
value add_c(value a, value b) { return Val_long(Long_val(a) + Long_val(b)); }
value rev_c(value s) {
  CAMLparam1(s);
  CAMLlocal1(r);
  size_t n = caml_string_length(s);
  r = caml_alloc_string(n);
  for (size_t i = 0; i < n; i++) Bytes_val(r)[i] = String_val(s)[n - 1 - i];
  CAMLreturn(r);
}
`,
  'prog.ml': 'external add : int -> int -> int = "add_c"\nexternal rev : string -> string = "rev_c"\nlet () = Printf.printf "%d %s\\n" (add 40 2) (rev "olleh")\n',
});
writeTree(k.rootFS, '/work/d', {
  'dune-project': '(lang dune 3.0)\n',
  'lib/dune': '(library (name cstubs) (foreign_stubs (language c) (names stubs)))\n',
  'lib/stubs.c': '#include <caml/mlvalues.h>\nvalue twice_c(value x) { return Val_long(2 * Long_val(x)); }\n',
  'lib/cstubs.ml': 'external twice : int -> int = "twice_c"\n',
  'bin/dune': '(executable (name main) (libraries cstubs))\n',
  'bin/main.ml': 'let () = Printf.printf "twice %d\\n" (Cstubs.twice 21)\n',
});

await step('cd /work/c && cc -O2 -c hello.c && cc hello.o -o hello && ./hello world', 'hello world 1.414');
await step('cd /work/c && cc hello.c -o hello2 -lm && ./hello2', 'hello ?');
await step('cd /work/c && ocamlc -c stubs.c && ocamlmklib -o mystubs stubs.o && ls dllmystubs.so libmystubs.a');
await step('cd /work/c && ocamlc -o prog.bc -dllib -lmystubs prog.ml && CAML_LD_LIBRARY_PATH=. ocamlrun prog.bc', '42 hello');
await step('cd /work/c && printf "#define N 4\\nint a[N];\\n" > t.idl && cpp t.idl', 'int a[4];');
await step('cd /work/c && echo "#ifdef X\nyes\n#endif" | cpp -DX', 'yes');
await step('cd /work/d && dune build ./bin/main.exe 2>&1 && dune exec ./bin/main.exe', 'twice 42');
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
