# ocaml-web

An OCaml IDE in the browser: an editor with ocaml-lsp, a terminal, dune, and an `opam` that fetches packages from opam-repository and builds them in the page.

Everything runs client-side in WebAssembly, built with ocaml-emcc. Programs are emscripten modules running in a small JavaScript kernel that provides processes, pipes and a shared file system.

## What runs in the page

| Program | Origin |
| --- | --- |
| `ocaml`, `ocamlc`, `ocamllex`, `ocamldep`… | bytecode of the host switch, on a generic `ocamlrun` built for wasm |
| `dune` | dune built for wasm, with spawn and the scheduler adapted to the kernel |
| `opam` | a small opam (opam-format, opam-0install) built for wasm: `update`, `install`, `remove`, `list`, `show` |
| `ocamllsp` | ocaml-lsp-server built for wasm, its libev replaced by `Unix.select` |
| `ocamlyacc`, `make`, `sed`, `awk`, `grep`, `find`, `xargs`, `diff`, `cmp`, coreutils | the C programs, built for the kernel |
| `sh`, `cat`, `cp`, `ls`, `tar`, `curl`… | JavaScript |

Packages are built from source: dune packages, packages built with `make` or with topkg (ocamlfind, ocamlbuild). Packages with C stubs fail for now. Bytecode executables of the host switch and those built in the page run as they are.

The project in `/work` and the installed packages are kept in IndexedDB.

## Requirements

| | |
| --- | --- |
| Browser | Chrome or Edge 137 or later (JSPI, memory64) |
| Node | 26 or later, for the tests |
| Build | an opam switch `ocaml-web` with OCaml 5.5, dune 3.25, ocaml-emcc, opam-0install, opam-format and the dependencies of ocaml-lsp-server, and emsdk in `~/tools/emsdk` |

## Building

```sh
runtime/build.sh     # ocamlrun and the kernel's C wrappers
tools/build.sh       # ocamlyacc, make, sed, gawk, coreutils, grep, diffutils, findutils
dune-wasm/build.sh
opam-wasm/build.sh
lsp-wasm/build.sh
node bundle/make.mjs # out/bundle/base.tar.gz: the compiler, the stdlib and dune's libraries
cd web && pnpm install && pnpm dev
```

`pnpm build` writes a static site to `web/dist`.

## Network

opam.ocaml.org and most source hosts do not send CORS headers. Downloads go through the proxy set in the settings (default: `/proxy/` of the dev server), except for raw.githubusercontent.com and api.github.com. Checksums are verified in the page, so the proxy needs no trust. A deployment needs its own proxy, restricted to the opam cache, the index and the source hosts.

## Tests

| | |
| --- | --- |
| `tests/t-*.mjs` | the kernel in node: ocamlc, the shell, dune, opam, ocaml-lsp, the C tools, package installs (`PKGS="…" node tests/t-pkgs.mjs`) |
| `web/e2e/*.mjs` | the IDE in Chromium with Playwright, against the dev server |
