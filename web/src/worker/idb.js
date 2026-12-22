const open = () => new Promise((resolve, reject) => {
  const r = indexedDB.open('ocaml-web', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('state');
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

export async function idbGet(key) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const r = db.transaction('state').objectStore('state').get(key);
    r.onsuccess = () => resolve(r.result ?? null);
    r.onerror = () => reject(r.error);
  });
}

export async function idbPut(key, value) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction('state', 'readwrite');
    if (value === null) t.objectStore('state').delete(key);
    else t.objectStore('state').put(value, key);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}
