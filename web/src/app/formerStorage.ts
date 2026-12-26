const FORMER_PREFIX = "ocaml-web-";

try {
  for (const key of Object.keys(localStorage).filter((k) => k.startsWith(FORMER_PREFIX))) {
    const renamed = `ocaml-playground-${key.slice(FORMER_PREFIX.length)}`;
    const value = localStorage.getItem(key);
    if (value !== null && localStorage.getItem(renamed) === null) localStorage.setItem(renamed, value);
    localStorage.removeItem(key);
  }
} catch {}
