const hosts = new Set([
  'opam.ocaml.org',
  'github.com',
  'codeload.github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'gitlab.com',
  'gitlab.inria.fr',
  'erratique.ch',
  'download.camlcity.org',
  'ocaml.janestreet.com',
  'www.lexifi.com',
]);

const MAX_BYTES = 100 << 20;
const forbidden = () => new Response('forbidden', { status: 403 });

async function proxy(request) {
  if (request.method !== 'GET' || request.headers.get('Sec-Fetch-Site') !== 'same-origin') return forbidden();
  let url;
  try { url = new URL(new URL(request.url).href.replace(/^[^]*?\/proxy\//, '')); } catch { return new Response('bad url', { status: 400 }); }
  let r;
  for (let hops = 0; ; hops++) {
    if (hops > 5 || url.protocol !== 'https:' || !hosts.has(url.host)) return forbidden();
    r = await fetch(url, { redirect: 'manual' });
    const next = r.status >= 300 && r.status < 400 && r.headers.get('Location');
    if (!next) break;
    url = new URL(next, url);
  }
  if (Number(r.headers.get('Content-Length')) > MAX_BYTES) return new Response('too large', { status: 413 });
  return new Response(r.body, {
    status: r.status,
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': 'attachment',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "sandbox; default-src 'none'",
      'Cache-Control': 'no-store',
    },
  });
}

export default {
  fetch(request, env) {
    if (new URL(request.url).pathname.startsWith('/proxy/')) return proxy(request);
    return env.ASSETS.fetch(request);
  },
};
