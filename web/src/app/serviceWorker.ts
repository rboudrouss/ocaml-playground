import { useSyncExternalStore } from "react";

const CHECK_EVERY = 15 * 60 * 1000;

let waiting: ServiceWorker | null = null;
let reloading = false;
const listeners = new Set<() => void>();
const ready = (w: ServiceWorker) => {
  waiting = w;
  for (const l of listeners) l();
};

// the service worker of the built site (web/sw.js), which keeps the page and the programs
export function registerServiceWorker() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  const sw = navigator.serviceWorker;
  sw.addEventListener("controllerchange", () => { if (reloading) location.reload(); });
  sw.register(`${import.meta.env.BASE_URL}sw.js`).then((r) => {
    const track = (w: ServiceWorker) => { if (w.state === "installed" && sw.controller) ready(w); };
    if (r.waiting) track(r.waiting);
    r.addEventListener("updatefound", () => {
      const w = r.installing;
      w?.addEventListener("statechange", () => track(w));
    });
    const check = () => r.update().catch(() => {});
    setInterval(check, CHECK_EVERY);
    addEventListener("focus", check);
  }, () => {});
}

// a new version is downloaded and waits
export const useUpdate = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => waiting !== null,
  );

// the page again, with the new version
export function update() {
  if (!waiting) return;
  reloading = true;
  waiting.postMessage("skip-waiting");
}

export async function clearCaches() {
  for (const k of await caches.keys()) await caches.delete(k);
  for (const r of (await navigator.serviceWorker?.getRegistrations()) ?? []) await r.unregister();
}
