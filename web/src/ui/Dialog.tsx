import type { ReactNode } from "react";
import { X } from "lucide-react";
import { useEscape } from "./useDismiss";

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEscape(onClose);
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
