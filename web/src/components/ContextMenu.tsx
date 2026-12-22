import { useEffect, useRef } from "react";

export type MenuItem = { label: string; run: () => void; danger?: boolean } | "-";
export type Menu = { x: number; y: number; items: MenuItem[] };

export function ContextMenu({ menu, onClose }: { menu: Menu; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: Event) => { if (!ref.current?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("mousedown", close, true);
    addEventListener("keydown", key);
    addEventListener("blur", onClose);
    return () => {
      removeEventListener("mousedown", close, true);
      removeEventListener("keydown", key);
      removeEventListener("blur", onClose);
    };
  }, [onClose]);
  const x = Math.min(menu.x, innerWidth - 200);
  const y = Math.min(menu.y, innerHeight - menu.items.length * 26 - 10);
  return (
    <div className="menu" ref={ref} style={{ left: x, top: y }}>
      {menu.items.map((it, i) =>
        it === "-" ? <div key={i} className="menu-sep" /> : (
          <div key={i} className={"menu-item" + (it.danger ? " danger" : "")} onClick={() => { onClose(); it.run(); }}>{it.label}</div>
        ))}
    </div>
  );
}
