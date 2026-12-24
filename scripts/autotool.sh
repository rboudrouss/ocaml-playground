#!/usr/bin/env bash
# autotool.sh SRC BUILD OUT 'PROGRAM...' [CONFIGURE ARG...]: a package with a configure script, built for
# the kernel, each PROGRAM (relative to BUILD) copied to OUT/NAME.{js,wasm}.
# From the environment: TARGET (wasm64 or wasm32), WASM_M, LINK_FLAGS, POSIX (the kernel's C wrappers) and JOBS.
set -euo pipefail
src=$1 build=$2 out=$3 programs=$4
shift 4
unset MAKEFLAGS MFLAGS MAKELEVEL
flags="${WASM_M-} -fwasm-exceptions -sSUPPORT_LONGJMP=wasm"
if [ ! "$build/config.status" -nt "$src/.fetched" ]; then
  rm -rf "$build"
  mkdir -p "$build"
  (cd "$build" && CFLAGS="-O2 $flags" LDFLAGS="$flags" emconfigure "$src/configure" \
    --build="$(cc -dumpmachine)" --host="${TARGET:-wasm64}-unknown-emscripten" --disable-nls "$@" >/dev/null)
fi
for p in $programs; do rm -f "$build/$p"; done
(cd "$build" && emmake make -j"${JOBS:-1}" CCLD="emcc $POSIX $LINK_FLAGS" >/dev/null)
mkdir -p "$out"
for p in $programs; do
  cp "$build/$p" "$out/$(basename "$p").js"
  cp "$build/$p.wasm" "$out/$(basename "$p").wasm"
done
