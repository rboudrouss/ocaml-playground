const KEPT_KEY = "ocaml-playground-kept";

export type KeptCopy = { placed: [string, string][]; active: string | null; repl?: boolean; previous?: string | null };

export const storeKeptCopy = (kept: KeptCopy) => sessionStorage.setItem(KEPT_KEY, JSON.stringify(kept));

export function takeKeptCopy(): KeptCopy {
  const kept = JSON.parse(sessionStorage.getItem(KEPT_KEY) ?? "null");
  sessionStorage.removeItem(KEPT_KEY);
  return kept ?? { placed: [], active: null };
}
