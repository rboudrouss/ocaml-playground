#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
eval "$(opam env --switch=ocaml-web --set-switch)"
source ~/tools/emsdk/emsdk_env.sh >/dev/null 2>&1
source "$here/../runtime/kernel-flags.sh"
PORTS="-sUSE_ZLIB=1 -sUSE_BZIP2=1"
mkdir -p "$here/_obj" "$here/out"
emcc $(ocaml-emcc --target wasm64 env --cflags) $PORTS -c "$here/unpack.c" -o "$here/_obj/unpack.o"
cd "$here"
OCAML_EMCC_JOBS=${OCAML_EMCC_JOBS:-3} nice -n 19 ocaml-emcc --target wasm64 build "$here/out/opam.js" --exe bin/main \
  --interpreted --jspi -l "$here/../runtime/_obj/ow.o" -l "$here/_obj/unpack.o" -- \
  -sEXPORT_NAME=createOpam $PORTS $KERNEL_LINK_FLAGS
