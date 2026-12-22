import { makeKernel, writeTree, run } from './node-env.mjs';

const k = await makeKernel();
writeTree(k.rootFS, '/work/y', {
  'calc.mly': '%token <int> INT\n%token PLUS EOF\n%left PLUS\n%start main\n%type <int> main\n%%\nmain: e EOF { $1 }\ne: INT { $1 } | e PLUS e { $1 + $3 }\n',
  'main.ml': 'let () = let l = ref [Calc.INT 1; Calc.PLUS; Calc.INT 41; Calc.EOF] in\n  print_int (Calc.main (fun _ -> match !l with t :: r -> l := r; t | [] -> Calc.EOF) (Lexing.from_string ""))\n',
});
const show = async (argv) => { const r = await run(k, argv, { cwd: '/work/y' }); console.log('$', argv.join(' '), '->', r.code, r.out + r.err); return r; };
await show(['ocamlyacc', '-v', 'calc.mly']);
await show(['ls']);
await show(['ocamlc', '-o', 'calc.exe', 'calc.mli', 'calc.ml', 'main.ml']);
await show(['./calc.exe']);
writeTree(k.rootFS, '/work/m', {
  'Makefile': 'V := $(shell ocamlc -version)\nall: hello.byte\n\t@echo built with $(V)\n\t./hello.byte\nhello.byte: hello.ml\n\tocamlc -o $@ $<\n.PHONY: all clean\nclean:\n\trm -f hello.byte *.cm*\n',
  'hello.ml': 'print_endline "hello from make"\n',
});
for (const argv of [['make'], ['make'], ['make', 'clean'], ['make', '-j1', 'PREFIX=/opam', 'hello.byte']]) {
  const r = await run(k, argv, { cwd: '/work/m' });
  console.log('$', argv.join(' '), '->', r.code, r.out + r.err);
}
