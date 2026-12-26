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

let marker = "ow.phrase."

(* the rewriters of #ppx run once on all the phrases: an attribute ow.phrase.N starts the items of phrase N *)
let rewrite_all phrases =
  let items =
    List.concat
      (List.mapi
         (fun i -> function
           | Parsetree.Ptop_def items ->
               Ast_helper.(Str.attribute (Attr.mk (Location.mknoloc (marker ^ string_of_int i)) (PStr []))) :: items
           | Ptop_dir _ -> [])
         phrases)
  in
  let items = Pparse.apply_rewriters_str ~restore:true ~tool_name:"ocaml" items in
  let of_phrase = Array.make (List.length phrases) [] in
  let current = ref 0 in
  List.iter
    (fun (item : Parsetree.structure_item) ->
      match item.pstr_desc with
      | Pstr_attribute { attr_name = { txt; _ }; _ } when String.starts_with ~prefix:marker txt ->
          let n = String.length marker in
          current := int_of_string (String.sub txt n (String.length txt - n))
      | _ -> of_phrase.(!current) <- item :: of_phrase.(!current))
    items;
  List.mapi (fun i -> function Parsetree.Ptop_def _ -> Parsetree.Ptop_def (List.rev of_phrase.(i)) | p -> p) phrases

let run_phrase quiet id (phrase, rewritten) =
  let start, stop = match span phrase with Some s -> s | None -> (Lexing.dummy_pos, Lexing.dummy_pos) in
  if not quiet then emit [ ("t", json_string "start"); ("id", int id); ("line", int start.pos_lnum); ("endLine", int stop.pos_lnum) ];
  let snap = Btype.snapshot () in
  let ok, fields =
    try
      let phrase = match rewritten with Some p -> p | None -> Toploop.preprocess_phrase ppf phrase in
      (Toploop.execute_phrase (not quiet) ppf phrase, [])
    with exn ->
      Btype.backtrack snap;
      (false, report exn)
  in
  let text = take () in
  let fields = if String.starts_with ~prefix:"Interrupted.\n" text then [ ("interrupted", "true") ] else fields in
  if not quiet || not ok then
    emit ([ ("t", json_string "result"); ("id", int id); ("ok", bool ok); ("text", json_string text) ] @ fields);
  ok

let failed fields = emit ([ ("t", json_string "result"); ("id", int (-1)); ("ok", "false"); ("text", json_string (take ())) ] @ fields)

let run quiet source =
  let lexbuf = Lexing.from_string source in
  Location.init lexbuf "//toplevel//";
  Location.input_name := "//toplevel//";
  Location.input_lexbuf := Some lexbuf;
  Location.reset ();
  (match List.filter (fun p -> span p <> None) (!Toploop.parse_use_file lexbuf) with
   | phrases -> (
       let has_ppx = List.exists (function Parsetree.Ptop_dir { pdir_name = { txt = "ppx"; _ }; _ } -> true | _ -> false) phrases in
       match if !Clflags.all_ppx = [] || has_ppx then List.map (fun p -> (p, None)) phrases
             else List.map2 (fun p r -> (p, Some r)) phrases (rewrite_all phrases) with
       | phrases ->
           let rec go id = function
             | [] -> ()
             | p :: rest -> if run_phrase quiet id p then go (id + 1) rest
           in
           go 0 phrases
       | exception exn -> failed (report exn))
   | exception exn -> failed (report exn));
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
