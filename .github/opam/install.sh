#!/usr/bin/env bash
# The opam switch ocaml-playground of the README: OCaml 5.5.2, the packages of packages and ocaml-emcc.
# Run again on a partial switch restored from the cache, it installs what is missing.
set -euo pipefail
export OPAMYES=1 OPAMCONFIRMLEVEL=unsafe-yes OPAMJOBS=${OPAMJOBS:-$(nproc)}
dir=$(cd "$(dirname "$0")" && pwd)
S=--switch=ocaml-playground

if [ -f "${OPAMROOT:-$HOME/.opam}/config" ]; then
  opam update --repositories
else
  opam init --bare --disable-sandboxing --no-setup
fi
opam switch list --short | grep -qx ocaml-playground || opam switch create ocaml-playground ocaml-base-compiler.5.5.2
# c_of_ocaml 0.2.0 from git until it is in opam-repository
opam pin add $S --no-action c_of_ocaml.0.2.0 git+https://github.com/rboudrouss/C_of_ocaml.git#master
opam pin add $S --no-action ocaml-emcc git+https://github.com/rboudrouss/ocaml-emcc.git#main
opam install $S c_of_ocaml ocaml-emcc $(cat "$dir/packages")
opam clean $S --download-cache --logs
