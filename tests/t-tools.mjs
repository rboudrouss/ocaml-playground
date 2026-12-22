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
writeTree(k.rootFS, '/work/s', { 'v.txt': 'version 1.9.8\nname x\n' });
for (const cmd of [
  'sed -ib -e s/1.9.8/1.9.9/ v.txt && cat v.txt && ls',
  'printf "a 1\\nb 2\\nc 3\\n" | awk \'{ s += $2 } END { print NR, s }\'',
  'echo hello world | sed -n "s/\\(hello\\) \\(.*\\)/\\2 \\1/p"',
  'awk -F: \'{ print $1 }\' /work/s/v.txt | sed 1q',
]) {
  const r = await run(k, ['sh', '-c', cmd], { cwd: '/work/s' });
  console.log('$', cmd, '->', r.code, r.out + r.err);
}
for (const cmd of [
  'printf "b:2\\na:1\\nb:2\\n" | sort -u | cut -d: -f2 | tr "\\n" " "; echo',
  'expr 3 + 4; seq 3 | tac | head -n 2 | wc -l; echo HeLLo | tr "[:upper:]" "[:lower:]"',
  'echo abc | tee /tmp/t1 | od -c | head -1; sha256sum /tmp/t1 | cut -c1-16; nproc; id -u',
]) {
  const r = await run(k, ['sh', '-c', cmd], { cwd: '/work' });
  console.log('$', cmd, '->', r.code, r.out + r.err);
}
for (const cmd of [
  'cd /work/s && grep -n name v.txt; grep -c x v.txt; echo a | egrep "a|b"',
  'cd /work && find s -name "*.txt" | sort; find s -name v.txt -exec cat {} +; find s -type f | xargs wc -l | tail -1',
  'cd /tmp && printf "a\\nb\\n" > d1 && printf "a\\nc\\n" > d2; diff -u d1 d2 | tail -2; cmp d1 d1 && echo same',
]) {
  const r = await run(k, ['sh', '-c', cmd], { cwd: '/work' });
  console.log('$', cmd, '->', r.code, r.out + r.err);
}
