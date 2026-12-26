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

let flush_evaluated_formats = ref ignore

let emit fields =
  (try !flush_evaluated_formats () with _ -> ());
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

(* The units of the standard library the evaluated code shares with this program, for their state
   and their exceptions. The others are loaded as bytecode: an effect does not go through a
   compiled function. *)
let shared_units =
  [ "CamlinternalFormatBasics"; "CamlinternalMod"; "Stdlib"; "Stdlib__Atomic"; "Stdlib__Callback"; "Stdlib__Domain";
    "Stdlib__Filename"; "Stdlib__Gc"; "Stdlib__Marshal"; "Stdlib__Obj"; "Stdlib__Printexc"; "Stdlib__Sys"; "Stdlib__Type" ]

let load_unit ic (cu : Cmo_format.compilation_unit) =
  seek_in ic cu.cu_pos;
  let code = Bigarray.Array1.create Bigarray.Char Bigarray.c_layout cu.cu_codesize in
  if In_channel.really_input_bigarray ic code 0 cu.cu_codesize = None then raise End_of_file;
  Symtable.patch_object code cu.cu_reloc;
  Symtable.update_global_table ();
  let _, run = Meta.reify_bytecode code [||] None in
  ignore (run ())

let load_units library wanted =
  In_channel.with_open_bin (Filename.concat Config.standard_library library) (fun ic ->
    seek_in ic (String.length Config.cma_magic_number);
    seek_in ic (input_binary_int ic);
    let lib : Cmo_format.library = input_value ic in
    List.iter
      (fun (cu : Cmo_format.compilation_unit) -> if wanted (Symtable.Compunit.name cu.cu_name) then load_unit ic cu)
      lib.lib_units)

let unit_global name = Symtable.Global.Glob_compunit (Cmo_format.Compunit name)

(* the arity of a closure, the first byte of its second field, is 0 for those of the bytecode *)
let is_compiled f =
  Obj.tag f = Obj.closure_tag && Nativeint.shift_right_logical (Obj.raw_field f 1) (Nativeint.size - 8) <> 0n

(* Sys as the evaluated code sees it: that of this program, run by the bytecode interpreter *)
let evaluated_sys () =
  let sys = Obj.dup (Symtable.get_global_value (unit_global "Stdlib__Sys")) in
  for i = 0 to Obj.size sys - 1 do
    if Obj.field sys i == Obj.repr Sys.backend_type then Obj.set_field sys i (Obj.repr Sys.Bytecode)
  done;
  sys

module type FORMAT = module type of Format

let load_stdlib () =
  Symtable.assign_global_value (unit_global "Stdlib__Sys") (evaluated_sys ());
  load_units "stdlib.cma" (fun name -> not (List.mem name shared_units));
  let module F = (val (Obj.obj (Symtable.get_global_value (unit_global "Stdlib__Format")) : (module FORMAT))) in
  flush_evaluated_formats := fun () -> F.pp_print_flush F.std_formatter (); F.pp_print_flush F.err_formatter ()

(* #trace replaces the code of a function of the bytecode, which Trace and Topmain do as bytecode *)
let rec add_trace_directive trace =
  match Toploop.get_directive_info "trace" with
  | Some info -> Toploop.add_directive "trace" (Directive_ident (trace_bytecode trace)) info
  | None -> ()

and trace_bytecode trace lid =
  match Env.find_value_by_name lid !Toploop.toplevel_env with
  | path, { val_kind = Val_reg; _ } when is_compiled (Toploop.eval_value_path !Toploop.toplevel_env path) ->
      Format.printf "%a is a compiled function and cannot be traced.@." Printtyp.longident lid
  | _ | (exception Not_found) -> trace lid

let load_trace lid =
  load_units "compiler-libs/ocamltoplevel.cma" (fun name -> name = "Trace" || name = "Topmain");
  match Toploop.get_directive "trace" with
  | Some (Directive_ident trace) -> add_trace_directive trace; trace lid
  | _ -> ()

let () =
  Clflags.debug := true;
  Compmisc.read_clflags_from_env ();
  if not (Toploop.prepare Format.err_formatter ()) then exit 2;
  load_stdlib ();
  Compmisc.init_path ();
  Format.pp_set_margin ppf 78;
  Location.formatter_for_warnings := ppf;
  Toploop.add_directive "require" (Directive_string ignore)
    { section = "Loading code"; doc = "Libraries are added with the REPL's Libraries bar, which installs them." };
  add_trace_directive load_trace;
  Sys.catch_break true;
  emit [ ("t", json_string "ready") ];
  serve ()
