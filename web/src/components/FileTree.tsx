import { useState } from "react";
import { ChevronDown, ChevronRight, File, FilePlus, FolderPlus, Folder, Trash2, Pencil, RefreshCw } from "lucide-react";
import type { Entry } from "../lib/kernel";

type Props = {
  tree: Entry[];
  active: string | null;
  onOpen: (path: string) => void;
  onNewFile: (dir: string) => void;
  onNewFolder: (dir: string) => void;
  onDelete: (path: string) => void;
  onRename: (path: string) => void;
  onRefresh: () => void;
};

export function FileTree(p: Props) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string>("/work");
  const toggle = (path: string) => setClosed((s) => { const n = new Set(s); if (n.has(path)) n.delete(path); else n.add(path); return n; });
  const dirOf = (path: string) => {
    const find = (es: Entry[]): Entry | undefined => { for (const e of es) { if (e.path === path) return e; const r = e.children && find(e.children); if (r) return r; } };
    const e = find(p.tree);
    return e?.dir ? path : path.slice(0, path.lastIndexOf("/")) || "/work";
  };
  const render = (es: Entry[], depth: number) => es.map((e) => (
    <div key={e.path}>
      <div
        className={"tree-row" + (e.path === p.active ? " active" : "") + (e.path === selected ? " selected" : "")}
        style={{ paddingLeft: 8 + depth * 12 }}
        onClick={() => { setSelected(e.path); if (e.dir) toggle(e.path); else p.onOpen(e.path); }}
      >
        {e.dir ? (closed.has(e.path) ? <ChevronRight size={14} /> : <ChevronDown size={14} />) : <span style={{ width: 14 }} />}
        {e.dir ? <Folder size={14} /> : <File size={14} />}
        <span className="tree-name">{e.name}</span>
        <span className="tree-actions">
          <Pencil size={12} onClick={(ev) => { ev.stopPropagation(); p.onRename(e.path); }} />
          <Trash2 size={12} onClick={(ev) => { ev.stopPropagation(); p.onDelete(e.path); }} />
        </span>
      </div>
      {e.dir && !closed.has(e.path) && e.children && render(e.children, depth + 1)}
    </div>
  ));
  return (
    <div className="side-panel">
      <div className="side-title">
        <span>EXPLORER</span>
        <span className="side-actions">
          <FilePlus size={15} onClick={() => p.onNewFile(dirOf(selected))} />
          <FolderPlus size={15} onClick={() => p.onNewFolder(dirOf(selected))} />
          <RefreshCw size={14} onClick={p.onRefresh} />
        </span>
      </div>
      <div className="tree">{render(p.tree, 0)}</div>
    </div>
  );
}
