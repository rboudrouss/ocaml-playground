#define CAML_INTERNALS
#include <caml/minor_gc.h>
#include <caml/misc.h>

#include "ow.h"

__attribute__((constructor)) static void poll_after_minor_gc(void)
{
  caml_minor_gc_end_hook = ow_poll;
}
