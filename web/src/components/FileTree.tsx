import { useRef, useState } from "react";
import { ChevronDown, ChevronRight, Download, FilePlus, FolderPlus, FolderGit, RefreshCw, Upload } from "lucide-react";
import { FileIcon } from "./FileIcon";
import type { Entry } from "../lib/kernel";
import { ContextMenu, type Menu } from "./ContextMenu";

export type TreeActions = {
  onOpen: (path: string) => void;
  onNewFile: (dir: string) => void;
  onNewFolder: (dir: string) => void;
  onDelete: (path: string) => void;
  onRename: (path: string) => void;
  onMove: (from: string, toDir: string) => void;
  onDownload: (path: string, dir: boolean) => void;
  onImportFiles: (dir: string, files: FileList) => void;
  onImportDropped: (dir: string, items: DataTransferItemList) => void;
  onImportRepo: () => void;
  onRefresh: () => void;
};

type Props = TreeActions & { tree: Entry[]; active: string | null };

const internal = "application/x-ocaml-web-path";
const parent = (p: string) => p.slice(0, p.lastIndexOf("/")) || "/work";

export function FileTree(p: Props) {
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string>("/work");
  const [menu, setMenu] = useState<Menu | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const importDir = useRef("/work");

  const toggle = (path: string) => setClosed((s) => { const n = new Set(s); if (n.has(path)) n.delete(path); else n.add(path); return n; });
  const find = (es: Entry[], path: string): Entry | undefined => {
    for (const e of es) { if (e.path === path) return e; const r = e.children && find(e.children, path); if (r) return r; }
  };
  const dirOf = (path: string) => (path === "/work" || find(p.tree, path)?.dir ? path : parent(path));
  const pick = (input: React.RefObject<HTMLInputElement | null>, dir: string) => { importDir.current = dir; input.current?.click(); };

  const menuFor = (e: Entry | null, x: number, y: number) => {
    const dir = e ? (e.dir ? e.path : parent(e.path)) : "/work";
    setMenu({
      x, y,
      items: [
        { label: "New file", run: () => p.onNewFile(dir) },
        { label: "New folder", run: () => p.onNewFolder(dir) },
        "-",
        { label: "Import files or archives…", run: () => pick(filesInput, dir) },
        { label: "Import a folder…", run: () => pick(folderInput, dir) },
        ...(e ? [] : [{ label: "Import a repository…", run: p.onImportRepo }]),
        "-",
        { label: e ? (e.dir ? "Download as zip" : "Download") : "Download all as zip", run: () => p.onDownload(e?.path ?? "/work", e?.dir ?? true) },
        ...(e ? ["-" as const, { label: "Rename…", run: () => p.onRename(e.path) }, { label: "Delete", run: () => p.onDelete(e.path), danger: true }] : []),
      ],
    });
  };

  const dropOn = (dir: string) => ({
    onDragOver: (ev: React.DragEvent) => { ev.preventDefault(); ev.stopPropagation(); setOver(dir); },
    onDragLeave: (ev: React.DragEvent) => { ev.stopPropagation(); setOver((o) => (o === dir ? null : o)); },
    onDrop: (ev: React.DragEvent) => {
      ev.preventDefault();
      ev.stopPropagation();
      setOver(null);
      const from = ev.dataTransfer.getData(internal);
      if (from) { if (from !== dir && parent(from) !== dir && !dir.startsWith(from + "/")) p.onMove(from, dir); }
      else if (ev.dataTransfer.items.length) p.onImportDropped(dir, ev.dataTransfer.items);
    },
  });

  const render = (es: Entry[], depth: number) => es.map((e) => (
    <div key={e.path} {...(e.dir ? dropOn(e.path) : {})} className={e.dir && over === e.path ? "drop-target" : ""}>
      <div
        className={"tree-row" + (e.path === p.active ? " active" : "") + (e.path === selected ? " selected" : "")}
        style={{ paddingLeft: 8 + depth * 12 }}
        draggable
        onDragStart={(ev) => { ev.dataTransfer.setData(internal, e.path); ev.dataTransfer.effectAllowed = "move"; }}
        onClick={() => { setSelected(e.path); if (e.dir) toggle(e.path); else p.onOpen(e.path); }}
        onContextMenu={(ev) => { ev.preventDefault(); ev.stopPropagation(); setSelected(e.path); menuFor(e, ev.clientX, ev.clientY); }}
        onKeyDown={(ev) => { if (ev.key === "F2") p.onRename(e.path); if (ev.key === "Delete") p.onDelete(e.path); }}
        tabIndex={0}
      >
        {e.dir ? (closed.has(e.path) ? <ChevronRight size={14} /> : <ChevronDown size={14} />) : <span style={{ width: 14 }} />}
        <FileIcon name={e.name} dir={e.dir} open={!closed.has(e.path)} />
        <span className="tree-name">{e.name}</span>
      </div>
      {e.dir && !closed.has(e.path) && e.children && render(e.children, depth + 1)}
    </div>
  ));

  const onFiles = (ev: React.ChangeEvent<HTMLInputElement>) => {
    if (ev.target.files?.length) p.onImportFiles(importDir.current, ev.target.files);
    ev.target.value = "";
  };

  return (
    <div className="side-panel">
      <div className="side-title">
        <span>EXPLORER</span>
        <span className="side-actions">
          <span title="New file" onClick={() => p.onNewFile(dirOf(selected))}><FilePlus size={15} /></span>
          <span title="New folder" onClick={() => p.onNewFolder(dirOf(selected))}><FolderPlus size={15} /></span>
          <span title="Import" onClick={(ev) => { const r = ev.currentTarget.getBoundingClientRect(); menuFor(null, r.left, r.bottom + 4); }}><Upload size={15} /></span>
          <span title="Import a repository" onClick={p.onImportRepo}><FolderGit size={15} /></span>
          <span title="Download all as zip" onClick={() => p.onDownload("/work", true)}><Download size={15} /></span>
          <span title="Refresh" onClick={p.onRefresh}><RefreshCw size={14} /></span>
        </span>
      </div>
      <div className={"tree" + (over === "/work" ? " drop-target" : "")} {...dropOn("/work")}
        onContextMenu={(ev) => { ev.preventDefault(); menuFor(null, ev.clientX, ev.clientY); }}>
        {render(p.tree, 0)}
        {p.tree.length === 0 && <div className="tree-empty">No files. Drop files, folders or archives here.</div>}
      </div>
      <input ref={filesInput} type="file" multiple hidden onChange={onFiles} />
      <input ref={folderInput} type="file" hidden onChange={onFiles} {...{ webkitdirectory: "" }} />
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
