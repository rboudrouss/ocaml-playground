import { useEffect, useRef } from "react";
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { StreamLanguage, bracketMatching, indentOnInput, syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { oCaml } from "@codemirror/legacy-modes/mode/mllike";
import { commonLisp } from "@codemirror/legacy-modes/mode/commonlisp";
import { linter, lintGutter, type Diagnostic as CmDiagnostic } from "@codemirror/lint";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { oneDark } from "@codemirror/theme-one-dark";
import type { Diagnostic } from "../lib/diagnostics";

function language(path: string) {
  const base = path.split("/").pop() ?? "";
  if (/\.mli?$|\.mll$|\.mly$/.test(base)) return StreamLanguage.define(oCaml);
  if (base === "dune" || base === "dune-project" || base === "dune-workspace") return StreamLanguage.define(commonLisp);
  return [];
}

function offset(doc: EditorState["doc"], line: number, col: number) {
  if (line < 1) return 0;
  if (line > doc.lines) return doc.length;
  const l = doc.line(line);
  return Math.min(l.from + col, l.to);
}

type Props = {
  path: string;
  text: string;
  diagnostics: Diagnostic[];
  onChange: (text: string) => void;
  onSave: () => void;
  extraKeys?: { key: string; run: () => boolean }[];
};

export function Editor({ path, text, diagnostics, onChange, onSave, extraKeys = [] }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const lint = useRef(new Compartment());
  const cbs = useRef({ onChange, onSave });
  cbs.current = { onChange, onSave };

  useEffect(() => {
    const state = EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        history(),
        indentOnInput(),
        bracketMatching(),
        closeBrackets(),
        autocompletion(),
        highlightSelectionMatches(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        language(path),
        oneDark,
        lintGutter(),
        lint.current.of([]),
        EditorState.tabSize.of(2),
        keymap.of([
          { key: "Mod-s", run: () => { cbs.current.onSave(); return true; }, preventDefault: true },
          ...extraKeys,
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...completionKeymap,
          indentWithTab,
        ]),
        EditorView.updateListener.of((u) => { if (u.docChanged) cbs.current.onChange(u.state.doc.toString()); }),
      ],
    });
    const v = new EditorView({ state, parent: host.current! });
    view.current = v;
    return () => v.destroy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    if (v.state.doc.toString() !== text) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
  }, [text]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.dispatch({
      effects: lint.current.reconfigure(
        linter((cv) => diagnostics.map((d): CmDiagnostic => {
          const from = offset(cv.state.doc, d.line, d.col);
          const to = Math.max(from, offset(cv.state.doc, d.endLine, d.endCol));
          return { from, to, severity: d.severity, message: d.message };
        }), { delay: 0 }),
      ),
    });
  }, [diagnostics, path]);

  return <div className="editor" ref={host} />;
}
