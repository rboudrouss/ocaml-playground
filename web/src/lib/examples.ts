import { template } from "../worker/template.js";

export type Example = {
  name: string;
  title: string;
  description: string;
  main: string;
  pkg?: string[];
  files: Record<string, string>;
};

const project = "(lang dune 3.0)\n";

export const examples: Example[] = [
  {
    name: "hello",
    title: "Hello",
    description: "A dune project with a library and an executable that reads standard input.",
    main: "bin/main.ml",
    files: Object.fromEntries(Object.entries(template as Record<string, string>).map(([p, s]) => [p.replace(/^hello\//, ""), s])),
  },
  {
    name: "effects",
    title: "Effect handlers",
    description: "OCaml 5 effects: a generator built from an iterator.",
    main: "main.ml",
    files: {
      "dune-project": project,
      dune: "(executable\n (name main))\n",
      "main.ml": `open Effect
open Effect.Deep

type _ Effect.t += Yield : int -> unit Effect.t

let to_seq iter =
  let next () =
    match_with iter ()
      { retc = (fun () -> Seq.Nil);
        exnc = raise;
        effc = (fun (type a) (e : a Effect.t) ->
          match e with
          | Yield x -> Some (fun (k : (a, _) continuation) -> Seq.Cons (x, fun () -> continue k ()))
          | _ -> None) }
  in
  next

let squares () = for i = 1 to 10 do perform (Yield (i * i)) done

let () =
  to_seq squares
  |> Seq.take_while (fun x -> x < 50)
  |> Seq.iter (Printf.printf "%d\\n")
`,
    },
  },
  {
    name: "cstubs",
    title: "C stubs",
    description: "A library with C code compiled in the page by clang.",
    main: "bin/main.ml",
    files: {
      "dune-project": project,
      "lib/dune": "(library\n (name stubs)\n (foreign_stubs\n  (language c)\n  (names gcd)))\n",
      "lib/gcd.c": `#include <caml/mlvalues.h>

value stubs_gcd(value a, value b) {
  long x = Long_val(a), y = Long_val(b);
  while (y != 0) {
    long t = x % y;
    x = y;
    y = t;
  }
  return Val_long(x);
}
`,
      "lib/stubs.ml": 'external gcd : int -> int -> int = "stubs_gcd"\n',
      "bin/dune": "(executable\n (name main)\n (libraries stubs))\n",
      "bin/main.ml": 'let () = Printf.printf "gcd 1071 462 = %d\\n" (Stubs.gcd 1071 462)\n',
    },
  },
  {
    name: "json",
    title: "JSON with yojson",
    description: "Uses a package from opam, installed when the example opens.",
    main: "bin/main.ml",
    pkg: ["yojson"],
    files: {
      "dune-project": project,
      "bin/dune": "(executable\n (name main)\n (libraries yojson))\n",
      "bin/main.ml": `let () =
  let json = Yojson.Safe.from_string {|{"name": "camel", "humps": 2}|} in
  let humps = Yojson.Safe.Util.(json |> member "humps" |> to_int) in
  Printf.printf "%s\\nhumps: %d\\n" (Yojson.Safe.pretty_to_string json) humps
`,
    },
  },
];
