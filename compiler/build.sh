#!/usr/bin/env bash
# out/ocamlc.byte and out/Makefile.config: the switch's ocamlc without a native compiler,
# able to check the primitives of wasm stub libraries
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
VERSION=5.5.2
SHA=bb3ffef5e4fce4f04915b9f254f570663311e1f227fd669aa87a5ef7de9a1523
PREFIX=${PREFIX:-$OPAM_SWITCH_PREFIX}
WORK=${WORK:-/tank/work/builds/ocaml-web/compiler}
JOBS=${JOBS:-3}
mkdir -p "$WORK" "$here/out"
tarball=$WORK/ocaml-$VERSION.tar.gz
[ -f "$tarball" ] || curl -fsSL -o "$tarball" "https://github.com/ocaml/ocaml/releases/download/$VERSION/ocaml-$VERSION.tar.gz"
echo "$SHA  $tarball" | sha256sum -c --quiet
src=$WORK/ocaml-$VERSION
rm -rf "$src"
tar -xzf "$tarball" -C "$WORK"
for p in "$here"/patches/*.patch; do
  patch -s -d "$src" -p1 < "$p"
done
cd "$src"
./configure -q --prefix="$PREFIX" --docdir="$PREFIX/doc/ocaml" --with-additional-stublibsdir --with-relative-libdir \
  --enable-runtime-search --enable-runtime-search-target=fallback --disable-warn-error --disable-native-compiler
make -j"$JOBS" coldstart
make -j"$JOBS" ocamlc
cp ocamlc "$here/out/ocamlc.byte"
cp Makefile.config "$here/out/Makefile.config"
