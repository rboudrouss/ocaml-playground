# ocaml-playground: an OCaml IDE in the browser, its programs built to WebAssembly with ocaml-emcc
# (https://github.com/rboudrouss/ocaml-emcc) and run by a JavaScript kernel (kernel/).
#
#   make             the kernel's programs and images in out/ (TARGET=wasm32: out/wasm32/)
#   make runtime     ocamlrun, chost, the kernel's C wrappers and the REPL's toplevel
#   make ocamlc      the page's ocamlc (deps/ocaml), ocamldep, ocamllex and ocamlobjinfo
#   make tools       ocamlyacc, make, sed, gawk, coreutils, grep, diffutils, findutils and dash
#   make llvm        clang, wasm-ld and llvm-ar (needs cmake and ninja, the longest build)
#   make dune        dune (deps/dune)
#   make opam        the page's opam (opam-wasm/)
#   make lsp         ocaml-lsp-server (deps/ocaml-lsp-server)
#   make clibs       the C libraries of the page's cc (gmp, mpfr, zlib...), with ocaml-emcc's recipes
#   make bundle      the images of /opam and of the C headers
#   make compat      make TARGET=wasm32: the programs for browsers without memory64
#   make dev         the IDE at http://127.0.0.1:$(PORT)/
#   make site        the static site in web/dist
#   make deploy      out/ to the R2 bucket and the site to Cloudflare Workers (README.md)
#   make test        the kernel's tests in node
#   make test-pkgs   package installs in node (PKGS="...")
#   make e2e         the IDE in Chromium (against E2E_URL if set, else a dev server)
#   make env         this environment for a shell, eval "$(make -s env)"
#   make clean       out/ and web/dist, make distclean also $(BUILD)
#
# deps/ holds the changes to the projects built for the kernel, as patches applied to their
# release archives. They are programs, not libraries of a program, so ocaml-emcc's recipes
# do not apply, except to the C libraries (deps/recipes refines them). config.mk, not
# versioned, may set the variables below.

SHELL := bash
.SHELLFLAGS := -euo pipefail -c
.ONESHELL:
.DELETE_ON_ERROR:
.SECONDEXPANSION:
.PHONY: all compat runtime ocamlc tools llvm dune opam lsp clibs bundle index dev site deploy test test-pkgs e2e env clean distclean

all: runtime ocamlc tools llvm dune opam lsp clibs bundle

-include config.mk

## The toolchain #############################################################

# An opam switch with OCaml 5.5.2, dune, ocaml-emcc, the development version of c_of_ocaml,
# opam-0install, opam-format and the dependencies of ocaml-lsp-server
SWITCH ?= ocaml-playground
EMSDK ?= $(HOME)/tools/emsdk
# node 26 or later, taken from nvm if present
NODE_DIR ?= $(lastword $(sort $(wildcard $(HOME)/.nvm/versions/node/v2[6-9]*/bin)))
# Directories put first in PATH (cmake, ninja, pnpm...)
EXTRA_PATH ?=
PNPM ?= pnpm
# Sources, downloads and build trees, large for LLVM
BUILD ?= $(CURDIR)/_build
JOBS ?= $(shell echo $$(( ($$(nproc) + 1) / 2 )))
NICE ?= nice -n 19
PORT ?= 5190
# wasm64 (memory64, the 63-bit ints of the host) or wasm32 (31-bit ints, for browsers without
# memory64), each with its own build and output directories
TARGET ?= wasm64

ifeq ($(TARGET),wasm64)
OUT := out
WASM_M := -m64
MAXIMUM_MEMORY := 16GB
else ifeq ($(TARGET),wasm32)
override BUILD := $(BUILD)/wasm32
OUT := out/wasm32
WASM_M :=
MAXIMUM_MEMORY := 4GB
else
$(error TARGET is wasm64 or wasm32)
endif
export OW_TARGET := $(TARGET)
export OW_OUT := $(CURDIR)/$(OUT)

OPAM_SWITCH_PREFIX := $(shell opam var prefix --switch=$(SWITCH))
export OPAMSWITCH := $(SWITCH)
export OPAM_SWITCH_PREFIX EMSDK
export CAML_LD_LIBRARY_PATH := $(OPAM_SWITCH_PREFIX)/lib/stublibs:$(OPAM_SWITCH_PREFIX)/lib/ocaml/stublibs
export OCAML_TOPLEVEL_PATH := $(OPAM_SWITCH_PREFIX)/lib/toplevel
export OCAML_EMCC_JOBS := $(JOBS)
export PATH := $(if $(EXTRA_PATH),$(EXTRA_PATH):)$(if $(NODE_DIR),$(NODE_DIR):)$(OPAM_SWITCH_PREFIX)/bin:$(EMSDK):$(EMSDK)/upstream/emscripten:$(PATH)

SRC := $(BUILD)/src
OBJ := $(BUILD)/obj
export DL := $(BUILD)/dl
WASM := $(OUT)/wasm
INDEX := $(BUILD)/index.tar.gz
FETCH = scripts/fetch.sh $(@D) $($*_URL) $($*_SHA) deps/$*/patches

# The sources of a dependency, patched
$(SRC)/%/.fetched: $$(wildcard deps/$$*/patches/*.patch) scripts/fetch.sh
	$(FETCH)

env:
	@for v in PATH OPAMSWITCH OPAM_SWITCH_PREFIX CAML_LD_LIBRARY_PATH OCAML_TOPLEVEL_PATH EMSDK; do
	  printf 'export %s=%q\n' "$$v" "$${!v}"
	done

## The kernel's link flags ###################################################

comma := ,
# libc functions the kernel replaces (runtime/ow_posix.c), and OCaml primitives (runtime/ow.c)
WRAPPED_LIBC := waitpid wait wait4 getpid getppid kill __wasi_fd_read poll select pipe pipe2 system \
  posix_spawn posix_spawnp execv execve execvp execvpe fcntl signal sigaction
WRAPPED_COMPILED := $(WRAPPED_LIBC) caml_unix_spawn caml_unix_sigprocmask spawn_unix_byte
WRAPPED := $(WRAPPED_COMPILED) dlsym caml_dlsym caml_bytecode_interpreter
KERNEL_JS := runtime/library_ow.js runtime/pre.js
KERNEL_FLAGS := -sMODULARIZE=1 -sEXPORT_ES6=1 -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 \
  -sEXPORTED_RUNTIME_METHODS=FS,PROXYFS,callMain -lproxyfs.js \
  --js-library $(CURDIR)/runtime/library_ow.js --pre-js $(CURDIR)/runtime/pre.js
# an interpreted OCaml program, linked with $(OBJ)/ow.o
OCAML_LINK_FLAGS := $(KERNEL_FLAGS) $(addprefix -Wl$(comma)--wrap=,$(WRAPPED))
# a compiled OCaml program
COMPILED_LINK_FLAGS := $(KERNEL_FLAGS) $(addprefix -Wl$(comma)--wrap=,$(WRAPPED_COMPILED))
COMPILED := --jspi -l $(OBJ)/ow-compiled.o
# a C program, linked with $(OBJ)/libow_posix.a
C_LINK_FLAGS := $(WASM_M) -O2 -fwasm-exceptions -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=$(MAXIMUM_MEMORY) -sSTACK_SIZE=8MB -sJSPI \
  $(KERNEL_FLAGS) $(addprefix -Wl$(comma)--wrap=,$(WRAPPED_LIBC))
# a C program that forks: ASYNCIFY instead of JSPI, the kernel copies its memory
C_FORK_LINK_FLAGS := $(subst -sJSPI,-sASYNCIFY -sASYNCIFY_STACK_SIZE=1048576,$(C_LINK_FLAGS)) \
  -Wl,--wrap=fork -Wl,--wrap=vfork
# ocaml-emcc's C flags for the target, computed once
OE_CFLAGS = $(eval OE_CFLAGS := $$(or $$(shell env PATH='$$(PATH)' EMSDK=$$(EMSDK) OPAMSWITCH=$$(SWITCH) ocaml-emcc --target $(TARGET) env --cflags),$$(error ocaml-emcc env --cflags failed)))$(OE_CFLAGS)
C_CFLAGS = $(filter-out -pthread -fPIC,$(OE_CFLAGS))

## The runtime ###############################################################

runtime: $(WASM)/ocamlrun.wasm $(WASM)/chost.wasm $(OUT)/empty.so $(WASM)/repl.wasm

$(OBJ)/ow_posix.o: runtime/ow_posix.c runtime/ow.h
	mkdir -p $(@D)
	emcc $(OE_CFLAGS) -c $< -o $@

$(OBJ)/ow_caml.o: runtime/ow.c runtime/ow.h
	mkdir -p $(@D)
	emcc $(OE_CFLAGS) -c $< -o $@

# ocaml-emcc's interpreter, polling the kernel (deps/ocamlrun)
OCAML_RUNTIME = $(OPAM_SWITCH_PREFIX)/emcc-sysroot/$(TARGET)/build/ocaml/runtime
$(OBJ)/interp.o: $(OCAML_RUNTIME)/interp.c deps/ocamlrun/interp-poll.patch
	rm -rf $(OBJ)/interp
	mkdir -p $(OBJ)/interp/runtime
	cp $< $(OBJ)/interp/runtime/
	patch -s -d $(OBJ)/interp -p1 < deps/ocamlrun/interp-poll.patch
	emcc -I $(OCAML_RUNTIME) $(OE_CFLAGS) -DCAMLDLLIMPORT= -DIN_CAML_RUNTIME \
	  -Dcaml_bytecode_interpreter=__wrap_caml_bytecode_interpreter -c $(OBJ)/interp/runtime/interp.c -o $@

$(OBJ)/ow.o: $(OBJ)/ow_caml.o $(OBJ)/ow_posix.o $(OBJ)/interp.o
	emcc $(WASM_M) -r $^ -o $@

$(OBJ)/yield.o: runtime/yield.c runtime/ow.h
	mkdir -p $(@D)
	emcc $(OE_CFLAGS) -c $< -o $@

$(OBJ)/ow-compiled.o: $(OBJ)/ow_caml.o $(OBJ)/ow_posix.o $(OBJ)/yield.o
	emcc $(WASM_M) -r $^ -o $@

$(OBJ)/ow-repl.o: $(OBJ)/ow_caml.o $(OBJ)/ow_posix.o $(OBJ)/interp.o $(OBJ)/yield.o
	emcc $(WASM_M) -r $^ -o $@

$(OBJ)/libow_posix.a: $(OBJ)/ow_posix.o
	rm -f $@
	emar rcs $@ $<

$(OBJ)/chost.o: runtime/chost.c
	mkdir -p $(@D)
	emcc $(filter-out -pthread,$(OE_CFLAGS)) -c $< -o $@

$(OUT)/empty.so:
	mkdir -p $(@D) $(OBJ)
	echo 'int ow_empty_side_module;' > $(OBJ)/empty.c
	emcc $(WASM_M) -sSIDE_MODULE=1 -O2 $(OBJ)/empty.c -o $@

$(OBJ)/launcher.bc: runtime/launcher.ml
	mkdir -p $(@D)
	cp $< $(OBJ)/launcher.ml
	cd $(OBJ)
	ocamlfind ocamlc -linkall -package unix,str,threads.posix,runtime_events,dynlink -linkpkg launcher.ml -o launcher.bc

# the symbols of the C library, which ocamlrun and chost export to the side modules built in the page
PIC := $(EMSDK)/upstream/emscripten/cache/sysroot/lib/$(TARGET)-emscripten/pic
$(OBJ)/libc-symbols: $(OBJ)/ow_posix.o
	embuilder --pic $(if $(WASM_M),--wasm64) build libc libdlmalloc libclang_rt.builtins-legacysjlj
	$(EMSDK)/upstream/bin/llvm-nm --defined-only --extern-only --format=just-symbols \
	  $(PIC)/libc.a $(PIC)/libdlmalloc.a $(PIC)/libclang_rt.builtins-legacysjlj.a \
	  | grep -v ':$$' | sort -u > $@

# A first link gives the exports ocaml-emcc computes, the second exports the C library too
$(WASM)/ocamlrun.wasm: $(OBJ)/launcher.bc $(OBJ)/ow.o $(OBJ)/libc-symbols runtime/exports.py $(KERNEL_JS)
	mkdir -p $(@D)
	link() {
	  $(NICE) ocaml-emcc --target $(TARGET) link $(OBJ)/launcher.bc -o $(WASM)/ocamlrun.js --interpreted --dynlink --jspi \
	    -l $(OBJ)/ow.o -- -sEXPORT_NAME=createOcamlrun $(OCAML_LINK_FLAGS) "$$@"
	}
	link >/dev/null 2>&1 || true
	python3 runtime/exports.py ocamlrun $(WASM)/.ocamlrun.ocaml-emcc/exports.json $(OBJ)/libc-symbols "$(WRAPPED)" > $(OBJ)/exports.json
	link -sEXPORTED_FUNCTIONS=@$(OBJ)/exports.json

# the REPL's toplevel compiled, with the interpreter for the code it evaluates and, as ocamlrun,
# the stubs of the standard libraries and the C library for the packages' stubs
OCAML_STUBS := $(patsubst %,$(OCAML_RUNTIME)/../../../lib/lib%.a,unixbyt camlstrbyt threads camlruntime_eventsbyt)
$(OBJ)/repl-symbols: $(OBJ)/libc-symbols
	$(EMSDK)/upstream/bin/llvm-nm --defined-only --extern-only --format=just-symbols $(OCAML_STUBS) \
	  | grep -v ':$$' | sort -u - $< > $@

$(WASM)/repl.wasm: $(OBJ)/repl/repl.bc $(OBJ)/ow-repl.o $(OBJ)/repl-symbols runtime/exports.py $(KERNEL_JS)
	mkdir -p $(@D)
	link() {
	  $(NICE) ocaml-emcc --target $(TARGET) link $< -o $(WASM)/repl.js --arbitrary-bytecode interpreted --jspi \
	    -l $(OBJ)/ow-repl.o -- -sEXPORT_NAME=createRepl $(OCAML_LINK_FLAGS) \
	    -Wl,--whole-archive $(OCAML_STUBS) -Wl,--no-whole-archive "$$@"
	}
	link >/dev/null 2>&1 || true
	python3 runtime/exports.py ocamlrun $(WASM)/.repl.ocaml-emcc/exports.json $(OBJ)/repl-symbols "$(WRAPPED)" > $(OBJ)/repl-exports.json
	link -sEXPORTED_FUNCTIONS=@$(OBJ)/repl-exports.json

$(OBJ)/repl/repl.bc: runtime/repl.ml
	mkdir -p $(@D)
	cp $< $(@D)/
	cd $(@D)
	ocamlfind ocamlc -package compiler-libs.toplevel -linkpkg -linkall repl.ml -o repl.bc

$(WASM)/chost.wasm: $(OBJ)/chost.o $(OBJ)/ow_posix.o $(OBJ)/libc-symbols runtime/exports.py $(KERNEL_JS)
	mkdir -p $(@D)
	python3 runtime/exports.py chost $(OBJ)/libc-symbols "$(WRAPPED_LIBC)" > $(OBJ)/chost-exports.json
	$(NICE) emcc $(WASM_M) -O2 -fwasm-exceptions -sSUPPORT_LONGJMP=wasm $(OBJ)/chost.o $(OBJ)/ow_posix.o $(C_LINK_FLAGS) \
	  -sMAIN_MODULE=2 -sEXPORTED_FUNCTIONS=@$(OBJ)/chost-exports.json -o $(WASM)/chost.js

## OCaml (deps/ocaml) ########################################################

ocaml_VERSION := 5.5.2
ocaml_URL := https://github.com/ocaml/ocaml/releases/download/$(ocaml_VERSION)/ocaml-$(ocaml_VERSION).tar.gz
ocaml_SHA := bb3ffef5e4fce4f04915b9f254f570663311e1f227fd669aa87a5ef7de9a1523

OCAML_TOOLS := ocamldep ocamllex ocamlobjinfo
ocamlc: $(patsubst %,$(WASM)/%.wasm,ocamlc $(OCAML_TOOLS))

# The switch's configuration without a native compiler
$(OUT)/ocaml/ocamlc.byte: $(SRC)/ocaml/.fetched
	cd $(SRC)/ocaml
	unset MAKEFLAGS MFLAGS MAKELEVEL
	./configure -q --prefix=$(OPAM_SWITCH_PREFIX) --docdir=$(OPAM_SWITCH_PREFIX)/doc/ocaml \
	  --with-additional-stublibsdir --with-relative-libdir --enable-runtime-search \
	  --enable-runtime-search-target=fallback --disable-warn-error --disable-native-compiler
	$(NICE) make -j$(JOBS) coldstart
	$(NICE) make -j$(JOBS) ocamlc
	mkdir -p $(CURDIR)/$(OUT)/ocaml
	cp ocamlc $(CURDIR)/$(OUT)/ocaml/ocamlc.byte
	cp Makefile.config $(CURDIR)/$(OUT)/ocaml/Makefile.config

$(OBJ)/ocamlc.bc: $(OUT)/ocaml/ocamlc.byte
	mkdir -p $(@D)
	cp $< $@

$(OCAML_TOOLS:%=$(OBJ)/%.bc): $(OBJ)/%.bc: $(OPAM_SWITCH_PREFIX)/bin/%.byte
	mkdir -p $(@D)
	cp $< $@

$(WASM)/ocamlc.wasm: EXPORT_NAME := createOcamlc
$(WASM)/ocamldep.wasm: EXPORT_NAME := createOcamldep
$(WASM)/ocamllex.wasm: EXPORT_NAME := createOcamllex
$(WASM)/ocamlobjinfo.wasm: EXPORT_NAME := createOcamlobjinfo
$(patsubst %,$(WASM)/%.wasm,ocamlc $(OCAML_TOOLS)): $(WASM)/%.wasm: $(OBJ)/%.bc $(OBJ)/ow-compiled.o $(KERNEL_JS)
	mkdir -p $(@D)
	$(NICE) ocaml-emcc --target $(TARGET) link $< -o $(WASM)/$*.js $(COMPILED) \
	  -- -sEXPORT_NAME=$(EXPORT_NAME) $(COMPILED_LINK_FLAGS)

## C programs ################################################################

$(WASM)/ocamlyacc.wasm: $(SRC)/ocaml/.fetched $(OBJ)/libow_posix.a $(KERNEL_JS)
	mkdir -p $(@D)
	$(NICE) emcc $(C_CFLAGS) -DNDEBUG -o $(WASM)/ocamlyacc.js $(filter-out %/wstr.c,$(wildcard $(SRC)/ocaml/yacc/*.c)) \
	  $(OBJ)/libow_posix.a -sEXPORT_NAME=createOcamlyacc $(C_LINK_FLAGS)

GNU := make sed gawk coreutils grep diffutils findutils dash

make_URL := https://ftp.gnu.org/gnu/make/make-4.4.1.tar.gz
make_SHA := dd16fb1d67bfab79a72f5e8390735c49e3e8e70b4945a15ab1f81ddb78658fb3
make_PROGRAMS := make
make_CONFIGURE := --disable-load --without-guile
make_ENV := make_cv_synchronous_posix_spawn=yes

sed_URL := https://ftp.gnu.org/gnu/sed/sed-4.9.tar.xz
sed_SHA := 6e226b732e1cd739464ad6862bd1a1aba42d7982922da7a53519631d24975181
sed_PROGRAMS := sed/sed

gawk_URL := https://ftp.gnu.org/gnu/gawk/gawk-5.3.1.tar.xz
gawk_SHA := 694db764812a6236423d4ff40ceb7b6c4c441301b72ad502bb5c27e00cd56f78
gawk_PROGRAMS := gawk
gawk_CONFIGURE := --disable-extensions --disable-mpfr --without-readline

coreutils_URL := https://ftp.gnu.org/gnu/coreutils/coreutils-9.5.tar.xz
coreutils_SHA := cd328edeac92f6a665de9f323c93b712af1858bc2e0d88f3f7100469470a1b8a
coreutils_PROGRAMS := src/coreutils
coreutils_CONFIGURE := --enable-single-binary=symlinks --without-openssl --without-libgmp --without-selinux \
  --disable-acl --disable-xattr --disable-libcap --disable-libsmack --enable-no-install-program=stdbuf
coreutils_ENV := ac_cv_func_sethostname=yes

grep_URL := https://ftp.gnu.org/gnu/grep/grep-3.11.tar.xz
grep_SHA := 1db2aedde89d0dea42b16d9528f894c8d15dae4e190b59aecc78f5a951276eab
grep_PROGRAMS := src/grep
grep_CONFIGURE := --disable-perl-regexp

diffutils_URL := https://ftp.gnu.org/gnu/diffutils/diffutils-3.10.tar.xz
diffutils_SHA := 90e5e93cc724e4ebe12ede80df1634063c7a855692685919bfe60b556c9bd09e
diffutils_PROGRAMS := src/diff src/cmp

findutils_URL := https://ftp.gnu.org/gnu/findutils/findutils-4.10.0.tar.xz
findutils_SHA := 1387e0b67ff247d2abde998f90dfbf70c1491391a59ddfecb8ae698789f0a4f5
findutils_PROGRAMS := find/find xargs/xargs

dash_URL := http://gondor.apana.org.au/~herbert/dash/files/dash-0.5.13.6.tar.gz
dash_SHA := 26aac476f476cef391c600cb064417d82a5465d8fc7c4fd56158c276e86538c1
dash_PROGRAMS := src/dash
dash_CONFIGURE := --disable-tee --disable-memfd-create
dash_ENV := ac_cv_func_tee=yes ac_cv_func_memfd_create=yes
dash_LINK := $(C_FORK_LINK_FLAGS)

define gnu
$(1)_OUT := $$(foreach p,$$($(1)_PROGRAMS),$(WASM)/$$(notdir $$(p)).wasm)
$$($(1)_OUT) &: $(SRC)/$(1)/.fetched $(OBJ)/libow_posix.a scripts/autotool.sh $(KERNEL_JS)
	$$($(1)_ENV) TARGET=$(TARGET) WASM_M='$(WASM_M)' POSIX=$(OBJ)/libow_posix.a JOBS=$(JOBS) LINK_FLAGS='$$(or $$($(1)_LINK),$$(C_LINK_FLAGS))' \
	  $(NICE) scripts/autotool.sh $(SRC)/$(1) $(BUILD)/$(1) $(WASM) '$$($(1)_PROGRAMS)' $$($(1)_CONFIGURE)
endef
$(foreach t,$(GNU),$(eval $(call gnu,$(t))))

tools: $(WASM)/ocamlyacc.wasm $(foreach t,$(GNU),$($(t)_OUT))

## LLVM (deps/llvm) ##########################################################

llvm_VERSION := 23.1.8
llvm_URL := https://github.com/llvm/llvm-project/releases/download/llvmorg-$(llvm_VERSION)/llvm-project-$(llvm_VERSION).src.tar.xz
llvm_SHA := 3c29e3e3f31b01df916fabbbf3590bb1901e6e88f96daa1891f9722a33916433
LLVM_TOOLS := clang lld llvm-ar
LLVM_FLAGS := $(WASM_M) -fwasm-exceptions -sSUPPORT_LONGJMP=wasm
TBLGEN := $(BUILD)/llvm-tblgen

llvm: $(LLVM_TOOLS:%=$(WASM)/%.wasm) $(OUT)/clang-resource/stddef.h

# tblgen for the host, which the build for wasm runs
$(TBLGEN)/bin/clang-tblgen: $(SRC)/llvm/.fetched
	cmake -G Ninja -S $(SRC)/llvm/llvm -B $(TBLGEN) -Wno-dev -DCMAKE_BUILD_TYPE=Release \
	  -DLLVM_ENABLE_PROJECTS=clang -DLLVM_TARGETS_TO_BUILD=WebAssembly -DLLVM_INCLUDE_TESTS=OFF \
	  -DLLVM_INCLUDE_BENCHMARKS=OFF -DLLVM_INCLUDE_EXAMPLES=OFF -DLLVM_ENABLE_ZLIB=OFF -DLLVM_ENABLE_ZSTD=OFF \
	  -DLLVM_ENABLE_LIBXML2=OFF >/dev/null
	$(NICE) ninja -C $(TBLGEN) -j $(JOBS) llvm-tblgen clang-tblgen llvm-min-tblgen
	touch $@

$(LLVM_TOOLS:%=$(WASM)/%.wasm) $(OUT)/clang-resource/stddef.h &: $(TBLGEN)/bin/clang-tblgen $(OBJ)/libow_posix.a $(KERNEL_JS)
	emcmake cmake -G Ninja -S $(SRC)/llvm/llvm -B $(BUILD)/llvm -Wno-dev -DCMAKE_BUILD_TYPE=Release \
	  -DCMAKE_C_FLAGS="$(LLVM_FLAGS)" -DCMAKE_CXX_FLAGS="$(LLVM_FLAGS)" \
	  -DCMAKE_EXE_LINKER_FLAGS="$(LLVM_FLAGS) $(OBJ)/libow_posix.a $(C_LINK_FLAGS) -sSTACK_SIZE=16MB -sINITIAL_MEMORY=64MB" \
	  -DLLVM_ENABLE_PROJECTS="clang;lld" -DLLVM_TARGETS_TO_BUILD=WebAssembly -DCMAKE_DISABLE_PRECOMPILE_HEADERS=ON \
	  -DLLVM_DEFAULT_TARGET_TRIPLE=$(TARGET)-unknown-emscripten -DLLVM_HOST_TRIPLE=$(TARGET)-unknown-emscripten \
	  -DLLVM_TABLEGEN=$(TBLGEN)/bin/llvm-tblgen -DCLANG_TABLEGEN=$(TBLGEN)/bin/clang-tblgen \
	  -DLLVM_NATIVE_TOOL_DIR=$(TBLGEN)/bin \
	  -DLLVM_ENABLE_THREADS=OFF -DLLVM_ENABLE_ZLIB=OFF -DLLVM_ENABLE_ZSTD=OFF -DLLVM_ENABLE_LIBXML2=OFF \
	  -DLLVM_ENABLE_LIBEDIT=OFF -DLLVM_ENABLE_LIBPFM=OFF -DLLVM_ENABLE_TERMINFO=OFF -DLLVM_ENABLE_CURL=OFF \
	  -DLLVM_ENABLE_HTTPLIB=OFF -DLLVM_ENABLE_PIC=OFF -DLLVM_ENABLE_ASSERTIONS=OFF -DLLVM_ENABLE_BACKTRACES=OFF \
	  -DLLVM_ENABLE_CRASH_OVERRIDES=OFF -DLLVM_INCLUDE_TESTS=OFF -DLLVM_INCLUDE_EXAMPLES=OFF \
	  -DLLVM_INCLUDE_BENCHMARKS=OFF -DLLVM_INCLUDE_DOCS=OFF -DLLVM_INCLUDE_UTILS=OFF \
	  -DCLANG_ENABLE_ARCMT=OFF -DCLANG_ENABLE_STATIC_ANALYZER=OFF -DCLANG_ENABLE_OBJC_REWRITER=OFF \
	  -DCLANG_INCLUDE_TESTS=OFF -DCLANG_INCLUDE_DOCS=OFF -DCLANG_PLUGIN_SUPPORT=OFF -DCLANG_BUILD_TOOLS=OFF \
	  -DCLANG_TOOL_C_INDEX_TEST_BUILD=OFF -DCLANG_TOOL_LIBCLANG_BUILD=OFF >/dev/null
	rm -f $(foreach t,$(LLVM_TOOLS),$(BUILD)/llvm/bin/$(t) $(BUILD)/llvm/bin/$(t).js $(BUILD)/llvm/bin/$(t).wasm)
	$(NICE) ninja -C $(BUILD)/llvm -j $(JOBS) $(LLVM_TOOLS)
	mkdir -p $(WASM)
	for t in $(LLVM_TOOLS); do
	  cp -L $(BUILD)/llvm/bin/$$t.js $(WASM)/$$t.js
	  cp $(BUILD)/llvm/bin/$$t.wasm $(WASM)/$$t.wasm
	done
	rm -rf $(OUT)/clang-resource
	cp -r $(BUILD)/llvm/lib/clang/$(firstword $(subst ., ,$(llvm_VERSION)))/include $(OUT)/clang-resource

## OCaml programs ############################################################

dune_URL := https://github.com/ocaml/dune/releases/download/3.25.0/dune-3.25.0.tbz
dune_SHA := 1d706779fa8405769a1ae667e4baaf4220ed87ec9d8be9d4fea0cf75bd79013b

ocaml-lsp-server_URL := https://github.com/ocaml/ocaml-lsp/releases/download/1.28.1/lsp-1.28.1.tbz
ocaml-lsp-server_SHA := 12b52379b934d699673bd826ba16e20687555aedcefc55a39c68afbb620fba19

dune: $(WASM)/dune.wasm
opam: $(WASM)/opam.wasm
lsp: $(WASM)/ocamllsp.wasm

$(WASM)/dune.wasm: $(SRC)/dune/.fetched $(OBJ)/ow-compiled.o $(KERNEL_JS)
	cd $(SRC)/dune
	$(NICE) ocaml-emcc --target $(TARGET) build $(CURDIR)/$(WASM)/dune.js --exe bin/main $(COMPILED) \
	  -- -sEXPORT_NAME=createDune $(COMPILED_LINK_FLAGS)

# lev's bindings to libev replaced by an implementation on Unix.select
$(WASM)/ocamllsp.wasm: $(SRC)/ocaml-lsp-server/.fetched $(wildcard deps/ocaml-lsp-server/lev/*) $(OBJ)/ow-compiled.o $(KERNEL_JS)
	lev=$(SRC)/ocaml-lsp-server/submodules/lev/lev/src
	rm -f $$lev/lev_stubs.c $$lev/config.h
	cp deps/ocaml-lsp-server/lev/lev.ml deps/ocaml-lsp-server/lev/lev.mli $$lev/
	cd $(SRC)/ocaml-lsp-server
	$(NICE) ocaml-emcc --target $(TARGET) build $(CURDIR)/$(WASM)/ocamllsp.js --exe ocaml-lsp-server/bin/main \
	  $(COMPILED) -- -sEXPORT_NAME=createOcamllsp $(COMPILED_LINK_FLAGS)

OPAM_PORTS := -sUSE_ZLIB=1 -sUSE_BZIP2=1

$(OBJ)/unpack.o: opam-wasm/unpack.c
	mkdir -p $(@D)
	emcc $(OE_CFLAGS) $(OPAM_PORTS) -c $< -o $@

$(WASM)/opam.wasm: $(wildcard opam-wasm/bin/*) opam-wasm/dune-project $(OBJ)/unpack.o $(OBJ)/ow-compiled.o $(KERNEL_JS)
	cd opam-wasm
	$(NICE) ocaml-emcc --target $(TARGET) build $(CURDIR)/$(WASM)/opam.js --exe bin/main $(COMPILED) \
	  -l $(OBJ)/unpack.o -- -sEXPORT_NAME=createOpam $(OPAM_PORTS) $(COMPILED_LINK_FLAGS)

## C libraries ###############################################################

# for the packages built in the page (zarith, camlzip, sqlite3...): headers, static libraries
# and .pc files in the cc image
CLIBS := gmp mpfr zlib sqlite3 expat
CLIBS_DIR := $(BUILD)/clibs

clibs: $(CLIBS_DIR)/.built

$(CLIBS_DIR)/.built: $(wildcard deps/recipes/*/recipe.sh)
	$(NICE) ocaml-emcc --target $(TARGET) --sysroot $(CLIBS_DIR) --recipes $(CURDIR)/deps/recipes install $(CLIBS)
	touch $@

## Images ####################################################################

bundle: $(OUT)/bundle/base.tar.gz $(OUT)/bundle/cc.tar.gz

# /opam: the switch's compiler, stdlib and dune libraries
$(OUT)/bundle/base.tar.gz: bundle/make.mjs bundle/host.mjs kernel/tar.mjs $(OUT)/ocaml/ocamlc.byte $(OUT)/empty.so $(wildcard deps/packages/*/*.patch)
	node bundle/make.mjs $@

# the C headers of the page's clang, and the C libraries
$(OUT)/bundle/cc.tar.gz: bundle/cc.mjs kernel/cc.mjs kernel/tar.mjs $(OUT)/clang-resource/stddef.h $(CLIBS_DIR)/.built
	node bundle/cc.mjs $@ $(CLIBS_DIR) $(CLIBS)

## The site ##################################################################

web/node_modules/.modules.yaml: web/package.json web/pnpm-lock.yaml
	cd web
	$(PNPM) install --frozen-lockfile

dev: all web/node_modules/.modules.yaml
	cd web
	$(PNPM) exec vite --port $(PORT) --host 127.0.0.1

site: all web/node_modules/.modules.yaml
	cd web
	$(PNPM) run build

compat:
	$(MAKE) TARGET=wasm32 all

deploy: all compat web/node_modules/.modules.yaml
	cd web
	$(PNPM) run deploy

## Tests #####################################################################

$(INDEX):
	mkdir -p $(@D)
	curl -fsSL -o $@.part https://opam.ocaml.org/index.tar.gz
	mv $@.part $@

index:
	rm -f $(INDEX)
	$(MAKE) $(INDEX)

test: all $(INDEX)
	for t in tests/t-*.mjs; do
	  [ $$t = tests/t-pkgs.mjs ] && continue
	  echo "== $$t"
	  OW_INDEX=$(INDEX) node $$t
	done

test-pkgs: all $(INDEX)
	PKGS="$(PKGS)" OW_INDEX=$(INDEX) node tests/t-pkgs.mjs

E2E_URL ?=
e2e: all compat web/node_modules/.modules.yaml
	url=$(E2E_URL)
	if [ -z "$$url" ]; then
	  url=http://127.0.0.1:$(PORT)/
	  (cd web && exec node node_modules/vite/bin/vite.js --port $(PORT) --host 127.0.0.1 --strictPort --bypass-lock) > $(BUILD)/vite.log 2>&1 &
	  vite=$$!
	  trap "kill $$vite" EXIT
	  until curl -sf $$url >/dev/null; do
	    kill -0 $$vite 2>/dev/null || { cat $(BUILD)/vite.log; exit 1; }
	    sleep 1
	  done
	fi
	web/e2e/run.sh $$url

## Cleaning ##################################################################

clean:
	rm -rf out web/dist

distclean: clean
	rm -rf $(BUILD) opam-wasm/_build
