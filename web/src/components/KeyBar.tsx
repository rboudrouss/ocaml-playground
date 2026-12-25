import { ArrowLeft, ArrowRight, IndentIncrease, Redo2, Undo2 } from "lucide-react";
import { EditorView } from "@codemirror/view";
import { cursorCharLeft, cursorCharRight, indentMore, redo, undo } from "@codemirror/commands";

const symbols = ["|", "->", "_", "'", ";", ";;", ":", "=", "(", ")", "[", "]", "{", "}", "<", ">", "*", "+", "-", "^", "@", "~", "!", "#", "\"", "."];

const onEditor = (command: (v: EditorView) => boolean) => () => {
  const el = document.activeElement?.closest(".cm-editor");
  const v = el instanceof HTMLElement ? EditorView.findFromDOM(el) : null;
  if (v) command(v);
};

const keys: { label: React.ReactNode; title: string; run: () => void }[] = [
  { label: <Undo2 size={15} />, title: "Undo", run: onEditor(undo) },
  { label: <Redo2 size={15} />, title: "Redo", run: onEditor(redo) },
  { label: <ArrowLeft size={15} />, title: "Left", run: onEditor(cursorCharLeft) },
  { label: <ArrowRight size={15} />, title: "Right", run: onEditor(cursorCharRight) },
  { label: <IndentIncrease size={15} />, title: "Indent", run: onEditor(indentMore) },
  ...symbols.map((s) => ({ label: s, title: s, run: onEditor((v) => { v.dispatch(v.state.replaceSelection(s), { scrollIntoView: true }); return true; }) })),
];

export function KeyBar() {
  return (
    <div className="keybar" role="toolbar" aria-label="Keys">
      {keys.map((k) => (
        <button key={k.title} title={k.title} aria-label={k.title} onMouseDown={(e) => e.preventDefault()} onClick={k.run}>{k.label}</button>
      ))}
    </div>
  );
}
