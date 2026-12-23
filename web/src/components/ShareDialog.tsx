import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { Dialog } from "./Dialog";
import { kernel } from "../lib/kernel";
import { fingerprint, isText, type Origin } from "../lib/files";
import { embedCode, embedUrl, longUrl, maxUrl, shareUrl } from "../lib/share";

type Scope = "file" | "project" | "all";
type Props = { active: string | null; project: string | null; origins: Origin[]; prepare: () => Promise<void>; onClose: () => void; repl?: boolean };

const rel = (p: string) => p.replace(/^\/work\/?/, "");
const within = (p: string, dir: string) => p === dir || p.startsWith(dir + "/");

export function ShareDialog({ active, project, origins, prepare, onClose, repl = false }: Props) {
  const [mode, setMode] = useState<"link" | "embed">("link");
  const [scope, setScope] = useState<Scope>(project ? "project" : active ? "file" : "all");
  const [useOpen, setUseOpen] = useState(true);
  const [withPkgs, setWithPkgs] = useState(true);
  const [pin, setPin] = useState(false);
  const [computed, setResult] = useState<{ key: string; url: string; files: number; binaries: number; opens: number; pkgs: number } | null>(null);
  const [userPkgs, setUserPkgs] = useState<[string, string][]>([]);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    kernel.packages().then((p) => setUserPkgs(Object.entries(p.installed).filter(([n]) => !p.base.includes(n))));
  }, []);

  const key = JSON.stringify([scope, useOpen, withPkgs, pin, active, project]);
  const result = computed?.key === key ? computed : null;

  useEffect(() => {
    let stale = false;
    (async () => {
      await prepare();
      const dir = (scope === "file" ? active : scope === "project" ? project : null) ?? "/work";
      const enc = new TextEncoder();
      const entries = scope === "file" && active
        ? [{ path: active, data: enc.encode(await kernel.read(active)) }]
        : (await kernel.files(dir)).map((e) => ({ path: `${dir}/${e.path}`, data: e.data }));
      const targets = new Map<Origin, string>();
      if (useOpen)
        for (const o of origins.filter((o) => within(o.dir, dir) || within(dir, o.dir))) {
          let n = o.name;
          for (let i = 2; [...targets.values()].includes(n); i++) n = `${o.name}_${i}`;
          targets.set(o, n);
        }
      const place = (path: string) => {
        for (const [o, n] of targets) if (within(path, o.dir)) return { o, inner: path.slice(o.dir.length + 1), to: `${n}/${path.slice(o.dir.length + 1)}` };
        return null;
      };
      const files: [string, string][] = [];
      let binaries = 0;
      const dec = new TextDecoder();
      for (const e of entries) {
        const p = place(e.path);
        if (p && p.o.files[p.inner] === fingerprint(e.data)) continue;
        if (!isText(e.data)) { binaries++; continue; }
        files.push([p ? p.to : rel(e.path), dec.decode(e.data)]);
      }
      const opens = [...targets.keys()].map((o) => (pin ? o.pinned : o.spec));
      const pkg = withPkgs && !repl ? userPkgs.map(([n, v]) => (pin ? `${n}.${v}` : n)) : [];
      const file = !repl && active && within(active, dir) ? (place(active)?.to ?? rel(active)) : null;
      const url = await shareUrl({ active: null, files }, { open: opens, pkg, file, repl });
      if (!stale) setResult({ key, url, files: files.length, binaries, opens: opens.length, pkgs: pkg.length });
    })().then(() => { if (!stale) setError(null); }, (e) => { if (!stale) setError(String(e?.message ?? e)); });
    return () => { stale = true; };
  }, [key, scope, useOpen, withPkgs, pin, userPkgs, active, project, origins, prepare, repl]);

  const url = result ? (mode === "embed" ? embedUrl(result.url) : result.url) : "";
  const text = mode === "embed" ? embedCode(url) : url;
  const tooLong = url.length > maxUrl;

  useEffect(() => {
    setCopied(false);
    if (!text || tooLong) return;
    navigator.clipboard.writeText(text).then(() => setCopied(true), () => {});
  }, [text, tooLong]);

  const copy = () => navigator.clipboard.writeText(text).then(() => setCopied(true));
  const scopeDir = (scope === "file" ? active : scope === "project" ? project : null) ?? "/work";
  const related = origins.some((o) => within(o.dir, scopeDir) || within(scopeDir, o.dir));

  return (
    <Dialog title="Share" onClose={onClose} wide>
      <div className="segmented">
        <button className={mode === "link" ? "on" : ""} onClick={() => setMode("link")}>Link</button>
        <button className={mode === "embed" ? "on" : ""} onClick={() => setMode("embed")}>Embed</button>
      </div>
      {repl ? <p className="hint">The link opens the REPL with this file and its libraries.</p> : <div className="share-options">
        <label><input type="radio" checked={scope === "file"} disabled={!active} onChange={() => setScope("file")} /> This file</label>
        <label><input type="radio" checked={scope === "project"} disabled={!project} onChange={() => setScope("project")} /> Its dune project</label>
        <label><input type="radio" checked={scope === "all"} onChange={() => setScope("all")} /> All files</label>
      </div>}
      <div className="share-options">
        {related && (
          <label title="The link fetches the repository's files again, and carries only the files changed since">
            <input type="checkbox" checked={useOpen} onChange={(e) => setUseOpen(e.target.checked)} /> Repositories by reference
          </label>
        )}
        {userPkgs.length > 0 && !repl && (
          <label title={userPkgs.map(([n, v]) => `${n}.${v}`).join(" ")}>
            <input type="checkbox" checked={withPkgs} onChange={(e) => setWithPkgs(e.target.checked)} /> Installed packages ({userPkgs.length})
          </label>
        )}
        {(related || (userPkgs.length > 0 && !repl)) && (
          <label title="The commits of the repositories and the versions of the packages installed now">
            <input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} /> Pin commits and versions
          </label>
        )}
      </div>
      <div className="share-url">
        <textarea readOnly value={tooLong ? "" : text} rows={mode === "embed" ? 4 : 3} onFocus={(e) => e.target.select()} />
        <button onClick={copy} disabled={!text || tooLong}><Copy size={13} /> {copied ? "Copied" : "Copy"}</button>
      </div>
      {error && <p className="error">{error}</p>}
      {result && (
        <p className="hint">
          {result.files} file{result.files === 1 ? "" : "s"} in the link
          {result.opens ? `, ${result.opens} repositor${result.opens === 1 ? "y" : "ies"} fetched again` : ""}
          {result.pkgs ? `, ${result.pkgs} package${result.pkgs === 1 ? "" : "s"} installed on opening` : ""}
          {result.binaries ? `. ${result.binaries} binary file${result.binaries === 1 ? " is" : "s are"} left out` : ""}.
          {" "}The link opens a temporary session: the files stay in the page until the visitor keeps a copy.
        </p>
      )}
      {tooLong && <p className="error">This link is longer than browsers open ({(url.length / 1048576).toFixed(1)} MB). Share fewer files, or download them as a zip.</p>}
      {!tooLong && url.length > longUrl && <p className="warn">This link is {Math.round(url.length / 1024)} KB long: chats and mail may cut it.</p>}
    </Dialog>
  );
}
