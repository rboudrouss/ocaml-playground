import { useState } from "react";
import { kernel } from "../kernel/kernel";
import { ensureIndex } from "../kernel/packageIndex";

const popular = ["containers", "yojson", "zarith", "re", "fmt", "angstrom", "ptime", "iter"];
const SHOWN_MAX = 8;

export function usePackageSearch() {
  const [query, setQuery] = useState("");
  const [names, setNames] = useState<string[] | null>(null);
  const [installed, setInstalled] = useState<Record<string, string>>({});
  const [fetching, setFetching] = useState(false);

  const load = async () => {
    setQuery("");
    setFetching((await kernel.packages()).names.length === 0);
    await ensureIndex().finally(() => setFetching(false));
    const packages = await kernel.packages();
    setNames(packages.names);
    setInstalled(packages.installed);
  };

  const wanted = query.trim().toLowerCase();
  const search = () => {
    if (!wanted) return popular.filter((n) => !names || names.includes(n));
    if (!names) return [];
    const starting = names.filter((n) => n.startsWith(wanted));
    const containing = names.filter((n) => !n.startsWith(wanted) && n.includes(wanted));
    return [...starting, ...containing].slice(0, SHOWN_MAX);
  };

  return { query, setQuery, wanted, matches: search(), installed, fetching, load };
}
