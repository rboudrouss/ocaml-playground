#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>

/* chost PROGRAM ARGV0 ARGS...: runs a C program built in the page (a side module) */
int main(int argc, char **argv)
{
  void *h;
  int (*with_args)(int, char **);
  int (*without_args)(void);
  if (argc < 3) return 127;
  h = dlopen(argv[1], RTLD_NOW | RTLD_GLOBAL);
  if (h == NULL) {
    fprintf(stderr, "%s: %s\n", argv[2], dlerror());
    return 127;
  }
  with_args = (int (*)(int, char **))dlsym(h, "__main_argc_argv");
  if (with_args != NULL) exit(with_args(argc - 2, argv + 2));
  without_args = (int (*)(void))dlsym(h, "__original_main");
  if (without_args == NULL) without_args = (int (*)(void))dlsym(h, "main");
  if (without_args == NULL) {
    fprintf(stderr, "%s: no main function\n", argv[2]);
    return 127;
  }
  exit(without_args());
}
