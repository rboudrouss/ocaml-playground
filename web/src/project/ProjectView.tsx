import type { ReactNode } from "react";
import { Editor, type Shortcuts, selectionOrLine } from "../editor/Editor";
import { EditorTabs } from "./EditorTabs";
import type { Problems } from "./useProblems";
import type { Workspace } from "./useWorkspace";

type Props = {
  visible: boolean;
  workspace: Workspace;
  problems: Problems;
  dark: boolean;
  wrap: boolean;
  onSave: (path: string) => void;
  onBuild: () => void;
  onRun: () => void;
  onEvaluate: (code: string) => void;
  children: ReactNode;
};

export function ProjectView({ visible, workspace, problems, dark, wrap, onSave, onBuild, onRun, onEvaluate, children }: Props) {
  const { active, files, edit } = workspace;
  const file = active ? files[active] : null;
  const shortcuts: Shortcuts = {
    "Mod-b": onBuild,
    "Mod-Enter": onRun,
    "Shift-Enter": (view) => onEvaluate(selectionOrLine(view)),
    F8: () => problems.step(1),
    "Shift-F8": () => problems.step(-1),
  };

  return (
    <div className="center" style={{ display: visible ? undefined : "none" }}>
      <EditorTabs workspace={workspace} />
      {active && file ? (
        <Editor key={active} path={active} text={file.text} diagnostics={problems.ofActive} dark={dark} wrap={wrap}
          onChange={(text) => edit(active, text)} onSave={() => onSave(active)} shortcuts={shortcuts}
          goto={problems.target} onDefinition={problems.goTo} />
      ) : (
        <div className="empty">
          <p>Open a file from the explorer, or drop files, folders and archives here.</p>
          <p>Ctrl+S saves, Ctrl+B builds, Ctrl+Enter runs, Shift+Enter sends the selection to the toplevel.</p>
        </div>
      )}
      {children}
    </div>
  );
}
