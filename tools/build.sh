#!/usr/bin/env bash
# C programs run by the kernel: out/ocamlyacc.{js,wasm}
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
eval "$(opam env --switch=ocaml-web --set-switch)"
source ~/tools/emsdk/emsdk_env.sh >/dev/null 2>&1
source "$here/../runtime/kernel-flags.sh"
WORK=/tank/work/builds/ocaml-web/tools
OCAML_VERSION=$(ocamlc -version)
mkdir -p "$WORK" "$here/out"
CFLAGS=$(ocaml-emcc --target wasm64 env --cflags | tr " " "\n" | grep -vx -e -pthread -e -fPIC | tr "\n" " ")
POSIX="$here/../runtime/_obj/ow_posix.o"

ocaml_src=$WORK/ocaml-compiler.$OCAML_VERSION
[ -d "$ocaml_src" ] || opam source "ocaml-compiler.$OCAML_VERSION" --dir "$ocaml_src"
yacc=$ocaml_src/yacc
nice -n 19 emcc $CFLAGS -DNDEBUG -o "$here/out/ocamlyacc.js" \
  $(ls "$yacc"/*.c | grep -v wstr.c) "$POSIX" -sEXPORT_NAME=createOcamlyacc $KERNEL_C_LINK_FLAGS

make_version=4.4.1
make_src=$WORK/make-$make_version
if [ ! -d "$make_src" ]; then
  curl -sSfL "https://ftp.gnu.org/gnu/make/make-$make_version.tar.gz" -o "$WORK/make.tar.gz"
  echo "dd16fb1d67bfab79a72f5e8390735c49e3e8e70b4945a15ab1f81ddb78658fb3  $WORK/make.tar.gz" | sha256sum -c --quiet
  tar xzf "$WORK/make.tar.gz" -C "$WORK"
  for p in "$here"/patches/make-*.patch; do patch -s -d "$make_src" -p1 < "$p"; done
fi
make_build=$WORK/make-build
if [ ! -f "$make_build/src/main.o" ]; then
  rm -rf "$make_build" && mkdir -p "$make_build"
  (cd "$make_build" && CFLAGS="-O2 -m64" LDFLAGS="-m64" make_cv_synchronous_posix_spawn=yes nice -n 19 emconfigure \
    "$make_src/configure" --host=wasm64-unknown-emscripten --disable-nls --disable-load --without-guile >/dev/null &&
    nice -n 19 emmake make -j3 >/dev/null)
fi
(cd "$make_build" && nice -n 19 emcc -o "$here/out/make.js" src/*.o lib/libgnu.a "$POSIX" -sEXPORT_NAME=createMake $KERNEL_C_LINK_FLAGS)
