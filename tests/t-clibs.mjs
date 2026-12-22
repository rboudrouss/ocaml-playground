// The C libraries of the cc image: C programs linked with them, built and run in the kernel
import { makeKernel, run, writeTree } from './node-env.mjs';

const k = await makeKernel();
let failed = 0;
async function step(cmd, expect) {
  const t = Date.now();
  const r = await run(k, ['sh', '-c', cmd]);
  const ok = r.code === 0 && r.out.includes(expect);
  if (!ok) failed++;
  console.log(`${ok ? 'ok' : 'FAIL'} ${((Date.now() - t) / 1000).toFixed(1)} s: ${cmd}`);
  if (!ok) console.log(r.code, r.out, r.err);
}

writeTree(k.rootFS, '/work/l', {
  'gmp.c': '#include <gmp.h>\n#include <stdio.h>\nint main(void) { mpz_t x; mpz_init(x); mpz_fac_ui(x, 30); gmp_printf("%Zd\\n", x); return 0; }\n',
  'mpfr.c': '#include <mpfr.h>\n#include <stdio.h>\nint main(void) { mpfr_t x; mpfr_init2(x, 200); mpfr_const_pi(x, MPFR_RNDN); mpfr_printf("%.40Rf\\n", x); return 0; }\n',
  'z.c': '#include <zlib.h>\n#include <stdio.h>\n#include <string.h>\nint main(void) { const char *s = "zlib zlib zlib zlib"; unsigned char c[64], d[64]; uLongf n = sizeof c, m = sizeof d;\n  compress(c, &n, (const unsigned char *)s, strlen(s) + 1); uncompress(d, &m, c, n); printf("%s %s\\n", zlibVersion(), d); return 0; }\n',
  'sqlite.c': '#include <sqlite3.h>\n#include <stdio.h>\nstatic int row(void *u, int n, char **v, char **c) { printf("sum=%s\\n", v[0]); return 0; }\nint main(void) { sqlite3 *db; sqlite3_open(":memory:", &db);\n  sqlite3_exec(db, "create table t(x); insert into t values (20), (22); select sum(x) from t;", row, 0, 0); return 0; }\n',
  'expat.c': '#include <expat.h>\n#include <stdio.h>\nstatic void start(void *u, const char *e, const char **a) { printf("<%s>", e); }\nint main(void) { XML_Parser p = XML_ParserCreate(NULL); XML_SetStartElementHandler(p, start);\n  const char *x = "<a><b/></a>"; XML_Parse(p, x, 11, 1); printf("\\n"); return 0; }\n',
});

await step('cd /work/l && cc gmp.c -o gmp -lgmp && ./gmp', '265252859812191058636308480000000');
await step('cd /work/l && cc mpfr.c -o mpfr $(pkg-config --cflags --libs mpfr) && ./mpfr', '3.1415926535897932384626433832795028841972');
await step('cd /work/l && cc z.c -o z -lz && ./z', 'zlib zlib zlib zlib');
await step('cd /work/l && cc sqlite.c -o sqlite $(pkg-config --libs sqlite3) && ./sqlite', 'sum=42');
await step('cd /work/l && cc expat.c -o expat -lexpat && ./expat', '<a><b>');
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
