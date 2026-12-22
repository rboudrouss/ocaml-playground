#!/usr/bin/env bash
# dune for the kernel: dune's sources, patched, built to wasm by ocaml-emcc
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
VERSION=3.24.2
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
WRAPS=""
for s in waitpid wait wait4 getpid getppid kill read readv poll select pipe pipe2 system posix_spawn \
         execv execve execvp execvpe; do
  WRAPS="$WRAPS -Wl,--wrap=$s"
done
mkdir -p "$here/out"
cd "$WORK"
OCAML_EMCC_JOBS=${OCAML_EMCC_JOBS:-3} nice -n 19 ocaml-emcc --target wasm64 build "$here/out/dune.js" --exe bin/main \
  --interpreted --jspi -l "$here/../runtime/_obj/ow.o" -- \
  -sMODULARIZE=1 -sEXPORT_NAME=createDune -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 \
  -sEXPORTED_RUNTIME_METHODS=FS,PROXYFS,callMain -lproxyfs.js \
  --js-library "$here/../runtime/library_ow.js" --pre-js "$here/../runtime/pre.js" $WRAPS
