#!/usr/bin/env bash
# The opam switch ocaml-web of the README: OCaml 5.5.2, the packages of packages and ocaml-emcc.
# Run again on a partial switch restored from the cache, it installs what is missing.
set -euo pipefail
export OPAMYES=1 OPAMCONFIRMLEVEL=unsafe-yes OPAMJOBS=${OPAMJOBS:-$(nproc)}
dir=$(cd "$(dirname "$0")" && pwd)
S=--switch=ocaml-web

if [ -f "${OPAMROOT:-$HOME/.opam}/config" ]; then
  opam update --repositories
else
  opam init --bare --disable-sandboxing --no-setup
fi
opam switch list --short | grep -qx ocaml-web || opam switch create ocaml-web ocaml-base-compiler.5.5.2
opam pin add $S --no-action ocaml-emcc git+https://github.com/rboudrouss/ocaml-emcc.git#main
opam install $S ocaml-emcc $(cat "$dir/packages")
opam clean $S --download-cache --logs
