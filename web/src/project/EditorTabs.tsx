import { X } from "lucide-react";
import { baseName, relative } from "../files/paths";
import { type Workspace, isUnsaved } from "./useWorkspace";

export function EditorTabs({ workspace: { tabs, active, files, setActive, close } }: { workspace: Workspace }) {
  return (
    <div className="tabs">
      {tabs.map((path) => (
        <div key={path} className={"tab" + (path === active ? " active" : "")} title={relative(path)}
          onClick={() => setActive(path)} onAuxClick={(e) => { if (e.button === 1) close(path); }}>
          {baseName(path)}{isUnsaved(files[path]) ? " ●" : ""}
          <X size={12} onClick={(e) => { e.stopPropagation(); close(path); }} />
        </div>
      ))}
    </div>
  );
}
