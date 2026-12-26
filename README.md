# ocaml-playground

An OCaml IDE that runs in the browser, deployed at [ocaml.rboud.com](https://ocaml.rboud.com/).

The OCaml compiler and toplevel, dune, ocaml-lsp, a shell and an `opam` that builds packages from source are compiled to WebAssembly and run in the page.

## Features

- **REPL**: a single OCaml file evaluated phrase by phrase. Values show next to their line. opam libraries are added with *Add* in Libraries or with `#require "name"`.
- **Projects**: a file explorer, an editor with ocaml-lsp (errors, types, completion), a terminal with `sh` and dune.
- **opam**: `opam install` fetches packages from opam-repository and builds them, C stubs included. The package index is fetched in the background on the first visit, except in an iframe. gmp, mpfr, zlib, sqlite3 and expat are available, so zarith, camlzip and sqlite3 work.
- **A C compiler**: `cc` (clang and wasm-ld) for C stubs and C programs.
- **Persistence**: the files and installed packages are kept in IndexedDB. A service worker caches the page and the programs used, so later visits work offline.
- **Sharing**: share links carry a file, a project or the REPL with its libraries. Files can be imported from GitHub or from zip and tar archives, and the editor can be embedded in an iframe.

## Browser support

The site runs in Chrome or Edge 137+ and Firefox 153+. It needs WebAssembly JSPI and memory64.

Safari 27+ and iOS 27+ have JSPI but no memory64 yet. They get a compatibility mode with programs built for wasm32, where OCaml is a 32-bit OCaml. `int` has 31 bits (`max_int` is 2³⁰−1), arrays hold about 4 million elements at most and strings 16 MB. Packages that need a 64-bit `int` fail to build. Installed packages are kept apart from those of the main build. `?wasm32` forces this mode in any browser.

The programs share half of the device's memory, 4 GB at most.

On a phone the page has only the REPL, with its results under the code and long lines wrapped. Packages and About open from a bar at the bottom. While the keyboard is open, a bar above it gives the symbols of OCaml a phone's keyboard hides.

## Usage

### REPL

The page opens on the REPL. The file and its libraries are saved in `/work/scratch`.

| Shortcut | Action |
| --- | --- |
| Ctrl+Enter or *Run* | Run the whole file in a new session |
| Shift+Enter | Run the selection or the current line |
| Prompt | Run an expression in the current session (Up/Down for history) |
| *Stop* or Ctrl+C | Interrupt the evaluation |
| Alt+Z | Wrap long lines in the editors, or stop |

ppx rewriters are not applied in the REPL. Click *Project* to switch to the files and the terminal.

### Projects and terminal

*Toplevel* starts `ocaml` in the terminal with the libraries of the dune project of the open file (`dune top`). Shift+Enter in the editor sends the selection or the line to it.

The terminal supports Ctrl+C, Ctrl+D, history (Up/Down) and the usual line editing (Ctrl+W, Ctrl+K, Ctrl+U, Ctrl+←/→).

Available commands include `ocaml`, `ocamlc`, `ocamllex`, `ocamlyacc`, `dune`, `opam`, `cc`, `make`, `sed`, `awk`, `grep`, `find`, `diff`, `tar`, `curl` and the GNU coreutils.

### URL parameters

| Parameter | Effect |
| --- | --- |
| `?open=owner/repo[@ref][:folder]` | Open a GitHub repository, a folder of it, or an archive URL |
| `?pkg=NAME[.VERSION]` | Install an opam package on load |
| `?file=PATH` | Show this file (relative to `/work`). With `?open`, `?example` or shared files, an `.ml` file opens in the REPL |
| `?example=NAME` | Open an example: `hello`, `effects`, `cstubs`, `json` |
| `?repl`, `?project` | Open the REPL or the files. Without them, a link opening files shows the project |
| `?temp` | Open a temporary session with the starter project |
| `?embed` | Show only the editor and the terminal, for an iframe |
| `?wasm32` | Use the compatibility mode (wasm32 programs) |

`?open` and `?pkg` can be repeated. A link opens a temporary session that leaves the saved files untouched. *Keep a copy* adds its files to them.

## How it works

The programs are built with [ocaml-emcc](https://github.com/rboudrouss/ocaml-emcc) and run as emscripten modules in a small JavaScript kernel. The kernel provides processes, pipes and a shared file system.

- `ocamllsp`, `dune`, `opam` (built on opam-format and opam-0install), `ocamlc`, `ocamldep`, `ocamllex` and `ocamlobjinfo` are compiled to wasm through C ([c_of_ocaml](https://github.com/rboudrouss/C_of_ocaml)), with small patches.
- The REPL's toplevel is compiled the same way, with the bytecode interpreter linked in for the code it evaluates.
- `ocaml`, the other OCaml tools and the programs you build are bytecode running on an `ocamlrun` built for wasm.
- `sh` is dash. The kernel emulates `fork` by copying the process.
- `cc` is clang and wasm-ld 23 built for the kernel.

Downloads from opam.ocaml.org and most source hosts go through a CORS proxy (`web/cloudflare.js`). Checksums are verified in the page, so the proxy does not need to be trusted.

## Development

### Prerequisites

- an opam switch `ocaml-playground` with OCaml 5.5.2, dune 3.25, ocaml-emcc, opam-0install, opam-format and the dependencies of ocaml-lsp-server
- the development version of c_of_ocaml in that switch: `opam pin add c_of_ocaml.0.2.0 git+https://github.com/rboudrouss/C_of_ocaml.git`
- emsdk in `~/tools/emsdk`
- cmake, ninja, pnpm
- Node 26+ for the tests

### Building

```sh
make         # build the programs into out/
make compat  # build the wasm32 programs into out/wasm32/ (TARGET=wasm32)
make dev     # run the IDE at http://127.0.0.1:5190/
make site    # build the static site into web/dist
```

The top of the `Makefile` lists all targets and variables (`SWITCH`, `EMSDK`, `BUILD`, `JOBS`…). An untracked `config.mk` may set the variables. LLVM is by far the longest build and needs the most disk.

### Tests

```sh
make test                         # the kernel and the tools in node
make test-pkgs PKGS="zarith ..."  # package installs in node
make e2e                          # the IDE in Chromium with Playwright
```

`make test TARGET=wasm32` runs the node tests on the wasm32 programs.

### Repository layout

| Path | Contents |
| --- | --- |
| `kernel/` | the JavaScript kernel |
| `runtime/` | the glue between the OCaml programs and the kernel, and the REPL's toplevel |
| `bundle/` | the images of `/opam` and of the C headers |
| `opam-wasm/` | the opam built for the page |
| `deps/` | patches to the projects built for the kernel, and to some opam packages (`deps/packages/`) |
| `web/` | the IDE (React, CodeMirror) |
| `tests/` | the node tests |

## Deployment

`make deploy` uploads the programs to the R2 bucket `ocaml-wasm` and deploys the site and its proxy as the Cloudflare Worker `ocaml-playground`.

GitHub Actions builds and tests every push, for wasm64 and wasm32, and deploys `main`. It needs the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets. A push that changes only the site redeploys it with the programs already deployed.

## License

MIT (see `LICENSE`), except `deps/`, which follows the licenses of the projects it patches. The built programs keep their own licenses.
