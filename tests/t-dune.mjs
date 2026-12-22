import { makeKernel, run } from './node-env.mjs';
const k = await makeKernel();
const FS = k.rootFS;
const files = {
  'dune-project': '(lang dune 3.0)\n',
  'bin/dune': '(executable (name main) (libraries mylib unix))\n',
  'bin/main.ml': 'let () = print_endline (Mylib.Greet.hello "dune in wasm"); Printf.printf "pid %d\\n" (Unix.getpid ())\n',
  'lib/dune': '(library (name mylib))\n(ocamllex lexer)\n',
  'lib/greet.ml': 'let hello s = "hello, " ^ s ^ " " ^ string_of_int (List.length (Lexer.words (Lexing.from_string "a b c")))\n',
  'lib/lexer.mll': 'rule words = parse | [\'a\'-\'z\']+ { let w = Lexing.lexeme lexbuf in w :: words lexbuf } | \' \' { words lexbuf } | eof { [] }\n',
};
for (const [f, c] of Object.entries(files)) { FS.mkdirTree('/work/proj/' + f.split('/').slice(0, -1).join('/')); FS.writeFile('/work/proj/' + f, c); }
let t = Date.now();
console.log(await run(k, ['dune', 'build', '--display', 'short', './bin/main.exe'], { cwd: '/work/proj', env: { DUNE_CACHE: 'disabled' } }), Date.now() - t, 'ms');
console.log(await run(k, ['./_build/default/bin/main.exe'], { cwd: '/work/proj' }));
