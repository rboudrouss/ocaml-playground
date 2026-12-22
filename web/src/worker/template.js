export const template = {
  'hello/dune-project': '(lang dune 3.0)\n',
  'hello/bin/dune': '(executable\n (name main)\n (libraries hello))\n',
  'hello/bin/main.ml': 'let () =\n  print_endline (Hello.greet "world");\n  print_string "Your name? ";\n  match In_channel.input_line stdin with\n  | Some name -> print_endline (Hello.greet name)\n  | None -> ()\n',
  'hello/lib/dune': '(library\n (name hello))\n',
  'hello/lib/hello.ml': 'let greet who = Printf.sprintf "Hello, %s!" who\n',
  'hello/lib/hello.mli': 'val greet : string -> string\n(** [greet who] is a greeting for [who]. *)\n',
};
