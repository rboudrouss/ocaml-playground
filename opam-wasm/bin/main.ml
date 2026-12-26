open OpamTypes

type buffer = (char, Bigarray.int8_unsigned_elt, Bigarray.c_layout) Bigarray.Array1.t

external gunzip : string -> buffer = "ow_gunzip"
external bunzip2 : string -> buffer = "ow_bunzip2"
external buffer_sub : buffer -> int -> int -> string = "ow_buffer_sub"
external inflate_raw : string -> string = "ow_inflate_raw"

let ( ^/ ) = Filename.concat
let getenv k ~default = Option.value (Sys.getenv_opt k) ~default
let prefix = getenv "OPAM_SWITCH_PREFIX" ~default:"/opam"
let state = prefix ^/ ".ow"
let packages_dir = prefix ^/ "repo" ^/ "packages"
let installed_dir = state ^/ "installed"
let cache_dir = state ^/ "cache"
let build_root = state ^/ "build"
(* the changes a package needs to build for the page (deps/packages) *)
let local_patches = "/usr/lib/ow/patches"
let index_url = getenv "OW_OPAM_INDEX" ~default:"https://opam.ocaml.org/index.tar.gz"
let cache_url = getenv "OW_OPAM_CACHE" ~default:"https://opam.ocaml.org/cache"
let jobs = getenv "OW_JOBS" ~default:"1"
let ocaml_version = Sys.ocaml_version

let fail fmt =
  Printf.ksprintf
    (fun s ->
      prerr_endline ("[ERROR] " ^ s);
      exit 1)
    fmt

let say fmt = Printf.ksprintf (fun s -> print_endline s; flush stdout) fmt
let read_file p = In_channel.with_open_bin p In_channel.input_all

let write_file ?(perm = 0o644) p s =
  Out_channel.with_open_gen [ Open_wronly; Open_creat; Open_trunc; Open_binary ] perm p (fun oc ->
    Out_channel.output_string oc s)

let rec mkdir_p d =
  if d <> "/" && d <> "." && not (Sys.file_exists d) then (
    mkdir_p (Filename.dirname d);
    try Unix.mkdir d 0o755 with Unix.Unix_error (Unix.EEXIST, _, _) -> ())

let rec rm_rf p =
  match Unix.lstat p with
  | { st_kind = S_DIR; _ } ->
    Array.iter (fun f -> rm_rf (p ^/ f)) (Sys.readdir p);
    Unix.rmdir p
  | _ -> Unix.unlink p
  | exception Unix.Unix_error (ENOENT, _, _) -> ()

let ls d = try List.sort compare (Array.to_list (Sys.readdir d)) with Sys_error _ -> []

(* processes *)

let environment () =
  let current =
    Array.to_list (Unix.environment ())
    |> List.filter_map (fun kv ->
      match String.index_opt kv '=' with
      | Some i -> Some (String.sub kv 0 i, String.sub kv (i + 1) (String.length kv - i - 1))
      | None -> None)
  in
  let path = prefix ^/ "bin" ^ ":" ^ getenv "PATH" ~default:"/bin:/usr/bin" in
  List.fold_left
    (fun acc (k, v) -> (k, v) :: List.remove_assoc k acc)
    current
    [ "OPAM_SWITCH_PREFIX", prefix
    ; "PATH", path
    ; "CAML_LD_LIBRARY_PATH", prefix ^/ "lib/stublibs" ^ ":" ^ prefix ^/ "lib/ocaml/stublibs"
    ; "OCAMLTOP_INCLUDE_PATH", prefix ^/ "lib/toplevel"
    ]

let run ?(env = environment ()) ~dir argv =
  let env = Array.of_list (List.map (fun (k, v) -> k ^ "=" ^ v) env) in
  let cwd = Sys.getcwd () in
  Sys.chdir dir;
  match
    Fun.protect
      ~finally:(fun () -> Sys.chdir cwd)
      (fun () -> Unix.create_process_env (List.hd argv) (Array.of_list argv) env Unix.stdin Unix.stdout Unix.stderr)
  with
  | pid ->
    (match snd (Unix.waitpid [] pid) with
     | WEXITED n -> n
     | WSIGNALED _ | WSTOPPED _ -> 255)
  | exception Unix.Unix_error (e, _, _) ->
    prerr_endline (List.hd argv ^ ": " ^ Unix.error_message e);
    127

(* archives *)

let let_others_run =
  let max_run = 0.03 and pause = 0.002 in
  let resumed = ref (Unix.gettimeofday ()) in
  fun () ->
    if Unix.gettimeofday () -. !resumed > max_run then (
      ignore (Unix.select [] [] [] pause);
      resumed := Unix.gettimeofday ())

type kind =
  | File of string * bool
  | Dir
  | Symlink of string
  | Hardlink of string

type entry =
  { path : string list
  ; kind : kind
  }

let safe_rel path =
  let parts = String.split_on_char '/' path |> List.filter (fun s -> s <> "" && s <> ".") in
  if List.mem ".." parts || parts = [] || path.[0] = '/' then None else Some parts

let octal s =
  let s = String.trim (String.map (fun c -> if c = '\000' then ' ' else c) s) in
  if s = "" then 0 else int_of_string ("0o" ^ s)

let strip_nul s =
  match String.index_opt s '\000' with
  | Some i -> String.sub s 0 i
  | None -> s

let pax_records s =
  let rec go i acc =
    match String.index_from_opt s i ' ' with
    | Some sp when i < String.length s ->
      let n = int_of_string (String.sub s i (sp - i)) in
      let r = String.sub s (sp + 1) (i + n - sp - 2) in
      let acc =
        match String.index_opt r '=' with
        | Some e -> (String.sub r 0 e, String.sub r (e + 1) (String.length r - e - 1)) :: acc
        | None -> acc
      in
      go (i + n) acc
    | _ -> acc
  in
  try go 0 [] with _ -> []

let untar (data : buffer) =
  let len = Bigarray.Array1.dim data in
  let zero pos =
    let rec go i = i = 512 || (data.{pos + i} = '\000' && go (i + 1)) in
    go 0
  in
  let field pos off n = strip_nul (buffer_sub data (pos + off) n) in
  let long_name = ref None
  and long_link = ref None
  and pax_path = ref None
  and pax_link = ref None in
  let rec loop pos acc =
    if pos + 512 > len || zero pos then List.rev acc
    else (
      let size = octal (buffer_sub data (pos + 124) 12) in
      let body () = buffer_sub data (pos + 512) size in
      let next = pos + 512 + ((size + 511) / 512 * 512) in
      let header_name =
        let n = field pos 0 100 in
        if buffer_sub data (pos + 257) 5 = "ustar" then (
          let p = field pos 345 155 in
          if p = "" then n else p ^ "/" ^ n)
        else n
      in
      let name = Option.value !pax_path ~default:(Option.value !long_name ~default:header_name) in
      let link =
        Option.value !pax_link ~default:(Option.value !long_link ~default:(field pos 157 100))
      in
      match data.{pos + 156} with
      | 'L' ->
        long_name := Some (strip_nul (body ()));
        loop next acc
      | 'K' ->
        long_link := Some (strip_nul (body ()));
        loop next acc
      | 'x' ->
        List.iter
          (function
            | "path", v -> pax_path := Some v
            | "linkpath", v -> pax_link := Some v
            | _ -> ())
          (pax_records (body ()));
        loop next acc
      | 'g' -> loop next acc
      | typ ->
        long_name := None;
        long_link := None;
        pax_path := None;
        pax_link := None;
        let kind =
          match typ with
          | '0' | '\000' | '7' -> Some (File (body (), octal (buffer_sub data (pos + 100) 8) land 0o111 <> 0))
          | '5' -> Some Dir
          | '2' -> Some (Symlink link)
          | '1' -> Some (Hardlink link)
          | _ -> None
        in
        let acc =
          match safe_rel name, kind with
          | Some path, Some kind -> { path; kind } :: acc
          | _ -> acc
        in
        loop next acc)
  in
  loop 0 []

let u16 s o = Char.code s.[o] lor (Char.code s.[o + 1] lsl 8)
let u32 s o = u16 s o lor (u16 s (o + 2) lsl 16)

let unzip data =
  let rec eocd i =
    if i < 0 then fail "zip: no end of central directory"
    else if String.sub data i 4 = "PK\005\006" then i
    else eocd (i - 1)
  in
  let e = eocd (String.length data - 22) in
  let count = u16 data (e + 10) in
  let rec go i pos acc =
    if i = count then List.rev acc
    else (
      let meth = u16 data (pos + 10)
      and csize = u32 data (pos + 20)
      and nlen = u16 data (pos + 28)
      and elen = u16 data (pos + 30)
      and clen = u16 data (pos + 32)
      and mode = u32 data (pos + 38) lsr 16
      and off = u32 data (pos + 42) in
      let name = String.sub data (pos + 46) nlen in
      let content () =
        let raw = String.sub data (off + 30 + u16 data (off + 26) + u16 data (off + 28)) csize in
        match meth with
        | 0 -> raw
        | 8 -> inflate_raw raw
        | m -> fail "zip: compression method %d" m
      in
      let acc =
        match safe_rel name with
        | None -> acc
        | Some path ->
          let kind =
            if name.[nlen - 1] = '/' then Dir
            else if mode land 0o170000 = 0o120000 then Symlink (content ())
            else File (content (), mode land 0o111 <> 0)
          in
          { path; kind } :: acc
      in
      go (i + 1) (pos + 46 + nlen + elen + clen) acc)
  in
  go 0 (u32 data (e + 16)) []

let extract ?(strip = true) file dst =
  let data = read_file file in
  let starts p = String.starts_with ~prefix:p data in
  let entries =
    if starts "\x1f\x8b" then untar (gunzip data)
    else if starts "BZh" then untar (bunzip2 data)
    else if starts "PK\003\004" then unzip data
    else if starts "\xfd7zXZ" then fail "%s: xz archives are not supported" file
    else untar (Bigarray.Array1.init Char C_layout (String.length data) (String.get data))
  in
  let strip =
    match entries with
    | { path = top :: _; _ } :: _ when strip ->
      if
        List.for_all
          (fun e ->
            match e.path with
            | [ t ] -> t = top && e.kind = Dir
            | t :: _ -> t = top
            | [] -> false)
          entries
      then 1
      else 0
    | _ -> 0
  in
  let target path = String.concat "/" (dst :: List.filteri (fun i _ -> i >= strip) path) in
  mkdir_p dst;
  List.iter
    (fun e ->
      let_others_run ();
      let p = target e.path in
      if p <> dst then (
        mkdir_p (Filename.dirname p);
        match e.kind with
        | Dir -> mkdir_p p
        | File (s, exec) -> write_file ~perm:(if exec then 0o755 else 0o644) p s
        | Symlink l ->
          (try Unix.unlink p with Unix.Unix_error _ -> ());
          Unix.symlink l p
        | Hardlink l ->
          Option.iter (fun lp -> write_file p (read_file (target lp))) (safe_rel l)))
    entries

(* installed packages *)

let installed () =
  ls installed_dir
  |> List.filter_map (fun n ->
    let d = installed_dir ^/ n in
    match String.trim (read_file (d ^/ "version")) with
    | v ->
      let opam = OpamFile.OPAM.read_from_string (read_file (d ^/ "opam")) in
      Some (OpamPackage.create (OpamPackage.Name.of_string n) (OpamPackage.Version.of_string v), opam)
    | exception Sys_error _ -> None)

(* variables *)

let global_var = function
  | "arch" -> Some (S (if Sys.word_size = 64 then "wasm64" else "wasm32"))
  | "os" -> Some (S "linux")
  | "os-distribution" | "os-family" -> Some (S "ocaml-playground")
  | "os-version" -> Some (S "1")
  | "opam-version" -> Some (S (OpamVersion.to_string OpamVersion.current))
  | "sys-ocaml-version" | "ocaml:version" | "ocaml:compiler" -> Some (S ocaml_version)
  | "ocaml:native" | "ocaml:native-dynlink" | "ocaml:native-tools" -> Some (B false)
  | "ocaml:preinstalled" -> Some (B false)
  | "jobs" -> Some (S jobs)
  | "make" -> Some (S "make")
  | "switch" -> Some (S "default")
  | "root" -> Some (S state)
  | "user" | "group" -> Some (S "opam")
  | "prefix" -> Some (S prefix)
  | "lib" | "libexec" -> Some (S (prefix ^/ "lib"))
  | "bin" | "sbin" -> Some (S (prefix ^/ "bin"))
  | "share" -> Some (S (prefix ^/ "share"))
  | "doc" -> Some (S (prefix ^/ "doc"))
  | "etc" -> Some (S (prefix ^/ "etc"))
  | "man" -> Some (S (prefix ^/ "man"))
  | "toplevel" -> Some (S (prefix ^/ "lib/toplevel"))
  | "stublibs" -> Some (S (prefix ^/ "lib/stublibs"))
  | _ -> None

let pkg_dir name = function
  | "lib" | "libexec" -> Some (prefix ^/ "lib" ^/ name)
  | "share" -> Some (prefix ^/ "share" ^/ name)
  | "doc" -> Some (prefix ^/ "doc" ^/ name)
  | "etc" -> Some (prefix ^/ "etc" ^/ name)
  | ("bin" | "sbin" | "man" | "toplevel" | "stublibs") as v -> Option.map OpamVariable.string_of_variable_contents (global_var v)
  | _ -> None

let package_env ~versions ~self ~build_dir : OpamFilter.env =
 fun fv ->
  let self_name = OpamPackage.name_to_string self in
  let version_of n = List.assoc_opt n versions in
  let pkg_var name var =
    match var with
    | "installed" -> Some (B (version_of name <> None))
    | "enable" -> Some (S (if version_of name <> None then "enable" else "disable"))
    | "version" -> Option.map (fun v -> S v) (version_of name)
    | "name" -> Some (S name)
    | "build" when name = self_name -> Some (S build_dir)
    | "dev" | "pinned" | "with-test" | "with-doc" | "with-dev-setup" -> Some (B false)
    | v when name = "ocaml" && global_var ("ocaml:" ^ v) <> None -> global_var ("ocaml:" ^ v)
    | v -> Option.map (fun s -> S s) (pkg_dir name v)
  in
  let var = OpamVariable.to_string (OpamVariable.Full.variable fv) in
  match OpamVariable.Full.scope fv with
  | OpamVariable.Full.Package n -> pkg_var (OpamPackage.Name.to_string n) var
  | Self -> pkg_var self_name var
  | Global ->
    (match var with
     | "name" -> Some (S self_name)
     | "version" -> Some (S (OpamPackage.version_to_string self))
     | "build" -> Some (S build_dir)
     | "dev" | "pinned" | "with-test" | "with-doc" | "with-dev-setup" | "post" -> Some (B false)
     | v -> global_var v)

let solver_env v = global_var v

(* solving *)

module Solver = Opam_0install.Solver.Make (Opam_0install.Dir_context)

let need_repo () =
  if not (Sys.file_exists packages_dir) then fail "no package index: run `opam update` first"

let opam_of_repo pkg =
  let n = OpamPackage.name_to_string pkg in
  packages_dir ^/ n ^/ OpamPackage.to_string pkg ^/ "opam"

let solve requests =
  need_repo ();
  let inst = installed () in
  let pins =
    List.fold_left
      (fun m (p, opam) -> OpamPackage.Name.Map.add (OpamPackage.name p) (OpamPackage.version p, opam) m)
      OpamPackage.Name.Map.empty inst
  in
  let constraints =
    List.fold_left
      (fun m (n, c) ->
        match c with
        | Some c -> OpamPackage.Name.Map.add n c m
        | None -> m)
      OpamPackage.Name.Map.empty requests
  in
  let run constraints =
    let ctx = Opam_0install.Dir_context.create ~pins ~constraints ~env:solver_env packages_dir in
    Solver.solve ctx (List.map fst requests) |> Result.map Solver.packages_of_result
  in
  let avoided p =
    (not (OpamPackage.Name.Map.mem (OpamPackage.name p) constraints))
    && (not (List.mem_assoc p inst))
    && OpamFile.OPAM.has_flag Pkgflag_AvoidVersion
         (OpamFile.OPAM.read (OpamFile.make (OpamFilename.of_string (opam_of_repo p))))
  in
  let rec prefer constraints pkgs =
    match List.find_opt avoided pkgs with
    | None -> pkgs
    | Some p ->
      let c = OpamPackage.Name.Map.add (OpamPackage.name p) (`Neq, OpamPackage.version p) constraints in
      (match run c with
       | Ok pkgs' -> prefer c pkgs'
       | Error _ -> pkgs)
  in
  match run constraints with
  | Ok pkgs -> prefer constraints pkgs, inst
  | Error d -> fail "no solution:\n%s" (Solver.diagnostics d)

let deps_formula ?(optional = true) versions pkg opam =
  let env fv =
    match OpamVariable.Full.scope fv, OpamVariable.(to_string (Full.variable fv)) with
    | Global, ("build" | "post" | "test" | "doc" | "dev" | "dev-setup") -> None
    | _ -> package_env ~versions ~self:pkg ~build_dir:"" fv
  in
  OpamFormula.ands (OpamFile.OPAM.depends opam :: (if optional then [ OpamFile.OPAM.depopts opam ] else []))
  |> OpamFilter.partial_filter_formula env
  |> OpamFilter.filter_deps ~build:true ~post:false ~test:false ~doc:false ~dev:false ~dev_setup:false
       ~default:false
  |> OpamFormula.atoms
  |> List.map fst

let order versions pkgs opam_of =
  let by_name = List.map (fun p -> OpamPackage.name p, p) pkgs in
  let visited = Hashtbl.create 16 in
  let out = ref [] in
  let rec visit p =
    if not (Hashtbl.mem visited p) then (
      Hashtbl.add visited p ();
      List.iter
        (fun n -> Option.iter visit (List.assoc_opt n by_name))
        (deps_formula versions p (opam_of p));
      out := p :: !out)
  in
  List.iter visit pkgs;
  List.rev !out

(* fetching and building *)

let fetch name url =
  let checksums = OpamFile.URL.checksum url in
  let src = OpamFile.URL.url url in
  let urls =
    List.map (fun h -> cache_url ^ "/" ^ String.concat "/" (OpamHash.to_path h)) checksums
    @ List.map OpamUrl.to_string (src :: OpamFile.URL.mirrors url)
  in
  let key =
    match checksums with
    | h :: _ -> OpamHash.string_of_kind (OpamHash.kind h) ^ "-" ^ OpamHash.contents h
    | [] -> name ^ "-" ^ Digest.to_hex (Digest.string (OpamUrl.to_string src))
  in
  let dst = cache_dir ^/ key in
  let ok f = List.for_all (OpamHash.check_file f) checksums in
  if not (Sys.file_exists dst && ok dst) then (
    mkdir_p cache_dir;
    let tmp = dst ^ ".part" in
    let rec attempt = function
      | [] -> fail "%s: could not download %s" name (OpamUrl.to_string src)
      | u :: rest ->
        if run ~dir:"/" [ "curl"; "-fsSL"; "-o"; tmp; u ] = 0 && ok tmp then Sys.rename tmp dst
        else attempt rest
    in
    attempt urls);
  dst

let env_updates opam base =
  List.fold_left
    (fun env { envu_var = k; envu_op; envu_value = v; _ } ->
      let old = List.assoc_opt k env in
      let v =
        match envu_op, old with
        | (PlusEq | ColonEq), Some o when o <> "" -> v ^ ":" ^ o
        | (EqPlus | EqColon), Some o when o <> "" -> o ^ ":" ^ v
        | _ -> v
      in
      (k, v) :: List.remove_assoc k env)
    base (OpamFile.OPAM.build_env opam)

let copy_file ?(exec = false) src dst =
  mkdir_p (Filename.dirname dst);
  write_file ~perm:(if exec then 0o755 else 0o644) dst (read_file src);
  dst

let native_only file =
  let stem = Filename.remove_extension file in
  match Filename.extension file with
  | ".cmx" | ".cmxa" | ".cmxs" | ".opt" | ".native" -> true
  | ".a" | ".o" | ".lib" | ".obj" -> Sys.file_exists (stem ^ ".cma") && not (Sys.file_exists (stem ^ ".cmxa"))
  | _ -> false

let dot_install name build_dir =
  let f = build_dir ^/ (name ^ ".install") in
  if not (Sys.file_exists f) then []
  else (
    let module I = OpamFile.Dot_install in
    let inst = I.read (OpamFile.make (OpamFilename.of_string f)) in
    let place ?exec dir (src, dst) =
      let rel = OpamFilename.Base.to_string src.c in
      let s = build_dir ^/ rel in
      if Sys.file_exists s then ()
      else if not (src.optional || native_only s) then fail "%s: %s.install lists %s, which the build did not make" name name rel;
      if not (Sys.file_exists s) then []
      else (
        let d =
          match dst with
          | Some d -> OpamFilename.Base.to_string d
          | None -> Filename.basename s
        in
        [ copy_file ?exec s (dir ^/ d) ])
    in
    let all ?exec dir l = List.concat_map (place ?exec dir) l in
    let lib = prefix ^/ "lib" in
    List.concat
      [ all (lib ^/ name) (I.lib inst)
      ; all lib (I.lib_root inst)
      ; all ~exec:true (lib ^/ name) (I.libexec inst)
      ; all ~exec:true lib (I.libexec_root inst)
      ; all ~exec:true (prefix ^/ "bin") (I.bin inst)
      ; all ~exec:true (prefix ^/ "bin") (I.sbin inst)
      ; all (lib ^/ "toplevel") (I.toplevel inst)
      ; all ~exec:true (lib ^/ "stublibs") (I.stublibs inst)
      ; all (prefix ^/ "share" ^/ name) (I.share inst)
      ; all (prefix ^/ "share") (I.share_root inst)
      ; all (prefix ^/ "etc" ^/ name) (I.etc inst)
      ; all (prefix ^/ "doc" ^/ name) (I.doc inst)
      ; List.concat_map
          (fun ((src, _) as f) ->
            let section =
              let e = Filename.extension (OpamFilename.Base.to_string src.c) in
              if String.length e > 1 then "man" ^ String.sub e 1 1 else "man1"
            in
            place (prefix ^/ "man" ^/ section) f)
          (I.man inst)
      ])

let files_of dir =
  let rec go d acc =
    List.fold_left
      (fun acc f ->
        let p = d ^/ f in
        match (Unix.lstat p).st_kind with
        | S_DIR -> go p acc
        | _ -> p :: acc)
      acc (ls d)
  in
  if Sys.file_exists dir then go dir [] else []

let snapshot () =
  let tbl = Hashtbl.create 1024 in
  List.iter
    (fun d -> List.iter (fun f -> Hashtbl.replace tbl f ()) (files_of (prefix ^/ d)))
    [ "lib"; "bin"; "share"; "doc"; "etc"; "man" ];
  tbl

let strip_debug file =
  let ic = open_in_bin file in
  let n = in_channel_length ic in
  let tail = if n < 16 then "" else (seek_in ic (n - 16); really_input_string ic 16) in
  if String.length tail = 16 && String.sub tail 4 9 = "Caml1999X" then (
    let count = Int32.to_int (String.get_int32_be tail 0) in
    let table = n - 16 - (8 * count) in
    seek_in ic (max 0 table);
    let sections =
      List.init count (fun _ ->
          let name = really_input_string ic 4 in
          (name, input_binary_int ic))
    in
    let start = table - List.fold_left (fun a (_, l) -> a + l) 0 sections in
    if table >= 0 && start >= 0 && List.mem_assoc "DBUG" sections then (
      seek_in ic 0;
      let b = Buffer.create n in
      Buffer.add_string b (really_input_string ic start);
      let kept =
        List.filter_map
          (fun (name, len) ->
            let data = really_input_string ic len in
            if name = "DBUG" then None else (Buffer.add_string b data; Some (name, len)))
          sections
      in
      List.iter (fun (name, len) -> Buffer.add_string b name; Buffer.add_int32_be b (Int32.of_int len)) kept;
      Buffer.add_int32_be b (Int32.of_int (List.length kept));
      Buffer.add_string b (String.sub tail 4 12);
      close_in ic;
      let oc = open_out_gen [ Open_wronly; Open_trunc; Open_binary ] 0o644 file in
      Buffer.output_buffer oc b;
      close_out oc)
    else close_in ic)
  else close_in ic

let build_and_install versions pkg opam =
  let name = OpamPackage.name_to_string pkg in
  let build_dir = build_root ^/ OpamPackage.to_string pkg in
  let env = package_env ~versions ~self:pkg ~build_dir in
  rm_rf build_dir;
  mkdir_p build_dir;
  Option.iter
    (fun url ->
      let archive = fetch name url in
      say "⬇ retrieved %s" (OpamPackage.to_string pkg);
      extract archive build_dir)
    (OpamFile.OPAM.url opam);
  List.iter
    (fun (base, url) ->
      let f = fetch name url in
      ignore (copy_file f (build_dir ^/ OpamFilename.Base.to_string base)))
    (OpamFile.OPAM.extra_sources opam);
  let files = Filename.dirname (opam_of_repo pkg) ^/ "files" in
  List.iter
    (fun f ->
      List.iter
        (fun src ->
          let rel = String.sub src (String.length files + 1) (String.length src - String.length files - 1) in
          ignore (copy_file src (build_dir ^/ rel)))
        (files_of (files ^/ f)))
    (ls files);
  List.iter
    (fun (base, filter) ->
      if OpamFilter.opt_eval_to_bool env filter then (
        let p = OpamFilename.Op.(OpamFilename.Dir.of_string build_dir // OpamFilename.Base.to_string base) in
        match OpamFilename.patch ~allow_unclean:true (`Patch_file p) (OpamFilename.Dir.of_string build_dir) with
        | Ok _ -> ()
        | Error e -> fail "%s: patch %s: %s" name (OpamFilename.Base.to_string base) (Printexc.to_string e)))
    (OpamFile.OPAM.patches opam);
  let local = local_patches ^/ OpamPackage.to_string pkg in
  List.iter
    (fun f ->
      if Filename.check_suffix f ".patch" then
        match OpamFilename.patch ~allow_unclean:true (`Patch_file (OpamFilename.of_string (local ^/ f))) (OpamFilename.Dir.of_string build_dir) with
        | Ok _ -> ()
        | Error e -> fail "%s: patch %s: %s" name f (Printexc.to_string e))
    (ls local);
  List.iter
    (fun base -> OpamFilter.expand_interpolations_in_file env (OpamFilename.of_string (build_dir ^/ OpamFilename.Base.to_string base)))
    (OpamFile.OPAM.substs opam);
  let penv =
    env_updates opam
      (("OPAM_PACKAGE_NAME", name)
       :: ("OPAM_PACKAGE_VERSION", OpamPackage.version_to_string pkg)
       :: environment ())
  in
  let exec what cmds =
    List.iter
      (fun argv ->
        if argv <> [] then (
          say "+ %s" (String.concat " " argv);
          let code = run ~env:penv ~dir:build_dir argv in
          if code <> 0 then fail "%s: %s command failed with exit code %d" (OpamPackage.to_string pkg) what code))
      (OpamFilter.commands env cmds)
  in
  exec "build" (OpamFile.OPAM.build opam);
  let before = snapshot () in
  exec "install" (OpamFile.OPAM.install opam);
  let from_commands = Hashtbl.fold (fun f () acc -> if Hashtbl.mem before f then acc else f :: acc) (snapshot ()) [] in
  let installed_files = dot_install name build_dir @ from_commands in
  List.iter (fun f -> try strip_debug f with Sys_error _ | End_of_file -> ()) installed_files;
  let d = installed_dir ^/ name in
  mkdir_p d;
  write_file (d ^/ "version") (OpamPackage.version_to_string pkg ^ "\n");
  write_file (d ^/ "opam") (OpamFile.OPAM.write_to_string opam);
  write_file (d ^/ "files") (String.concat "\n" installed_files ^ "\n");
  rm_rf build_dir;
  say "∗ installed %s" (OpamPackage.to_string pkg)

(* commands *)

let parse_request s =
  if String.exists (fun c -> c = '<' || c = '>' || c = '=' || c = '!') s then (
    match OpamFormula.atom_of_string s with
    | n, c -> n, c)
  else (
    match String.index_opt s '.' with
    | Some i ->
      ( OpamPackage.Name.of_string (String.sub s 0 i)
      , Some (`Eq, OpamPackage.Version.of_string (String.sub s (i + 1) (String.length s - i - 1))) )
    | None -> OpamPackage.Name.of_string s, None)

let root_marker n = installed_dir ^/ n ^/ "root"

let uninstall n =
  let d = installed_dir ^/ n in
  String.split_on_char '\n' (read_file (d ^/ "files"))
  |> List.iter (fun f -> if f <> "" then try Sys.remove f with Sys_error _ -> ());
  rm_rf d

let remove args =
  let names = List.filter (fun a -> a <> "" && a.[0] <> '-') args in
  List.iter (fun n -> if not (Sys.file_exists (installed_dir ^/ n)) then fail "%s is not installed" n) names;
  let inst = installed () in
  let versions = List.map (fun (p, _) -> OpamPackage.name_to_string p, OpamPackage.version_to_string p) inst in
  let users n =
    List.filter_map
      (fun (p, opam) ->
        let q = OpamPackage.name_to_string p in
        let needs = List.map OpamPackage.Name.to_string (deps_formula ~optional:false versions p opam) in
        if (not (List.mem q names)) && List.mem n needs then Some q else None)
      inst
  in
  List.iter
    (fun n ->
      match users n with
      | [] ->
        uninstall n;
        say "⊘ removed %s" n
      | us ->
        (try Sys.remove (root_marker n) with Sys_error _ -> ());
        say "%s is kept, needed by %s" n (String.concat ", " us))
    names

let affected versions todo inst =
  let rebuildable (q, _) =
    not (Sys.file_exists (installed_dir ^/ OpamPackage.name_to_string q ^/ "preinstalled"))
  in
  let rec grow acc =
    let names = OpamPackage.Name.Set.of_list (List.map OpamPackage.name (todo @ List.map fst acc)) in
    let more =
      List.filter
        (fun ((q, opam) as i) ->
          rebuildable i
          && (not (List.mem_assoc q acc))
          && List.exists (fun n -> OpamPackage.Name.Set.mem n names) (deps_formula versions q opam))
        inst
    in
    if more = [] then acc else grow (acc @ more)
  in
  grow []

let install args =
  let dry = List.mem "--dry-run" args in
  let requests = List.filter (fun a -> a <> "" && a.[0] <> '-') args |> List.map parse_request in
  if requests = [] then fail "install: no package given";
  let requested = List.map (fun (n, _) -> OpamPackage.Name.to_string n) requests in
  let is_root n = List.mem n requested || Sys.file_exists (root_marker n) in
  let pkgs, inst = solve requests in
  if not dry then
    List.iter (fun n -> if Sys.file_exists (installed_dir ^/ n) then write_file (root_marker n) "") requested;
  let inst_set = OpamPackage.Set.of_list (List.map fst inst) in
  let todo = List.filter (fun p -> not (OpamPackage.Set.mem p inst_set)) pkgs in
  if todo = [] then say "Nothing to do."
  else (
    let versions =
      List.map (fun p -> OpamPackage.name_to_string p, OpamPackage.version_to_string p) (List.map fst inst @ todo)
    in
    let reinstalled = affected versions todo inst in
    let opams =
      List.map (fun p -> p, OpamFile.OPAM.read (OpamFile.make (OpamFilename.of_string (opam_of_repo p)))) todo
      @ reinstalled
    in
    let opam_of p = List.assoc p opams in
    let todo = order versions (List.map fst opams) opam_of in
    say "The following actions will be performed:";
    List.iter
      (fun p ->
        say "  ∗ %-9s %-24s %s"
          (if List.mem_assoc p reinstalled then "reinstall" else "install")
          (OpamPackage.name_to_string p) (OpamPackage.version_to_string p))
      todo;
    if not dry then
      List.iter
        (fun p ->
          let n = OpamPackage.name_to_string p in
          let root = is_root n in
          if List.mem_assoc p reinstalled then uninstall n;
          build_and_install versions p (opam_of p);
          if root then write_file (root_marker n) "")
        todo)


let versions_of name =
  ls (packages_dir ^/ name)
  |> List.filter_map (fun d -> Option.map OpamPackage.version (OpamPackage.of_string_opt d))
  |> List.sort OpamPackage.Version.compare

let list args =
  if List.exists (fun a -> a = "-a" || a = "-A" || a = "--all") args then (
    need_repo ();
    List.iter
      (fun n ->
        match List.rev (versions_of n) with
        | v :: _ -> say "%-32s %s" n (OpamPackage.Version.to_string v)
        | [] -> ())
      (ls packages_dir))
  else List.iter (fun (p, _) -> say "%-32s %s" (OpamPackage.name_to_string p) (OpamPackage.version_to_string p)) (installed ())

let show args =
  need_repo ();
  List.iter
    (fun a ->
      let n, _ = parse_request a in
      let name = OpamPackage.Name.to_string n in
      match List.rev (versions_of name) with
      | [] -> fail "no package named %s" name
      | latest :: _ as vs ->
        let opam = OpamFile.OPAM.read (OpamFile.make (OpamFilename.of_string (opam_of_repo (OpamPackage.create n latest)))) in
        say "name       %s" name;
        say "versions   %s" (String.concat " " (List.rev_map OpamPackage.Version.to_string vs));
        Option.iter (say "synopsis   %s") (OpamFile.OPAM.synopsis opam);
        say "depends    %s" (OpamFilter.string_of_filtered_formula (OpamFile.OPAM.depends opam));
        Option.iter (fun u -> say "url        %s" (OpamUrl.to_string (OpamFile.URL.url u))) (OpamFile.OPAM.url opam);
        Option.iter (fun d -> say "\n%s" (OpamFile.Descr.body d)) (OpamFile.OPAM.descr opam))
    args

let update () =
  let index = state ^/ "index.tar.gz" and repo = prefix ^/ "repo" in
  let own p = Printf.sprintf "%s.%d" p (Unix.getpid ()) in
  let new_index = own index and new_repo = own repo in
  mkdir_p state;
  if run ~dir:"/" [ "curl"; "-fsSL"; "-o"; new_index; index_url ] <> 0 then begin
    rm_rf new_index;
    fail "could not download %s" index_url
  end;
  extract ~strip:false new_index new_repo;
  let old_repo = new_repo ^ ".old" in
  if Sys.file_exists repo then Sys.rename repo old_repo;
  Sys.rename new_repo repo;
  Sys.rename new_index index;
  rm_rf old_repo;
  say "Updated the package index: %d packages" (List.length (ls packages_dir))

let var = function
  | [ v ] ->
    let fv = OpamVariable.Full.of_string v in
    (match package_env ~versions:(List.map (fun (p, _) -> OpamPackage.name_to_string p, OpamPackage.version_to_string p) (installed ())) ~self:(OpamPackage.of_string "opam.0") ~build_dir:"" fv with
     | Some c -> say "%s" (OpamVariable.string_of_variable_contents c)
     | None -> fail "unknown variable %s" v)
  | _ -> fail "usage: opam var NAME"

let usage () =
  print_string
    "usage: opam COMMAND\n\
    \  update                fetch the package index\n\
    \  install PKG[.VERSION] build and install packages and their dependencies\n\
    \  remove PKG            remove an installed package\n\
    \  list [-a]             installed packages, or all of the index\n\
    \  show PKG              describe a package\n\
    \  var NAME              print a variable\n"

let () =
  match List.tl (Array.to_list Sys.argv) with
  | "update" :: _ -> update ()
  | "install" :: args -> install args
  | ("remove" | "uninstall") :: args -> remove args
  | "list" :: args -> list args
  | ("show" | "info") :: args -> show args
  | "var" :: args | "config" :: "var" :: args -> var args
  | "switch" :: _ -> say "default"
  | ("--version" | "version") :: _ -> say "%s (ocaml-playground)" (OpamVersion.to_string OpamVersion.current)
  | _ -> usage ()
