#!/usr/bin/env bash
# Builds the generic ocamlrun (out/ocamlrun.{js,wasm}) and the empty side module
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
python3 -c '
import json, sys
wrapped = set(sys.argv[2].split())
exports = json.load(open(sys.argv[1]))
names = [n for n in exports if n.lstrip("_") not in wrapped]
names += ["___wrap_" + n.lstrip("_") for n in exports if n.lstrip("_") in wrapped]
json.dump(names, open("_obj/exports.json", "w"))
' out/.ocamlrun.ocaml-emcc/exports.json "$KERNEL_WRAPPED"
link -sEXPORTED_FUNCTIONS=@_obj/exports.json
