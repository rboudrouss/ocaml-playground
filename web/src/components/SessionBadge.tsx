import { useEffect, useRef, useState } from "react";
import { Clock } from "lucide-react";

type Props = { edited: boolean; onKeep: () => Promise<void>; onDownload: () => void; onLeave: () => void };

export function SessionBadge({ edited, onKeep, onDownload, onLeave }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    addEventListener("mousedown", close, true);
    return () => removeEventListener("mousedown", close, true);
  }, [open]);
  return (
    <div className="session" ref={ref}>
      <button className="badge" onClick={() => setOpen(!open)} title="These files are not saved">
        <Clock size={13} /> Temporary session
      </button>
      {open && (
        <div className="popover">
          <p>
            This page opened files from a link. They live in this tab only: your own files are untouched, and closing the tab
            forgets these {edited ? "and your changes" : ""}.
          </p>
          <button className="primary" disabled={busy} onClick={() => { setBusy(true); onKeep().finally(() => setBusy(false)); }}>
            Keep a copy in my files
          </button>
          <button onClick={onDownload}>Download as zip</button>
          <button onClick={onLeave}>Back to my files</button>
        </div>
      )}
    </div>
  );
}
