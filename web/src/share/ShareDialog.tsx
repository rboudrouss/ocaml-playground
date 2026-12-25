import { type ReactNode, useEffect, useState } from "react";
import { Code, Copy, Info, Link } from "lucide-react";
import { WORK, relative } from "../files/paths";
import { SCRATCH_FILE } from "../repl/scratch";
import { Dialog } from "../ui/Dialog";
import { embedCode, embedUrl, longUrl, maxUrl } from "./link";
import { type ShareSource, useShare } from "./useShare";

type Share = ReturnType<typeof useShare>;

const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

function useAutoCopy(text: string) {
  const [copied, setCopied] = useState(false);
  const copy = () => navigator.clipboard.writeText(text).then(() => setCopied(true));
  useEffect(() => {
    setCopied(false);
    if (text) copy().catch(() => {});
  }, [text]);
  return { copied, copy };
}

export function ShareDialog({ onClose, ...source }: ShareSource & { onClose: () => void }) {
  const [embed, setEmbed] = useState(false);
  const share = useShare(source);
  const { link, error } = share;

  const url = link ? (embed ? embedUrl(link.url) : link.url) : "";
  const tooLong = url.length > maxUrl;
  const text = tooLong ? "" : embed ? embedCode(url) : url;
  const { copied, copy } = useAutoCopy(text);

  return (
    <Dialog title="Share" onClose={onClose} wide>
      <More
        more={
          <>
            <p><b>Link</b> opens what is checked below in a temporary session. The files are stored in the link itself, after the <code>#</code>, and never sent to a server.</p>
            <p><b>Embed</b> gives an <code>&lt;iframe&gt;</code> for another page, a course or a blog for example. It saves nothing in the visitor's browser.</p>
          </>
        }
      >
        <div className="segmented" role="group" aria-label="What to share">
          <button className={embed ? "" : "on"} onClick={() => setEmbed(false)}><Link size={13} /> Link</button>
          <button className={embed ? "on" : ""} onClick={() => setEmbed(true)}><Code size={13} /> Embed</button>
        </div>
      </More>
      <div className="share-url">
        <textarea readOnly value={text} rows={embed ? 4 : 3} onFocus={(e) => e.target.select()} />
        <button onClick={copy} disabled={!text}><Copy size={13} /> {copied ? "Copied" : "Copy"}</button>
      </div>
      {error && <p className="error">{error}</p>}
      {tooLong && <p className="error">Browsers cannot open links over 2 MB. Share fewer files, or download them as a zip.</p>}
      {!tooLong && url.length > longUrl && <p className="warn">Chat apps and mail may cut links over 8 KB. This one is {Math.round(url.length / 1024)} KB.</p>}
      {source.repl ? <ReplOptions share={share} /> : <ProjectOptions share={share} active={source.active} project={source.project} />}
    </Dialog>
  );
}

function ReplOptions({ share: { options, set, libs } }: { share: Share }) {
  return (
    <>
      <More more={<p>Runs when the link opens. Without it the visitor gets the default REPL file.</p>}>
        <h4>Files</h4>
      </More>
      <div className="share-options">
        <Check checked={options.replText} onChange={set("replText")} detail={relative(SCRATCH_FILE)}>The REPL's file</Check>
      </div>
      {libs.length > 0 && (
        <>
          <More more={<PackagesInfo />}>
            <h4>Libraries</h4>
          </More>
          <div className="share-options">
            <Check checked={options.replLibs} onChange={set("replLibs")} detail={libs.join(", ")}>Its libraries</Check>
          </div>
        </>
      )}
    </>
  );
}

function ProjectOptions({ share, active, project }: { share: Share; active: string | null; project: string | null }) {
  const { options, set, link, packages, hasOrigins, hasPackages, countIn } = share;
  return (
    <>
      <More more={<p>The visitor's own files are not touched. They can keep a copy of these with the Opened from a link button. Binary files are left out{link?.binaries ? ` (${link.binaries} here)` : ""}.</p>}>
        <h4>Files</h4>
      </More>
      <div className="share-options column">
        <Check checked={options.file || options.project || options.all} disabled={options.project || options.all || !active} onChange={set("file")}
          detail={active ? relative(active) : "none open"}>This file</Check>
        {project && (
          <Check checked={options.project || options.all} disabled={options.all} onChange={set("project")}
            detail={`${relative(project)}/, ${plural(countIn(project), "file")}`}>Its dune project</Check>
        )}
        <Check checked={options.all} onChange={set("all")} detail={plural(countIn(WORK), "file")}>All files</Check>
      </div>
      {hasOrigins && (
        <More more={<p>The link downloads the GitHub repositories these files come from, with one <code>?open=</code> each, and only carries the files you changed. It stays short even for a big repository.</p>}>
          <Check checked={options.references} onChange={set("references")}>Repositories by reference</Check>
        </More>
      )}
      {hasPackages && (
        <More more={<PackagesInfo />}>
          <Check checked={options.packages} onChange={set("packages")} title={packages.map(([name, version]) => `${name}.${version}`).join(" ")}
            detail={packages.map(([name]) => name).join(", ")}>Installed packages</Check>
        </More>
      )}
      {(hasOrigins || hasPackages) && (
        <More more={<p>The link gives the commit of each repository and the version of each package, so everyone gets the same code. Otherwise it takes the latest ones.</p>}>
          <Check checked={options.pin} onChange={set("pin")}>Pin commits and versions</Check>
        </More>
      )}
    </>
  );
}

type CheckProps = { checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void; title?: string; detail?: string; children: ReactNode };

function Check({ checked, disabled, onChange, title, detail, children }: CheckProps) {
  return (
    <label title={title}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />{" "}
      {children}{detail && <> <span className="muted">{detail}</span></>}
    </label>
  );
}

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

function PackagesInfo() {
  return (
    <>
      <p>Packages the visitor does not have yet are built from source when the link opens. Each takes a few seconds to a few minutes.</p>
      <p>Packages they already have are reused as is, in the version they have. Packages installed by a link are gone once the tab closes.</p>
    </>
  );
}
