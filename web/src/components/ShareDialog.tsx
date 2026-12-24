import { type ReactNode, useEffect, useState } from "react";
import { Code, Copy, Info, Link } from "lucide-react";
import { Dialog } from "./Dialog";
import { kernel } from "../lib/kernel";
import { fingerprint, isText, type Origin } from "../lib/files";
import { SCRATCH, SCRATCH_FILE, libsOf } from "../lib/repl";
import { embedCode, embedUrl, longUrl, maxUrl, shareUrl } from "../lib/share";

type Props = { active: string | null; project: string | null; origins: Origin[]; prepare: () => Promise<void>; onClose: () => void; repl?: boolean };
type Entry = { path: string; data: Uint8Array };

const rel = (p: string) => p.replace(/^\/work\/?/, "");
const within = (p: string, dir: string) => p === dir || p.startsWith(dir + "/");
const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
const REPL_TEXT = [SCRATCH_FILE, `${SCRATCH}/dune-project`];
const REPL_LIBS = [`${SCRATCH}/dune`, `${SCRATCH}/scratch_libs.ml`, `${SCRATCH}/dune-project`];

function More({ children, more }: { children: ReactNode; more: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="with-info">
        {children}
        <button type="button" className="info" aria-expanded={open} aria-label="More about this" title="More about this" onClick={() => setOpen(!open)}>
          <Info size={13} />
        </button>
      </div>
      {open && <div className="info-text">{more}</div>}
    </>
  );
}

export function ShareDialog({ active, project, origins, prepare, onClose, repl = false }: Props) {
  const [embed, setEmbed] = useState(false);
  const [file, setFile] = useState(!!active);
  const [proj, setProj] = useState(!!project);
  const [all, setAll] = useState(!active && !project);
  const [replText, setReplText] = useState(true);
  const [replLibs, setReplLibs] = useState(true);
  const [useOpen, setUseOpen] = useState(true);
  const [withPkgs, setWithPkgs] = useState(true);
  const [pin, setPin] = useState(false);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [libs, setLibs] = useState<string[]>([]);
  const [userPkgs, setUserPkgs] = useState<[string, string][]>([]);
  const [computed, setResult] = useState<{ key: string; url: string; binaries: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    kernel.packages().then((p) => setUserPkgs(Object.entries(p.installed).filter(([n]) => !p.base.includes(n))));
    (async () => {
      await prepare();
      const files = await kernel.files("/work");
      setEntries(files.map((e) => ({ path: `/work/${e.path}`, data: e.data })));
      if (repl) setLibs(libsOf(new TextDecoder().decode(files.find((e) => e.path === "scratch/dune")?.data ?? new Uint8Array())));
    })().catch((e) => setError(String(e?.message ?? e)));
  }, [prepare, repl]);

  const dir = all ? "/work" : proj && project ? project : file && active ? active : null;
  const replPaths = new Set([...(replText ? REPL_TEXT : []), ...(replLibs && libs.length ? REPL_LIBS : [])]);
  const shared = !entries ? [] : repl ? entries.filter((e) => replPaths.has(e.path)) : dir ? entries.filter((e) => within(e.path, dir)) : [];
  const related = !repl && dir !== null && origins.some((o) => within(o.dir, dir) || within(dir, o.dir));
  const pkgsShown = !repl && userPkgs.length > 0;
  const count = (d: string) => entries?.filter((e) => within(e.path, d)).length ?? 0;

  const key = JSON.stringify([repl ? [...replPaths] : dir, useOpen && related, withPkgs && pkgsShown, pin, active, entries?.length]);
  const result = computed?.key === key ? computed : null;

  useEffect(() => {
    if (!entries) return;
    let stale = false;
    (async () => {
      const targets = new Map<Origin, string>();
      if (useOpen && related && dir)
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
      for (const e of shared) {
        const p = place(e.path);
        if (p && p.o.files[p.inner] === fingerprint(e.data)) continue;
        if (!isText(e.data)) { binaries++; continue; }
        files.push([p ? p.to : rel(e.path), dec.decode(e.data)]);
      }
      const opens = [...targets.keys()].map((o) => (pin ? o.pinned : o.spec));
      const pkg = withPkgs && pkgsShown ? userPkgs.map(([n, v]) => (pin ? `${n}.${v}` : n)) : [];
      const shown = !repl && dir && active && within(active, dir) ? (place(active)?.to ?? rel(active)) : null;
      const url = await shareUrl({ active: null, files }, { open: opens, pkg, file: shown, repl });
      if (!stale) setResult({ key, url, binaries });
    })().then(() => { if (!stale) setError(null); }, (e) => { if (!stale) setError(String(e?.message ?? e)); });
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const url = result ? (embed ? embedUrl(result.url) : result.url) : "";
  const text = embed ? embedCode(url) : url;
  const tooLong = url.length > maxUrl;

  useEffect(() => {
    setCopied(false);
    if (!text || tooLong) return;
    navigator.clipboard.writeText(text).then(() => setCopied(true), () => {});
  }, [text, tooLong]);

  const copy = () => navigator.clipboard.writeText(text).then(() => setCopied(true));

  return (
    <Dialog title="Share" onClose={onClose} wide>
      <More
        more={
          <>
            <p><b>Link</b> opens OCaml Web with what is checked below, in a temporary session. The files travel inside the link, after its <code>#</code>, and are never uploaded.</p>
            <p><b>Embed</b> gives an <code>&lt;iframe&gt;</code> to paste in another site, such as a course or a blog. It shows the editor and the terminal, keeps its files in memory and saves nothing in the visitor's browser.</p>
          </>
        }
      >
        <div className="segmented" role="group" aria-label="What to share">
          <button className={embed ? "" : "on"} onClick={() => setEmbed(false)}><Link size={13} /> Link</button>
          <button className={embed ? "on" : ""} onClick={() => setEmbed(true)}><Code size={13} /> Embed</button>
        </div>
      </More>
      <div className="share-url">
        <textarea readOnly value={tooLong ? "" : text} rows={embed ? 4 : 3} onFocus={(e) => e.target.select()} />
        <button onClick={copy} disabled={!text || tooLong}><Copy size={13} /> {copied ? "Copied" : "Copy"}</button>
      </div>
      {error && <p className="error">{error}</p>}
      {tooLong && <p className="error">Browsers cannot open links over 2 MB. Share fewer files, or download them as a zip.</p>}
      {!tooLong && url.length > longUrl && <p className="warn">Chat apps, mail and some sites may cut links over 8 KB ({Math.round(url.length / 1024)} KB here).</p>}

      {repl ? (
        <>
          <More more={<p>The text of the REPL, run when the link opens. Unchecked, the link opens the REPL on its starter file.</p>}>
            <h4>Files</h4>
          </More>
          <div className="share-options">
            <label><input type="checkbox" checked={replText} onChange={(e) => setReplText(e.target.checked)} /> The REPL's file <span className="muted">{rel(SCRATCH_FILE)}</span></label>
          </div>
          {libs.length > 0 && (
            <>
              <More more={<PackagesInfo />}>
                <h4>Libraries</h4>
              </More>
              <div className="share-options">
                <label><input type="checkbox" checked={replLibs} onChange={(e) => setReplLibs(e.target.checked)} /> Its libraries <span className="muted">{libs.join(", ")}</span></label>
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <More more={<p>The link opens these files in a temporary session: the visitor's own files are not touched, and the Temporary session button lets them keep a copy. Binary files are left out{result?.binaries ? ` (${result.binaries} here)` : ""}.</p>}>
            <h4>Files</h4>
          </More>
          <div className="share-options column">
            <label>
              <input type="checkbox" checked={file || proj || all} disabled={proj || all || !active} onChange={(e) => setFile(e.target.checked)} />
              This file <span className="muted">{active ? rel(active) : "none open"}</span>
            </label>
            {project && (
              <label>
                <input type="checkbox" checked={proj || all} disabled={all} onChange={(e) => setProj(e.target.checked)} />
                Its dune project <span className="muted">{rel(project)}/, {plural(count(project), "file")}</span>
              </label>
            )}
            <label>
              <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
              All files <span className="muted">{plural(count("/work"), "file")}</span>
            </label>
          </div>
          {related && (
            <More more={<p>The link fetches the GitHub repositories these files were opened from again, with one <code>?open=</code> each, and carries only the files changed since: it stays short whatever their size.</p>}>
              <label><input type="checkbox" checked={useOpen} onChange={(e) => setUseOpen(e.target.checked)} /> Repositories by reference</label>
            </More>
          )}
          {pkgsShown && (
            <More more={<PackagesInfo />}>
              <label title={userPkgs.map(([n, v]) => `${n}.${v}`).join(" ")}>
                <input type="checkbox" checked={withPkgs} onChange={(e) => setWithPkgs(e.target.checked)} /> Installed packages <span className="muted">{userPkgs.map(([n]) => n).join(", ")}</span>
              </label>
            </More>
          )}
          {(related || pkgsShown) && (
            <More more={<p>The link names the commit of each repository and the version of each package installed here, so that everyone gets the same code. Without it, the link takes the latest ones when it opens.</p>}>
              <label><input type="checkbox" checked={pin} onChange={(e) => setPin(e.target.checked)} /> Pin commits and versions</label>
            </More>
          )}
        </>
      )}
    </Dialog>
  );
}

function PackagesInfo() {
  return (
    <>
      <p>When the link opens, opam installs the packages the visitor does not have yet. They are built from source in the page, which takes from a few seconds to a few minutes each.</p>
      <p>Packages the visitor already has are reused as they are, in the version they have, without being built again. Those installed by a link are not kept after the tab closes.</p>
    </>
  );
}
