#include <stdlib.h>
#include <string.h>
#include <bzlib.h>
#include <zlib.h>

#include <caml/alloc.h>
#include <caml/bigarray.h>
#include <caml/fail.h>
#include <caml/memory.h>
#include <caml/mlvalues.h>

struct out {
  unsigned char *p;
  size_t len, cap;
};

static unsigned char *room(struct out *o, size_t n)
{
  if (o->len + n > o->cap) {
    size_t cap = o->cap ? o->cap : 1 << 20;
    while (cap < o->len + n) cap *= 2;
    unsigned char *p = realloc(o->p, cap);
    if (p == NULL) {
      free(o->p);
      caml_raise_out_of_memory();
    }
    o->p = p;
    o->cap = cap;
  }
  return o->p + o->len;
}

static value result(struct out *o)
{
  value s = caml_alloc_initialized_string(o->len, (const char *)o->p);
  free(o->p);
  return s;
}

/* a char Bigarray, not limited to Sys.max_string_length (16 MB with 32-bit OCaml) */
static value buffer(struct out *o)
{
  if (o->p == NULL) room(o, 1);
  return caml_ba_alloc_dims(CAML_BA_CHAR | CAML_BA_C_LAYOUT | CAML_BA_MANAGED, 1, o->p, (intnat)o->len);
}

CAMLprim value ow_buffer_sub(value v_buf, value v_pos, value v_len)
{
  CAMLparam1(v_buf);
  intnat pos = Long_val(v_pos), len = Long_val(v_len);
  if (pos < 0 || len < 0 || pos > Caml_ba_array_val(v_buf)->dim[0] - len) caml_invalid_argument("buffer_sub");
  CAMLreturn(caml_alloc_initialized_string(len, (const char *)Caml_ba_data_val(v_buf) + pos));
}

static value zlib_inflate(value v_data, int window_bits, int as_buffer)
{
  CAMLparam1(v_data);
  size_t in_len = caml_string_length(v_data);
  unsigned char *in = malloc(in_len ? in_len : 1);
  struct out o = { NULL, 0, 0 };
  z_stream z;
  size_t used = 0;
  int r = Z_OK;
  memcpy(in, String_val(v_data), in_len);
  while (used < in_len) {
    memset(&z, 0, sizeof z);
    if (inflateInit2(&z, window_bits) != Z_OK) break;
    z.next_in = in + used;
    z.avail_in = in_len - used;
    do {
      z.next_out = room(&o, 1 << 20);
      z.avail_out = 1 << 20;
      r = inflate(&z, Z_NO_FLUSH);
      o.len = (size_t)(z.next_out - o.p);
    } while (r == Z_OK);
    used = in_len - z.avail_in;
    inflateEnd(&z);
    if (r != Z_STREAM_END || window_bits < 0) break;
    while (used < in_len && in[used] == 0) used++;
  }
  free(in);
  if (r != Z_STREAM_END) {
    free(o.p);
    caml_failwith("inflate: corrupted data");
  }
  CAMLreturn(as_buffer ? buffer(&o) : result(&o));
}

CAMLprim value ow_gunzip(value v_data)
{
  return zlib_inflate(v_data, 16 + MAX_WBITS, 1);
}

CAMLprim value ow_inflate_raw(value v_data)
{
  return zlib_inflate(v_data, -MAX_WBITS, 0);
}

CAMLprim value ow_bunzip2(value v_data)
{
  CAMLparam1(v_data);
  size_t in_len = caml_string_length(v_data);
  char *in = malloc(in_len ? in_len : 1);
  struct out o = { NULL, 0, 0 };
  bz_stream z;
  size_t used = 0;
  int r = BZ_OK;
  memcpy(in, String_val(v_data), in_len);
  while (used < in_len) {
    memset(&z, 0, sizeof z);
    if (BZ2_bzDecompressInit(&z, 0, 0) != BZ_OK) break;
    z.next_in = in + used;
    z.avail_in = in_len - used;
    do {
      z.next_out = (char *)room(&o, 1 << 20);
      z.avail_out = 1 << 20;
      r = BZ2_bzDecompress(&z);
      o.len = (size_t)((unsigned char *)z.next_out - o.p);
    } while (r == BZ_OK);
    used = in_len - z.avail_in;
    BZ2_bzDecompressEnd(&z);
    if (r != BZ_STREAM_END) break;
  }
  free(in);
  if (r != BZ_STREAM_END) {
    free(o.p);
    caml_failwith("bunzip2: corrupted data");
  }
  CAMLreturn(buffer(&o));
}
