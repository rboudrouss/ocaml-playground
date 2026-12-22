#!/usr/bin/env bash
# clang, lld (wasm-ld) and llvm-ar run by the kernel: out/{clang,lld,llvm-ar}.{js,wasm},
# and out/clang-resource: clang's own headers
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
source ~/tools/emsdk/emsdk_env.sh >/dev/null 2>&1
source "$here/../runtime/kernel-flags.sh"
export PATH=$PATH:$HOME/tools/cmake-3.31.6-linux-x86_64/bin:$HOME/tools/ninja
VERSION=23.1.8
SHA=3c29e3e3f31b01df916fabbbf3590bb1901e6e88f96daa1891f9722a33916433
WORK=${WORK:-/tank/work/builds/ocaml-web/llvm}
JOBS=${JOBS:-3}
mkdir -p "$WORK" "$here/out"
src=$WORK/src
if [ ! -d "$src/llvm" ]; then
  tarball=$WORK/llvm-project-$VERSION.src.tar.xz
  [ -f "$tarball" ] || curl -fsSL -o "$tarball" \
    "https://github.com/llvm/llvm-project/releases/download/llvmorg-$VERSION/llvm-project-$VERSION.src.tar.xz"
  echo "$SHA  $tarball" | sha256sum -c --quiet
  mkdir -p "$src"
  tar -xf "$tarball" -C "$src" --strip-components=1
  for p in "$here"/patches/*.patch; do
    [ -e "$p" ] && patch -s -d "$src" -p1 < "$p"
  done
fi

tblgen=$WORK/tblgen
if [ ! -x "$tblgen/bin/clang-tblgen" ]; then
  cmake -G Ninja -S "$src/llvm" -B "$tblgen" -Wno-dev -DCMAKE_BUILD_TYPE=Release \
    -DLLVM_ENABLE_PROJECTS=clang -DLLVM_TARGETS_TO_BUILD=WebAssembly -DLLVM_INCLUDE_TESTS=OFF \
    -DLLVM_INCLUDE_BENCHMARKS=OFF -DLLVM_INCLUDE_EXAMPLES=OFF -DLLVM_ENABLE_ZLIB=OFF -DLLVM_ENABLE_ZSTD=OFF \
    -DLLVM_ENABLE_LIBXML2=OFF >/dev/null
  nice -n 19 ninja -C "$tblgen" -j "$JOBS" llvm-tblgen clang-tblgen llvm-min-tblgen | tail -5
fi

POSIX=$WORK/libow_posix.a
rm -f "$POSIX" && emar rcs "$POSIX" "$here/../runtime/_obj/ow_posix.o"
flags="-m64 -fwasm-exceptions -sSUPPORT_LONGJMP=wasm"
build=$WORK/build
if [ ! -f "$build/build.ninja" ]; then
  emcmake cmake -G Ninja -S "$src/llvm" -B "$build" -Wno-dev -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_C_FLAGS="$flags" -DCMAKE_CXX_FLAGS="$flags" \
    -DCMAKE_EXE_LINKER_FLAGS="$flags $POSIX $KERNEL_C_LINK_FLAGS -sSTACK_SIZE=16MB -sINITIAL_MEMORY=64MB" \
    -DLLVM_ENABLE_PROJECTS="clang;lld" -DLLVM_TARGETS_TO_BUILD=WebAssembly -DCMAKE_DISABLE_PRECOMPILE_HEADERS=ON \
    -DLLVM_DEFAULT_TARGET_TRIPLE=wasm64-unknown-emscripten -DLLVM_HOST_TRIPLE=wasm64-unknown-emscripten \
    -DLLVM_TABLEGEN="$tblgen/bin/llvm-tblgen" -DCLANG_TABLEGEN="$tblgen/bin/clang-tblgen" \
    -DLLVM_NATIVE_TOOL_DIR="$tblgen/bin" \
    -DLLVM_ENABLE_THREADS=OFF -DLLVM_ENABLE_ZLIB=OFF -DLLVM_ENABLE_ZSTD=OFF -DLLVM_ENABLE_LIBXML2=OFF \
    -DLLVM_ENABLE_LIBEDIT=OFF -DLLVM_ENABLE_LIBPFM=OFF -DLLVM_ENABLE_TERMINFO=OFF -DLLVM_ENABLE_CURL=OFF \
    -DLLVM_ENABLE_HTTPLIB=OFF -DLLVM_ENABLE_PIC=OFF -DLLVM_ENABLE_ASSERTIONS=OFF -DLLVM_ENABLE_BACKTRACES=OFF \
    -DLLVM_ENABLE_CRASH_OVERRIDES=OFF -DLLVM_INCLUDE_TESTS=OFF -DLLVM_INCLUDE_EXAMPLES=OFF \
    -DLLVM_INCLUDE_BENCHMARKS=OFF -DLLVM_INCLUDE_DOCS=OFF -DLLVM_INCLUDE_UTILS=OFF \
    -DCLANG_ENABLE_ARCMT=OFF -DCLANG_ENABLE_STATIC_ANALYZER=OFF -DCLANG_ENABLE_OBJC_REWRITER=OFF \
    -DCLANG_INCLUDE_TESTS=OFF -DCLANG_INCLUDE_DOCS=OFF -DCLANG_PLUGIN_SUPPORT=OFF -DCLANG_BUILD_TOOLS=OFF \
    -DCLANG_TOOL_C_INDEX_TEST_BUILD=OFF -DCLANG_TOOL_LIBCLANG_BUILD=OFF >/dev/null
fi
nice -n 19 ninja -C "$build" -j "$JOBS" clang lld llvm-ar
for p in clang lld llvm-ar; do
  cp -L "$build/bin/$p.js" "$here/out/$p.js"
  cp "$build/bin/$p.wasm" "$here/out/$p.wasm"
done
rm -rf "$here/out/clang-resource"
cp -r "$build/lib/clang/${VERSION%%.*}/include" "$here/out/clang-resource"
