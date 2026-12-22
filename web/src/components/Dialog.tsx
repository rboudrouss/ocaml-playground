import { type ReactNode, useEffect } from "react";
import { X } from "lucide-react";

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <div className="dialog-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={"dialog" + (wide ? " wide" : "")} role="dialog" aria-label={title}>
        <div className="dialog-title">
          <span>{title}</span>
          <X size={16} onClick={onClose} />
        </div>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  );
}
