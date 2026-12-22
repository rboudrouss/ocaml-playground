# sourced: KERNEL_LINK_FLAGS are the emcc flags of a program run by the kernel
ow_runtime=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
KERNEL_WRAPPED="waitpid wait wait4 getpid getppid kill read readv poll select pipe pipe2 system posix_spawn execv execve execvp execvpe caml_unix_spawn caml_unix_sigprocmask spawn_unix_byte"
KERNEL_LINK_FLAGS="-sMODULARIZE=1 -sEXPORT_ES6=1 -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 -sEXPORTED_RUNTIME_METHODS=FS,PROXYFS,callMain -lproxyfs.js --js-library $ow_runtime/library_ow.js --pre-js $ow_runtime/pre.js"
for s in $KERNEL_WRAPPED; do KERNEL_LINK_FLAGS="$KERNEL_LINK_FLAGS -Wl,--wrap=$s"; done
