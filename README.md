# ocaml-web

An OCaml IDE in the browser: a REPL on one file to try a library, and projects with an editor with ocaml-lsp, a terminal, dune, and an `opam` that fetches packages from opam-repository and builds them in the page.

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
| `cc`, `gcc` | clang and wasm-ld 23 built for the kernel: objects are wasm64, libraries and executables are side modules. `-lgmp`, `-lmpfr`, `-lz`, `-lsqlite3`, `-lexpat` and their `pkg-config` |
| `tar`, `curl`, `which`, `uname`, `pkg-config` | JavaScript |

Packages are built from source: dune packages, packages built with `make` or with topkg (ocamlfind, ocamlbuild), and their C stubs. Stubs are loaded by `ocamlrun` with `dlopen` and use its C library. The C libraries gmp, mpfr, zlib, sqlite3 and expat are there (zarith, camlzip, sqlite3…), built by ocaml-emcc's recipes. Packages that need another system library (libffi, openssl…) fail. Bytecode executables of the host switch and those built in the page run as they are, so do C executables built in the page.

The files in `/work` and the installed packages are kept in IndexedDB. Packages built against interfaces of the compiler and base libraries that a new version of the site changed are installed again when the page opens. A service worker keeps the page and each program once used, so later visits download nothing and work offline. It fetches a new version in the background, only the programs that changed among those used, then *New version* reloads with it.

## REPL

The page opens on the REPL: one OCaml file, evaluated phrase by phrase in a toplevel. Each value shows next to its line and in the results, the run stops at the first error. The file and its libraries are kept, in `/work/scratch`, and a share link opens them.

| | |
| --- | --- |
| Ctrl+Enter, *Run* | evaluates the file from the start, in a new session |
| Shift+Enter | evaluates the selection, or the line, in the current session |
| Prompt | evaluates an expression in the current session. Enter evaluates, Shift+Enter adds a line, Up and Down go through its history |
| *Stop*, Ctrl+C in the prompt | interrupts the evaluation, ends the session if it does not stop |
| Libraries | *Add* installs an opam package and loads its library, so does a `#require "name"` line in the file. The packages installed elsewhere are there too, removing one removes its package |

ppx rewriters are not applied in the REPL. *Project* switches to the files, dune projects and the terminal.

## Toplevel and terminal

*Toplevel* starts `ocaml` in the terminal, in the dune project of the open file with its libraries loaded (`dune top`), and topfind once ocamlfind is installed. Shift+Enter in the editor sends the selection, or the line, to it. *Run* stops the terminal's program first.

| Key | |
| --- | --- |
| Ctrl+C | interrupts the program, `Interrupted.` in the toplevel. Again if it does not stop |
| Ctrl+D | end of input, leaves the toplevel |
| Up, Down | history, one for the shell and one for the toplevel, kept across visits |
| Ctrl+W, Ctrl+K, Ctrl+U, Ctrl+←, Ctrl+→ | word and line editing |

Programs share one thread. OCaml programs hand over to the others every 50 ms, a C program does only when it waits for input or for a child.

## Files, links and sessions

| | |
| --- | --- |
| Import | files, folders and zip, tar or tar.gz archives, from the explorer or dropped on the page. Folders and archives go to a new folder when the name is taken |
| GitHub | a public repository or one of its folders, `owner/repo[@ref][:folder]` or its URL, fetched through jsDelivr. Also the URL of an archive |
| Download | a file, a folder or all files as a zip |
| Share | in the REPL, a link carrying the file and its libraries. In a project, a link carrying a file, its dune project or all files. Folders imported from GitHub can be referenced instead, then only the files changed since travel. Installed packages are installed again when the link opens. *Embed* gives an iframe |
| Examples | projects to add to your files, or to open from a link |
| (i) | versions of the programs, the commit of the site, what the browser supports, storage, the download proxy, the theme, shortcuts, deleting all data |

A link opens a temporary session: its files live in the tab and your saved files stay untouched. *Keep a copy* adds them to your files, *Back to my files* leaves.

| URL | Opens |
| --- | --- |
| `#files=…` | the files of a share link, compressed |
| `?open=SPEC` | a GitHub repository, one of its folders or an archive's URL, repeatable |
| `?pkg=NAME[.VERSION]` | an opam package installed on opening, repeatable |
| `?file=PATH` | the file shown, relative to `/work` |
| `?example=NAME` | an example (`hello`, `effects`, `cstubs`, `json`) |
| `?embed` | the editor and the terminal only, for an iframe |
| `?temp` | a temporary session with the starter project |
| `?repl`, `?project` | the REPL, the files |

## Requirements

| | |
| --- | --- |
| Browser | Chrome or Edge 137 or later (JSPI, memory64) |
| Memory | the programs running share half the memory of the device, 4 GB at most |
| Node | 26 or later, for the tests |
| Build | an opam switch `ocaml-web` with OCaml 5.5.2, dune 3.25, ocaml-emcc, opam-0install, opam-format and the dependencies of ocaml-lsp-server, emsdk in `~/tools/emsdk`, cmake, ninja and pnpm |

## Building

```sh
make       # the kernel's programs and images in out/
make dev   # the IDE at http://127.0.0.1:5190/
make site  # the static site in web/dist
```

The Makefile lists its targets and variables (`SWITCH`, `EMSDK`, `BUILD`, `JOBS`…), which an unversioned `config.mk` may set. LLVM is by far the longest build and needs the most disk.

`deps/` holds the changes to the projects built for the kernel (OCaml, the interpreter of ocaml-emcc's runtime, dune, ocaml-lsp-server, GNU make, findutils, dash), as patches applied to their release archives. They are programs, not libraries of an OCaml program, so ocaml-emcc's recipes do not apply. The C libraries are built by ocaml-emcc's recipes, refined in `deps/recipes`. `deps/packages/NAME.VERSION/` holds patches the page's opam applies to an opam package before building it.

## Deploying

The site is [ocaml.rboud.com](https://ocaml.rboud.com/). `make deploy` uploads the kernel's programs and images to the R2 bucket `ocaml-wasm` (`ocaml-wasm.rboud.com`, `BUCKET` and `ASSETS_URL` to change them), under a directory named after their hash, then deploys the site and its proxy (`cloudflare.js`) as the Worker `ocaml-playground`. The bucket needs a custom domain and a CORS policy allowing the site's origin.

GitHub Actions (`.github/workflows/build.yml`) builds and tests each push and pull request, and deploys main with the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The deployed `version.json` records the commit of the programs, so a push changing only the site redeploys it with them. The opam switch and LLVM come from the cache, which `.github/opam/` and LLVM's part of the Makefile key. Every Monday it rebuilds when ocaml-emcc has new commits. The e2e tests run against the site built and served in the runner, with the programs of the run or, for a change of the site only, those deployed. They stop at the first one if the site does not open.

## Network

opam.ocaml.org and most source hosts do not send CORS headers. Downloads go through the proxy set in the (i) panel (default: `/proxy/` of the site), except for raw.githubusercontent.com and api.github.com. Checksums are verified in the page, so the proxy needs no trust. The deployed proxy serves only same-origin requests to opam.ocaml.org and a few source hosts (`web/cloudflare.js`).

## Tests

| | |
| --- | --- |
| `make test` | the kernel in node (`tests/`): ocamlc, the shell, dune, opam, ocaml-lsp, the C tools, C stubs, the C libraries, signals, the REPL |
| `make test-pkgs PKGS="…"` | package installs in node, and a program using zarith, sqlite3 or camlzip |
| `make e2e` | the IDE in Chromium with Playwright (`web/e2e/`), against a dev server or `E2E_URL` |

## License

MIT (`LICENSE`), except `deps/`, under the licenses of the projects it changes. The built programs keep their own licenses.
