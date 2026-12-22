# ocaml-web

An OCaml IDE in the browser: an editor with ocaml-lsp, a terminal, dune, and an `opam` that fetches packages from opam-repository and builds them in the page.

Everything runs client-side in WebAssembly, built with ocaml-emcc. Programs are emscripten modules running in a small JavaScript kernel that provides processes, pipes and a shared file system.

## What runs in the page

| Program | Origin |
| --- | --- |
| `ocaml`, `ocamlc`, `ocamllex`, `ocamldep`… | bytecode of the host switch, on a generic `ocamlrun` built for wasm. `ocamlc` is rebuilt without a native compiler (`architecture: none`) and reads the primitives of wasm stub libraries |
| `dune` | dune built for wasm, with spawn and the scheduler adapted to the kernel |
| `opam` | a small opam (opam-format, opam-0install) built for wasm: `update`, `install`, `remove`, `list`, `show` |
| `ocamllsp` | ocaml-lsp-server built for wasm, its libev replaced by `Unix.select` |
| `sh` | dash, whose `fork` the kernel emulates by copying the process (ASYNCIFY) |
| `ocamlyacc`, `make`, `sed`, `awk`, `grep`, `find`, `xargs`, `diff`, `cmp`, GNU coreutils | the C programs, built for the kernel |
| `cc`, `gcc` | clang and wasm-ld 23 built for the kernel: objects are wasm64, libraries and executables are side modules |
| `tar`, `curl`, `which`, `uname`, `pkg-config` | JavaScript |

Packages are built from source: dune packages, packages built with `make` or with topkg (ocamlfind, ocamlbuild), and their C stubs. Stubs are loaded by `ocamlrun` with `dlopen` and use its C library. Packages that need a system library (gmp, libffi…) fail. Bytecode executables of the host switch and those built in the page run as they are, so do C executables built in the page.

The project in `/work` and the installed packages are kept in IndexedDB.

## Requirements

| | |
| --- | --- |
| Browser | Chrome or Edge 137 or later (JSPI, memory64) |
| Node | 26 or later, for the tests |
| Build | an opam switch `ocaml-web` with OCaml 5.5.2, dune 3.25, ocaml-emcc, opam-0install, opam-format and the dependencies of ocaml-lsp-server, emsdk in `~/tools/emsdk`, cmake, ninja and pnpm |

## Building

```sh
make       # the kernel's programs and images in out/
make dev   # the IDE at http://127.0.0.1:5190/
make site  # the static site in web/dist
```

The Makefile lists its targets and variables (`SWITCH`, `EMSDK`, `BUILD`, `JOBS`…), which an unversioned `config.mk` may set. LLVM is by far the longest build and needs the most disk.

`deps/` holds the changes to the projects built for the kernel (OCaml, dune, ocaml-lsp-server, GNU make, findutils, dash), as patches applied to their release archives. They are programs, not libraries of an OCaml program, so ocaml-emcc's recipes do not apply.

## Deploying

The site is [ocaml.rboud.com](https://ocaml.rboud.com/). `make deploy` uploads the kernel's programs and images to the R2 bucket `ocaml-wasm` (`ocaml-wasm.rboud.com`, `BUCKET` and `ASSETS_URL` to change them), under a directory named after their hash, then deploys the site and its proxy (`cloudflare.js`) as the Worker `ocaml-playground`. The bucket needs a custom domain and a CORS policy allowing the site's origin.

## Network

opam.ocaml.org and most source hosts do not send CORS headers. Downloads go through the proxy set in the settings (default: `/proxy/` of the site), except for raw.githubusercontent.com and api.github.com. Checksums are verified in the page, so the proxy needs no trust. The deployed proxy serves only same-origin requests to opam.ocaml.org and a few source hosts (`web/cloudflare.js`).

## Tests

| | |
| --- | --- |
| `make test` | the kernel in node (`tests/`): ocamlc, the shell, dune, opam, ocaml-lsp, the C tools, C stubs |
| `make test-pkgs PKGS="…"` | package installs in node |
| `make e2e` | the IDE in Chromium with Playwright (`web/e2e/`), against a dev server or `E2E_URL` |

## License

MIT (`LICENSE`), except `deps/`, under the licenses of the projects it changes. The built programs keep their own licenses.
