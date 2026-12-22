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

async function proxy(request) {
  const target = new URL(request.url).href.replace(/^[^]*?\/proxy\//, '');
  let url;
  try { url = new URL(target); } catch { return new Response('bad url', { status: 400 }); }
  if (request.method !== 'GET' || url.protocol !== 'https:' || !hosts.has(url.host)) return new Response('forbidden', { status: 403 });
  const site = request.headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin') return new Response('forbidden', { status: 403 });
  const r = await fetch(url, { redirect: 'follow' });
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
