import { X } from "lucide-react";

export type Notice = { id: number; text: string; kind: "info" | "error"; action?: { label: string; run: () => void } };

export function Notices({ notices, onClose }: { notices: Notice[]; onClose: (id: number) => void }) {
  return (
    <div className="notices">
      {notices.map((n) => (
        <div key={n.id} className={"notice " + n.kind}>
          <span className="notice-text">{n.text}</span>
          {n.action && <button onClick={() => { onClose(n.id); n.action!.run(); }}>{n.action.label}</button>}
          <X size={14} className="notice-close" onClick={() => onClose(n.id)} />
        </div>
      ))}
    </div>
  );
}
