(* The REPL of the page: a toplevel reading requests on stdin ("run N" or "quiet N"
   then N bytes of OCaml) and answering with messages between \001 bytes, the
   output of the evaluated code in between. *)

let mark = "\001"

let json_string s =
  let b = Buffer.create (String.length s + 2) in
  Buffer.add_char b '"';
  String.iter
    (function
      | '"' -> Buffer.add_string b "\\\""
      | '\\' -> Buffer.add_string b "\\\\"
      | '\n' -> Buffer.add_string b "\\n"
      | c when Char.code c < 0x20 -> Buffer.add_string b (Printf.sprintf "\\u%04x" (Char.code c))
      | c -> Buffer.add_char b c)
    s;
  Buffer.add_char b '"';
  Buffer.contents b

let emit fields =
  flush stdout;
  flush stderr;
  print_string mark;
  print_string ("{" ^ String.concat "," (List.map (fun (k, v) -> json_string k ^ ":" ^ v) fields) ^ "}");
  print_string mark;
  flush stdout

let int n = string_of_int n
let bool b = if b then "true" else "false"

let buf = Buffer.create 1024
let ppf = Format.formatter_of_buffer buf

let take () =
  Format.pp_print_flush ppf ();
  let s = Buffer.contents buf in
  Buffer.clear buf;
  s

let span = function
  | Parsetree.Ptop_def [] -> None
  | Ptop_def (first :: _ as items) ->
      let last = List.nth items (List.length items - 1) in
      Some (first.pstr_loc.loc_start, last.pstr_loc.loc_end)
  | Ptop_dir d -> Some (d.pdir_loc.loc_start, d.pdir_loc.loc_end)

let loc_fields prefix (loc : Location.t) =
  let p = loc.loc_start and q = loc.loc_end in
  [ (prefix ^ "line", int p.pos_lnum); (prefix ^ "col", int (p.pos_cnum - p.pos_bol));
    (prefix ^ "endLine", int q.pos_lnum); (prefix ^ "endCol", int (q.pos_cnum - q.pos_bol)) ]

let error_fields exn =
  match Location.error_of_exn exn with
  | Some (`Ok e) -> loc_fields "error_" e.main.loc
  | _ -> []

let report exn =
  match exn with
  | Sys.Break -> Format.fprintf ppf "Interrupted.@."; [ ("interrupted", "true") ]
  | exn ->
      let fields = error_fields exn in
      Location.report_exception ppf exn;
      fields

let run_phrase quiet id phrase =
  let start, stop = match span phrase with Some s -> s | None -> (Lexing.dummy_pos, Lexing.dummy_pos) in
  if not quiet then emit [ ("t", json_string "start"); ("id", int id); ("line", int start.pos_lnum); ("endLine", int stop.pos_lnum) ];
  let snap = Btype.snapshot () in
  let ok, fields =
    try
      let phrase = Toploop.preprocess_phrase ppf phrase in
      (Toploop.execute_phrase (not quiet) ppf phrase, [])
    with exn ->
      Btype.backtrack snap;
      (false, report exn)
  in
  let text = take () in
  let fields = if text = "Interrupted.\n" then [ ("interrupted", "true") ] else fields in
  if not quiet || not ok then
    emit ([ ("t", json_string "result"); ("id", int id); ("ok", bool ok); ("text", json_string text) ] @ fields);
  ok

let run quiet source =
  let lexbuf = Lexing.from_string source in
  Location.init lexbuf "//toplevel//";
  Location.input_name := "//toplevel//";
  Location.input_lexbuf := Some lexbuf;
  Location.reset ();
  (match !Toploop.parse_use_file lexbuf with
   | phrases ->
       let rec go id = function
         | [] -> ()
         | p :: rest -> if run_phrase quiet id p then go (id + 1) rest
       in
       go 0 (List.filter (fun p -> span p <> None) phrases)
   | exception exn ->
       let fields = report exn in
       emit ([ ("t", json_string "result"); ("id", int (-1)); ("ok", "false"); ("text", json_string (take ())) ] @ fields));
  emit [ ("t", json_string "done") ]

let rec serve () =
  match input_line stdin with
  | exception End_of_file -> ()
  | exception Sys.Break -> serve ()
  | header ->
      (match String.split_on_char ' ' (String.trim header) with
       | [ kind; n ] -> (
           match really_input_string stdin (int_of_string n) with
           | source -> (try run (kind = "quiet") source with Sys.Break -> emit [ ("t", json_string "done") ])
           | exception Sys.Break -> ())
       | _ -> ());
      serve ()

let () =
  Clflags.debug := true;
  Compmisc.read_clflags_from_env ();
  if not (Toploop.prepare Format.err_formatter ()) then exit 2;
  Compmisc.init_path ();
  Format.pp_set_margin ppf 78;
  Location.formatter_for_warnings := ppf;
  Toploop.add_directive "require" (Directive_string ignore)
    { section = "Loading code"; doc = "Libraries are added with the REPL's Libraries bar, which installs them." };
  Sys.catch_break true;
  emit [ ("t", json_string "ready") ];
  serve ()
