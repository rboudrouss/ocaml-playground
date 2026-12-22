import { makeKernel, addDune, copyIn, run, prefix } from './node-env.mjs';
const k = await makeKernel();
await addDune(k, new URL('../dune-wasm/out', import.meta.url).pathname);
const FS = k.rootFS;
copyIn(FS, prefix + '/lib/ocaml', '/opam/lib/ocaml', (p) => !p.includes('compiler-libs') && !/\.(a|cmx|cmxa|ml|cmt|cmti|o)$/.test(p));
for (const t of ['ocamlc', 'ocamldep', 'ocamllex', 'ocamlobjinfo']) copyIn(FS, `${prefix}/bin/${t}.byte`, `/opam/bin/${t}`);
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
