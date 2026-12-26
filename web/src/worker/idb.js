const NAME = 'ocaml-playground';
const FORMER_NAME = 'ocaml-web';

const result = (r) => new Promise((resolve, reject) => {
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

const completion = (t) => new Promise((resolve, reject) => {
  t.oncomplete = () => resolve();
  t.onerror = () => reject(t.error);
});

const openNamed = (name) => new Promise((resolve, reject) => {
  const r = indexedDB.open(name, 1);
  r.onupgradeneeded = () => r.result.createObjectStore('state');
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});

async function moveFormerDatabase() {
  const names = (await indexedDB.databases()).map((d) => d.name);
  if (!names.includes(FORMER_NAME) || names.includes(NAME)) return;
  const former = await openNamed(FORMER_NAME);
  const store = former.transaction('state').objectStore('state');
  const [keys, values] = await Promise.all([result(store.getAllKeys()), result(store.getAll())]);
  former.close();
  const db = await openNamed(NAME);
  try {
    const t = db.transaction('state', 'readwrite');
    keys.forEach((key, i) => t.objectStore('state').put(values[i], key));
    await completion(t);
  } catch (e) {
    db.close();
    await result(indexedDB.deleteDatabase(NAME));
    throw e;
  }
  db.close();
  await result(indexedDB.deleteDatabase(FORMER_NAME));
}

let moved;
const open = async () => {
  await (moved ??= moveFormerDatabase());
  return openNamed(NAME);
};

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
