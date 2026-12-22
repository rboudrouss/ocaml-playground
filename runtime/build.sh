#!/usr/bin/env bash
# Builds the generic ocamlrun (out/ocamlrun.{js,wasm}), chost (C programs built in the page) and the empty side module
set -euo pipefail
cd "$(dirname "$0")"
eval "$(opam env --switch=ocaml-web --set-switch)"
source ~/tools/emsdk/emsdk_env.sh >/dev/null 2>&1
mkdir -p out _obj
CFLAGS=$(ocaml-emcc --target wasm64 env --cflags)
SYSROOT=$(ocaml-emcc --target wasm64 env --sysroot)
emcc $CFLAGS -c ow_posix.c -o _obj/ow_posix.o
emcc $CFLAGS -c ow.c -o _obj/ow_caml.o
emcc -m64 -r _obj/ow_caml.o _obj/ow_posix.o -o _obj/ow.o
echo 'int ow_empty_side_module;' > _obj/empty.c
emcc -m64 -sSIDE_MODULE=1 -O2 _obj/empty.c -o out/empty.so
ocamlfind ocamlc -linkall -package unix,str,threads.posix,runtime_events,dynlink -linkpkg launcher.ml -o _obj/launcher.bc
source ./kernel-flags.sh
link() {
  nice -n 19 ocaml-emcc --target wasm64 link _obj/launcher.bc -o out/ocamlrun.js --interpreted --dynlink --jspi \
    -l _obj/ow.o -- -sEXPORT_NAME=createOcamlrun $KERNEL_LINK_FLAGS "$@"
}
# the main module exports what plugins may call, the wrapped functions
# under their __wrap_ names (their originals are not linked)
link >/dev/null 2>&1 || true
# and the C library, for the C stubs built in the page
pic=$(dirname "$(which emcc)")/cache/sysroot/lib/wasm64-emscripten/pic
llvm-nm --defined-only --extern-only --format=just-symbols \
  "$pic"/libc.a "$pic"/libdlmalloc.a "$pic"/libclang_rt.builtins-legacysjlj.a 2>/dev/null | grep -v ':$' | sort -u > _obj/libc-symbols
python3 -c '
import json, sys
wrapped = set(sys.argv[2].split())
exports = json.load(open(sys.argv[1]))
have = set(exports)
skip = ("__wasm_", "__em_", "__start_", "__stop_", "__dso_handle", "__stack_", "__heap_", "__data_end", "__global_base", "__memory_base", "__table_base", "__indirect_function_table", "_emscripten_", "__main_", "main")
libc = [l.strip() for l in open(sys.argv[3]) if l.strip() and not l.strip().startswith(skip) and "." not in l and l.strip() not in ("dlopen", "dlerror")]
exports += ["_" + n for n in libc if "_" + n not in have and n.lstrip("_") not in wrapped]
names = [n for n in exports if n.lstrip("_") not in wrapped]
names += ["___wrap_" + n.lstrip("_") for n in exports if n.lstrip("_") in wrapped]
json.dump(names, open("_obj/exports.json", "w"))
' out/.ocamlrun.ocaml-emcc/exports.json "$KERNEL_WRAPPED" _obj/libc-symbols
link -sEXPORTED_FUNCTIONS=@_obj/exports.json
python3 -c '
import json, sys
wrapped = sys.argv[1].split()
skip = ("__wasm_", "__em_", "__start_", "__stop_", "__dso_handle", "__stack_", "__heap_", "__data_end", "__global_base", "__memory_base", "__table_base", "__indirect_function_table", "_emscripten_", "__main_", "main")
wrapped = [n for n in wrapped if n != "__wasi_fd_read"]
libc = [l.strip() for l in open(sys.argv[2]) if l.strip() and not l.strip().startswith(skip) and "." not in l and l.strip() not in wrapped]
names = ["_main", "___stack_pointer"] + ["_" + n for n in libc] + ["___wrap_" + n for n in wrapped]
json.dump(names, open("_obj/chost-exports.json", "w"))
' "$KERNEL_WRAPPED_LIBC" _obj/libc-symbols
emcc $(echo "$CFLAGS" | sed 's/ -pthread//') -c chost.c -o _obj/chost.o
nice -n 19 emcc -m64 -O2 -fwasm-exceptions -sSUPPORT_LONGJMP=wasm _obj/chost.o _obj/ow_posix.o $KERNEL_C_LINK_FLAGS \
  -sMAIN_MODULE=2 -sEXPORTED_FUNCTIONS=@_obj/chost-exports.json -o out/chost.js

