import type { ReactNode } from "react";
import { Info, type LucideIcon, Moon, Package, Sun } from "lucide-react";
import type { Theme } from "../ui/useTheme";

export type SheetName = "packages" | "about";

type Props = { open: SheetName | null; onOpen: (sheet: SheetName | null) => void; theme: Theme; onToggleTheme: () => void };

export function Dock({ open, onOpen, theme, onToggleTheme }: Props) {
  const button = (sheet: SheetName, Icon: LucideIcon, label: string) => (
    <button className={open === sheet ? "on" : ""} onClick={() => onOpen(open === sheet ? null : sheet)}><Icon size={18} /><span>{label}</span></button>
  );
  return (
    <nav className="dock">
      {button("packages", Package, "Packages")}
      <button onClick={onToggleTheme}>{theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}<span>Theme</span></button>
      {button("about", Info, "About")}
    </nav>
  );
}

export function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return (
    <div className="sheet-back" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        {children}
      </div>
    </div>
  );
}
