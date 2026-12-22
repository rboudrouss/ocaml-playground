#!/usr/bin/env bash
# Builds the generic ocamlrun (out/ocamlrun.{js,wasm}) and the empty side module
set -euo pipefail
cd "$(dirname "$0")"
eval "$(opam env --switch=ocaml-web --set-switch)"
source ~/tools/emsdk/emsdk_env.sh >/dev/null 2>&1
mkdir -p out _obj
CFLAGS=$(ocaml-emcc --target wasm64 env --cflags)
SYSROOT=$(ocaml-emcc --target wasm64 env --sysroot)
# ow.c defines caml_unix_spawn: the archive's (fork) is renamed away
UNIX_A="$SYSROOT/lib/libunixbyt.a"
if "$EMSDK/upstream/bin/llvm-nm" "$UNIX_A" 2>/dev/null | grep -q " T caml_unix_spawn$"; then
  emcc $CFLAGS -DCAML_NAME_SPACE -I "$SYSROOT/build/ocaml/runtime" -Dcaml_unix_spawn=caml_unix_spawn_fork \
    -c "$SYSROOT/build/ocaml/otherlibs/unix/spawn.c" -o _obj/spawn.b.o
  emar r "$UNIX_A" _obj/spawn.b.o
fi
emcc $CFLAGS -c ow.c -o _obj/ow.o
echo 'int ow_empty_side_module;' > _obj/empty.c
emcc -m64 -sSIDE_MODULE=1 -O2 _obj/empty.c -o out/empty.so
ocamlfind ocamlc -linkall -package unix,str,threads.posix,runtime_events,dynlink -linkpkg launcher.ml -o _obj/launcher.bc
WRAPS=""
for s in waitpid wait wait4 getpid getppid kill read readv poll select pipe pipe2 system posix_spawn \
         execv execve execvp execvpe; do
  WRAPS="$WRAPS -Wl,--wrap=$s"
done
link() {
  nice -n 19 ocaml-emcc --target wasm64 link _obj/launcher.bc -o out/ocamlrun.js --interpreted --dynlink --jspi \
    -l _obj/ow.o -- \
    -sMODULARIZE=1 -sEXPORT_NAME=createOcamlrun -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 \
    -sEXPORTED_RUNTIME_METHODS=FS,PROXYFS,callMain -lproxyfs.js \
    --js-library library_ow.js --pre-js pre.js $WRAPS "$@"
}
# the main module exports what plugins may call, but not the wrapped
# functions, whose originals are not linked
link >/dev/null 2>&1 || true
python3 -c '
import json, sys
wrapped = set(sys.argv[2].split())
names = [n for n in json.load(open(sys.argv[1])) if n.lstrip("_") not in wrapped]
json.dump(names, open("_obj/exports.json", "w"))
' out/.ocamlrun.ocaml-emcc/exports.json "$(echo $WRAPS | sed 's/-Wl,--wrap=//g')"
link -sEXPORTED_FUNCTIONS=@_obj/exports.json
