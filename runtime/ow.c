#define CAML_INTERNALS
#include <dlfcn.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include <caml/alloc.h>
#include <caml/fail.h>
#include <caml/memory.h>
#include <caml/mlvalues.h>
#include <caml/signals.h>
#include <caml/unixsupport.h>

#include "ow.h"


static char **ow_strvec(value arr)
{
  mlsize_t n = Wosize_val(arr);
  char **v = malloc(sizeof(char *) * (n + 1));
  for (mlsize_t i = 0; i < n; i++) v[i] = strdup(String_val(Field(arr, i)));
  v[n] = NULL;
  return v;
}

static void free_vect(char **v)
{
  if (v == NULL) return;
  for (char **p = v; *p != NULL; p++) free(*p);
  free(v);
}

CAMLprim value __wrap_caml_unix_spawn(value executable, value args, value optenv, value usepath, value redirect)
{
  CAMLparam5(executable, args, optenv, usepath, redirect);
  char **argv = ow_strvec(args);
  char **envp = Is_some(optenv) ? ow_strvec(Some_val(optenv)) : NULL;
  char *path = strdup(String_val(executable));
  int fds[3];
  int pid;
  for (int i = 0; i < 3; i++) fds[i] = Int_val(Field(redirect, i));
  caml_enter_blocking_section();
  pid = ow_spawn(path, Bool_val(usepath), argv, envp, NULL, fds);
  caml_leave_blocking_section();
  free(path);
  free_vect(argv);
  free_vect(envp);
  if (pid < 0) {
    errno = -pid;
    caml_uerror("create_process", executable);
  }
  CAMLreturn(Val_long(pid));
}

CAMLprim value __wrap_caml_unix_sigprocmask(value cmd, value sigs)
{
  return Val_emptylist;
}

static char **ow_list(value l)
{
  int n = 0;
  for (value c = l; Is_block(c); c = Field(c, 1)) n++;
  char **v = malloc((n + 1) * sizeof(char *));
  n = 0;
  for (value c = l; Is_block(c); c = Field(c, 1)) v[n++] = (char *)String_val(Field(c, 0));
  v[n] = NULL;
  return v;
}

/* the primitive of the opam library spawn (env, cwd, prog, argv, stdin, stdout, stderr, ...) */
CAMLprim value __wrap_spawn_unix_byte(value *argv)
{
  value v_env = argv[0], v_cwd = argv[1], v_prog = argv[2];
  char **args = ow_list(argv[3]);
  char **env = Is_block(v_env) ? ow_list(Field(v_env, 0)) : NULL;
  int fds[3] = { Int_val(argv[4]), Int_val(argv[5]), Int_val(argv[6]) };
  char *prog = strdup(String_val(v_prog));
  char *cwd = Is_block(v_cwd) && Tag_val(v_cwd) == 0 ? strdup(String_val(Field(v_cwd, 0))) : NULL;
  char **args_copy, **env_copy = NULL;
  int n, pid;
  for (n = 0; args[n]; n++);
  args_copy = malloc((n + 1) * sizeof(char *));
  for (int i = 0; i <= n; i++) args_copy[i] = args[i] ? strdup(args[i]) : NULL;
  if (env) {
    for (n = 0; env[n]; n++);
    env_copy = malloc((n + 1) * sizeof(char *));
    for (int i = 0; i <= n; i++) env_copy[i] = env[i] ? strdup(env[i]) : NULL;
  }
  free(args);
  free(env);
  caml_enter_blocking_section();
  pid = ow_spawn(prog, 0, args_copy, env_copy, cwd, fds);
  caml_leave_blocking_section();
  for (char **p = args_copy; *p; p++) free(*p);
  free(args_copy);
  if (env_copy) {
    for (char **p = env_copy; *p; p++) free(*p);
    free(env_copy);
  }
  free(prog);
  free(cwd);
  if (pid < 0) unix_error(-pid, "spawn", argv[2]);
  return Val_int(pid);
}

extern int ow_js_poll(void);
extern void ow_js_yield(void);

/* called now and then, by the interpreter (deps/ocamlrun) or after a minor GC (yield.c) */
void ow_poll(void)
{
  if (ow_js_poll()) ow_js_yield();
  ow_signalled();
}

/* the stub libraries linked into the runtime are empty side modules */
extern void *__real_dlsym(void *h, const char *name);
void *__wrap_dlsym(void *h, const char *name)
{
  char wrapped[256];
  void *p = __real_dlsym(h, name);
  if (p != NULL || h == RTLD_DEFAULT) return p;
  p = __real_dlsym(RTLD_DEFAULT, name);
  if (p != NULL || snprintf(wrapped, sizeof wrapped, "__wrap_%s", name) >= (int)sizeof wrapped) return p;
  return __real_dlsym(RTLD_DEFAULT, wrapped);
}

/* a stub defined without parameters (value f()) is called with one, which wasm refuses */
extern void *ow_js_adapt_primitive(void *p);
extern void *__real_caml_dlsym(void *h, const char *name);
void *__wrap_caml_dlsym(void *h, const char *name)
{
  void *p = __real_caml_dlsym(h, name);
  return p == NULL ? NULL : ow_js_adapt_primitive(p);
}
