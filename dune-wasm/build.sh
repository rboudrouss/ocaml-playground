#!/usr/bin/env bash
# dune for the kernel: dune's sources, patched, built to wasm by ocaml-emcc
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
VERSION=3.25.0
WORK=${OW_BUILD:-/tank/work/builds/ocaml-web}/dune-$VERSION
eval "$(opam env --switch=ocaml-web --set-switch)"
source ~/tools/emsdk/emsdk_env.sh >/dev/null 2>&1
if [ ! -f "$WORK/.patched" ]; then
  rm -rf "$WORK" "$WORK.tmp"
  mkdir -p "$WORK.tmp"
  (cd "$WORK.tmp" && opam source dune.$VERSION >/dev/null)
  mv "$WORK.tmp/dune.$VERSION" "$WORK"
  rmdir "$WORK.tmp"
  for p in "$here"/patches/*.patch; do patch -s -d "$WORK" -p1 < "$p"; done
  touch "$WORK/.patched"
fi
source "$here/../runtime/kernel-flags.sh"
mkdir -p "$here/out"
cd "$WORK"
OCAML_EMCC_JOBS=${OCAML_EMCC_JOBS:-3} nice -n 19 ocaml-emcc --target wasm64 build "$here/out/dune.js" --exe bin/main \
  --interpreted --jspi -l "$here/../runtime/_obj/ow.o" -- \
  -sEXPORT_NAME=createDune $KERNEL_LINK_FLAGS
