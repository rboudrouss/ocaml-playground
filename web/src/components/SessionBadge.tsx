import { useEffect, useRef, useState } from "react";
import { Link } from "lucide-react";

type Props = { repl: boolean; compact?: boolean; onKeep: () => Promise<void>; onDownload: () => void; onLeave: () => void };

export function SessionBadge({ repl, compact, onKeep, onDownload, onLeave }: Props) {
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
      <button className="badge" onClick={() => setOpen(!open)} title="Changes made here are not saved">
        <Link size={13} />{!compact && " Opened from a link"}
      </button>
      {open && (
        <div className="popover">
          <p>
            {repl
              ? "This code comes from a link and is not saved. Closing the tab loses it along with your changes. Your own REPL file is untouched."
              : "These files come from a link and are not saved. Closing the tab loses them along with your changes. Your own files are untouched."}
          </p>
          <button className="primary" disabled={busy} onClick={() => { setBusy(true); onKeep().finally(() => setBusy(false)); }}>
            {repl ? "Make it my REPL file" : "Add them to my files"}
          </button>
          {repl && <span className="hint">Your current REPL file stays available in Project mode.</span>}
          <button onClick={onDownload}>{repl ? "Download the file" : "Download as zip"}</button>
          <button onClick={onLeave}>{repl ? "Back to my REPL file" : "Back to my files"}</button>
        </div>
      )}
    </div>
  );
}
