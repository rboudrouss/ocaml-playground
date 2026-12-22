# exports.py ocamlrun EXPORTS.json LIBC_SYMBOLS WRAPPED: what ocamlrun exports to side modules
# exports.py chost LIBC_SYMBOLS WRAPPED_LIBC: what chost exports to the C programs built in the page
import json
import sys

SKIP = ("__wasm_", "__em_", "__start_", "__stop_", "__dso_handle", "__stack_", "__heap_", "__data_end",
        "__global_base", "__memory_base", "__table_base", "__indirect_function_table", "_emscripten_",
        "__main_", "main", "__llvm_", "llvm_", "lprof", "__gcov_")


def libc(path, excluded):
    names = (l.strip() for l in open(path))
    return [n for n in names if n and not n.startswith(SKIP) and "." not in n and n not in excluded]


def ocamlrun(exports_json, symbols, wrapped):
    wrapped = set(wrapped.split())
    exports = json.load(open(exports_json))
    have = set(exports)
    exports += ["_" + n for n in libc(symbols, {"dlopen", "dlerror"})
                if "_" + n not in have and n.lstrip("_") not in wrapped]
    names = [n for n in exports if n.lstrip("_") not in wrapped]
    names += ["___wrap_" + n.lstrip("_") for n in exports if n.lstrip("_") in wrapped]
    return names


def chost(symbols, wrapped):
    wrapped = [n for n in wrapped.split() if n != "__wasi_fd_read"]
    names = ["_main", "___stack_pointer"] + ["_" + n for n in libc(symbols, set(wrapped))]
    return names + ["___wrap_" + n for n in wrapped]


mode, *args = sys.argv[1:]
json.dump(ocamlrun(*args) if mode == "ocamlrun" else chost(*args), sys.stdout)
