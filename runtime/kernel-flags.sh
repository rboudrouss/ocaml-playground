# sourced: KERNEL_LINK_FLAGS are the emcc flags of an OCaml program run by the kernel (with -l _obj/ow.o),
# KERNEL_C_LINK_FLAGS those of a C program (with _obj/ow_posix.o)
ow_runtime=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
KERNEL_WRAPPED_LIBC="waitpid wait wait4 getpid getppid kill read readv __wasi_fd_read poll select pipe pipe2 system posix_spawn posix_spawnp execv execve execvp execvpe fcntl"
KERNEL_WRAPPED="$KERNEL_WRAPPED_LIBC caml_unix_spawn caml_unix_sigprocmask spawn_unix_byte dlsym"
kernel_flags="-sMODULARIZE=1 -sEXPORT_ES6=1 -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 -sEXPORTED_RUNTIME_METHODS=FS,PROXYFS,callMain -lproxyfs.js --js-library $ow_runtime/library_ow.js --pre-js $ow_runtime/pre.js"
KERNEL_LINK_FLAGS=$kernel_flags
for s in $KERNEL_WRAPPED; do KERNEL_LINK_FLAGS="$KERNEL_LINK_FLAGS -Wl,--wrap=$s"; done
KERNEL_C_LINK_FLAGS="-m64 -O2 -fwasm-exceptions -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=16GB -sSTACK_SIZE=8MB -sJSPI $kernel_flags"
for s in $KERNEL_WRAPPED_LIBC; do KERNEL_C_LINK_FLAGS="$KERNEL_C_LINK_FLAGS -Wl,--wrap=$s"; done
# a C program that forks: ASYNCIFY instead of JSPI, the kernel copies its memory
KERNEL_C_FORK_LINK_FLAGS="${KERNEL_C_LINK_FLAGS/-sJSPI/-sASYNCIFY -sASYNCIFY_STACK_SIZE=1048576} -Wl,--wrap=fork -Wl,--wrap=vfork"
