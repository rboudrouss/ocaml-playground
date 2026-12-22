# mpfr without its thread-local caches, which the side modules built in the page cannot hold
include_recipe mpfr
pre_build() { export enable_thread_safe=no; }
