import { BookOpen, Files, Info, type LucideIcon, Moon, Package, Sun } from "lucide-react";
import type { Theme } from "../ui/useTheme";

export type SidePanel = "files" | "packages" | "examples" | "about";

type Props = {
  inRepl: boolean;
  open: SidePanel | null;
  onOpen: (panel: SidePanel | null) => void;
  theme: Theme;
  onToggleTheme: () => void;
};

export function ActivityBar({ inRepl, open, onOpen, theme, onToggleTheme }: Props) {
  const button = (panel: SidePanel, Icon: LucideIcon, title: string) => (
    <span title={title} className={open === panel ? "on" : ""} onClick={() => onOpen(open === panel ? null : panel)}><Icon size={22} /></span>
  );
  return (
    <div className="activity">
      {!inRepl && button("files", Files, "Files")}
      {button("packages", Package, "Packages")}
      {!inRepl && button("examples", BookOpen, "Examples")}
      <div className="spacer" />
      <span title={theme === "dark" ? "Light theme" : "Dark theme"} onClick={onToggleTheme}>
        {theme === "dark" ? <Sun size={20} /> : <Moon size={20} />}
      </span>
      {button("about", Info, "About, settings")}
    </div>
  );
}
