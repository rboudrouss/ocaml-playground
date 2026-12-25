import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Dialog } from "../ui/Dialog";
import { fetchProject, openable, type Project } from "../files/github";
import { withoutLink } from "../share/link";
import { messageOf } from "../ui/useNotices";

type Props = { proxy: string; onClose: () => void; onImport: (p: Project) => Promise<void> };

export function ImportDialog({ proxy, onClose, onImport }: Props) {
  const [spec, setSpec] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ok = openable(spec);

  const run = async () => {
    setError(null);
    setBusy("Listing the files");
    try {
      const p = await fetchProject(spec, proxy, (d, t) => setBusy(`Downloading ${d}/${t} files`));
      setBusy("Adding the files");
      await onImport(p);
      onClose();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  };
  const temporary = () => {
    const url = new URL(withoutLink());
    url.searchParams.append("open", spec.trim());
    open(url.href, "_blank");
  };

  return (
    <Dialog title="Import a repository" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (ok && !busy) run(); }}>
        <input className="field" autoFocus placeholder="owner/repo, owner/repo@ref:folder, a GitHub URL, or an archive URL"
          value={spec} onChange={(e) => setSpec(e.target.value)} disabled={!!busy} />
        <p className="hint">
          Add <code>@</code> and a branch, tag or commit to leave the default branch, and <code>:</code> and a path to take one
          folder. Archives can be zip, tar or tar.gz. The files go into a new folder.
        </p>
        {error && <p className="error">{error}</p>}
        <div className="dialog-actions">
          {busy && <span className="muted"><Loader2 className="spin" size={13} /> {busy}</span>}
          <button type="button" disabled={!ok || !!busy} onClick={temporary} title="Open it in a new tab, without adding it to your files">
            Open in a temporary session
          </button>
          <button type="submit" className="primary" disabled={!ok || !!busy}>Import</button>
        </div>
      </form>
    </Dialog>
  );
}
