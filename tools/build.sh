#!/usr/bin/env bash
# C programs run by the kernel: out/{ocamlyacc,make,sed,gawk}.{js,wasm}
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
eval "$(opam env --switch=ocaml-web --set-switch)"
source ~/tools/emsdk/emsdk_env.sh >/dev/null 2>&1
source "$here/../runtime/kernel-flags.sh"
WORK=/tank/work/builds/ocaml-web/tools
OCAML_VERSION=$(ocamlc -version)
mkdir -p "$WORK" "$here/out"
CFLAGS=$(ocaml-emcc --target wasm64 env --cflags | tr " " "\n" | grep -vx -e -pthread -e -fPIC | tr "\n" " ")
POSIX=$WORK/libow_posix.a
rm -f "$POSIX" && emar rcs "$POSIX" "$here/../runtime/_obj/ow_posix.o"

ocaml_src=$WORK/ocaml-compiler.$OCAML_VERSION
[ -d "$ocaml_src" ] || opam source "ocaml-compiler.$OCAML_VERSION" --dir "$ocaml_src"
yacc=$ocaml_src/yacc
nice -n 19 emcc $CFLAGS -DNDEBUG -o "$here/out/ocamlyacc.js" \
  $(ls "$yacc"/*.c | grep -v wstr.c) "$POSIX" -sEXPORT_NAME=createOcamlyacc $KERNEL_C_LINK_FLAGS

# NAME VERSION SHA256 URL PROGRAM [CONFIGURE ARGS...]: a GNU package built with its configure script
autotool() {
  local name=$1 version=$2 sha=$3 url=$4 prog=$5
  shift 5
  local src=$WORK/$name-$version build=$WORK/$name-build
  if [ ! -d "$src" ]; then
    curl -sSfL "$url" -o "$WORK/$name.tar"
    echo "$sha  $WORK/$name.tar" | sha256sum -c --quiet
    tar xf "$WORK/$name.tar" -C "$WORK"
    rm "$WORK/$name.tar"
    for p in "$here"/patches/"$name"-*.patch; do
      [ -e "$p" ] && patch -s -d "$src" -p1 < "$p"
    done
  fi
  if [ ! -f "$build/config.status" ]; then
    rm -rf "$build" && mkdir -p "$build"
    (cd "$build" && CFLAGS="-O2 -m64 -fwasm-exceptions -sSUPPORT_LONGJMP=wasm" LDFLAGS="-m64 -fwasm-exceptions -sSUPPORT_LONGJMP=wasm" nice -n 19 emconfigure "$src/configure" \
      --build="$(cc -dumpmachine)" --host=wasm64-unknown-emscripten --disable-nls "$@" >/dev/null)
  fi
  rm -f "$build/$prog"
  (cd "$build" && nice -n 19 emmake make -j3 CCLD="emcc $POSIX $KERNEL_C_LINK_FLAGS" >/dev/null)
  cp "$build/$prog" "$here/out/$name.js"
  cp "$build/$prog.wasm" "$here/out/$name.wasm"
}

make_cv_synchronous_posix_spawn=yes autotool make 4.4.1 dd16fb1d67bfab79a72f5e8390735c49e3e8e70b4945a15ab1f81ddb78658fb3 \
  https://ftp.gnu.org/gnu/make/make-4.4.1.tar.gz make --disable-load --without-guile
autotool sed 4.9 6e226b732e1cd739464ad6862bd1a1aba42d7982922da7a53519631d24975181 \
  https://ftp.gnu.org/gnu/sed/sed-4.9.tar.xz sed/sed
autotool gawk 5.3.1 694db764812a6236423d4ff40ceb7b6c4c441301b72ad502bb5c27e00cd56f78 \
  https://ftp.gnu.org/gnu/gawk/gawk-5.3.1.tar.xz gawk --disable-extensions --disable-mpfr --without-readline
