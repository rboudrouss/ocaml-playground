#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
VERSION=1.28.1
WORK=${OW_BUILD:-/tank/work/builds/ocaml-web}/ocaml-lsp-server-$VERSION
eval "$(opam env --switch=ocaml-web --set-switch)"
source ~/tools/emsdk/emsdk_env.sh >/dev/null 2>&1
if [ ! -f "$WORK/.patched" ]; then
  rm -rf "$WORK" "$WORK.tmp"
  mkdir -p "$WORK.tmp"
  (cd "$WORK.tmp" && opam source ocaml-lsp-server.$VERSION >/dev/null)
  mv "$WORK.tmp/ocaml-lsp-server.$VERSION" "$WORK"
  rmdir "$WORK.tmp"
  for p in "$here"/patches/*.patch; do patch -s -d "$WORK" -p1 < "$p"; done
  rm -f "$WORK/submodules/lev/lev/src/lev_stubs.c" "$WORK/submodules/lev/lev/src/config.h"
  cp "$here/lev/lev.ml" "$here/lev/lev.mli" "$WORK/submodules/lev/lev/src/"
  touch "$WORK/.patched"
fi
source "$here/../runtime/kernel-flags.sh"
mkdir -p "$here/out"
cd "$WORK"
OCAML_EMCC_JOBS=${OCAML_EMCC_JOBS:-3} nice -n 19 ocaml-emcc --target wasm64 build "$here/out/ocamllsp.js" \
  --exe ocaml-lsp-server/bin/main --interpreted --jspi -l "$here/../runtime/_obj/ow.o" -- \
  -sEXPORT_NAME=createOcamllsp $KERNEL_LINK_FLAGS
