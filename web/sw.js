// The site's service worker, written into the build with its lists by vite.config.ts.
//
// - The page and its scripts are fetched on install and served from the cache.
// - A program or image of the kernel is kept once fetched. A new version fetches again, on
//   install, those of the old one that changed, so it waits ready to use.
// - A new version waits until the page asks for it (the New version button, src/lib/update.ts).
//
// Each file is cached under its name and its revision, so that a version waiting does not
// touch the files of the one in use.

// [path, revision], the page's path ""
const site = [];
// [name, url, revision]
const programs = [];

const CACHE = "ocaml-playground";
const scope = new URL("./", self.location.href);
const siteKey = (path, revision) => `${scope.href}${path}?ow-revision=${revision}`;
const programKey = (name, revision) => `${scope.href}ow-program/${name}?ow-revision=${revision}`;
const siteRevisions = new Map(site);
const byUrl = new Map(programs.map(([name, url, revision]) => [new URL(url, scope).href, { name, revision }]));

// A response after a redirect cannot answer a navigation
const clean = (res) =>
  res.redirected ? new Response(res.body, { status: res.status, statusText: res.statusText, headers: res.headers }) : res;

async function keep(cache, key, url) {
  if (await cache.match(key)) return;
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  await cache.put(key, clean(res));
}

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(site.map(([path, revision]) => keep(cache, siteKey(path, revision), scope.href + path)));
    const used = new Set((await cache.keys()).map((r) => /\/ow-program\/(.+)\?/.exec(r.url)?.[1]).filter(Boolean));
    await Promise.all(programs.filter(([name]) => used.has(name))
      .map(([name, url, revision]) => keep(cache, programKey(name, revision), new URL(url, scope).href).catch(() => {})));
  })());
});

// the files of the other versions and the other caches removed
self.addEventListener("activate", (e) => {
  e.waitUntil((async () => {
    const current = new Set([...site.map(([p, r]) => siteKey(p, r)), ...programs.map(([n, , r]) => programKey(n, r))]);
    const cache = await caches.open(CACHE);
    await Promise.all((await cache.keys()).map((r) => current.has(r.url) || cache.delete(r)));
    await Promise.all((await caches.keys()).map((name) => name === CACHE || caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (e) => {
  if (e.data === "skip-waiting") self.skipWaiting();
});

async function cached(key, request, store) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(key);
  if (hit) return hit;
  const res = clean(await fetch(request));
  if (res.ok && store) await cache.put(key, res.clone());
  return res;
}

self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET") return;
  const program = byUrl.get(r.url);
  if (program) {
    e.respondWith(cached(programKey(program.name, program.revision), r, true));
    return;
  }
  if (!r.url.startsWith(scope.href)) return;
  let path = new URL(r.url).pathname.slice(scope.pathname.length);
  if (r.mode === "navigate") path = "";
  const revision = siteRevisions.get(path);
  if (revision) e.respondWith(cached(siteKey(path, revision), scope.href + path, false));
});
