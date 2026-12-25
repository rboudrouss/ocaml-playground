import { useEffect, useMemo, useRef } from "react";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLine, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, defaultHighlightStyle, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { lintGutter } from "@codemirror/lint";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from "@codemirror/autocomplete";
import { oneDark } from "@codemirror/theme-one-dark";
import type { Diagnostic } from "../kernel/diagnostics";
import { languageOf, lsp } from "../kernel/lsp";
import { useLatest } from "../ui/useLatest";
import { diagnosticsLinter, offsetOf } from "./diagnosticsLinter";
import { type Inline, inlineField, setInline } from "./inlineResults";
import { language } from "./languages";
import { lspExtensions } from "./lspExtensions";
import { useCompartment } from "./useCompartment";

export type Shortcuts = Record<string, (view: EditorView) => void>;
export type Target = { line: number; col: number };

type Props = {
  path: string;
  text: string;
  diagnostics: Diagnostic[];
  onChange: (text: string) => void;
  onSave: () => void;
  shortcuts: Shortcuts;
  goto?: Target | null;
  onDefinition?: (path: string, line: number, col: number) => void;
  dark: boolean;
  inline?: Inline[];
  wrap: boolean;
};

const LSP_DELAY = 300;
const nothing: Extension = [];
const noResults: Inline[] = [];

export const selectionOrLine = ({ state }: EditorView) => {
  const { main } = state.selection;
  return main.empty ? state.doc.lineAt(main.head).text : state.sliceDoc(main.from, main.to);
};

export function Editor({ path, text, diagnostics, onChange, onSave, shortcuts, goto, onDefinition, dark, inline = noResults, wrap }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useLatest({ onChange, onSave, onDefinition, shortcuts });

  const linting = useCompartment(view, useMemo(() => diagnosticsLinter(diagnostics), [diagnostics]));
  const theme = useCompartment(view, dark ? oneDark : nothing);
  const wrapping = useCompartment(view, wrap ? EditorView.lineWrapping : nothing);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onUpdate = EditorView.updateListener.of((u) => {
      if (!u.docChanged) return;
      const changed = u.state.doc.toString();
      latest.current.onChange(changed);
      clearTimeout(timer);
      timer = setTimeout(() => lsp.change(path, changed), LSP_DELAY);
    });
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
        languageOf(path) ? [] : autocompletion(),
        lspExtensions(path, (...at) => latest.current.onDefinition?.(...at)),
        highlightSelectionMatches(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        language(path),
        theme,
        wrapping,
        lintGutter(),
        linting,
        inlineField,
        EditorState.tabSize.of(2),
        keymap.of([
          { key: "Mod-s", run: () => { latest.current.onSave(); return true; }, preventDefault: true },
          ...Object.keys(shortcuts).map((key) => ({ key, run: (v: EditorView) => { latest.current.shortcuts[key](v); return true; } })),
          ...closeBracketsKeymap,
          ...defaultKeymap,
          ...searchKeymap,
          ...historyKeymap,
          ...completionKeymap,
          indentWithTab,
        ]),
        onUpdate,
      ],
    });
    const created = new EditorView({ state, parent: host.current! });
    view.current = created;
    lsp.open(path, text);
    return () => {
      clearTimeout(timer);
      view.current = null;
      created.destroy();
    };
  }, [path]);

  useEffect(() => {
    const v = view.current;
    if (!v || v.state.doc.toString() === text) return;
    v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: text } });
  }, [text]);

  useEffect(() => { view.current?.dispatch({ effects: setInline.of(inline) }); }, [inline, path]);

  useEffect(() => {
    const v = view.current;
    if (!v || !goto) return;
    const pos = offsetOf(v.state.doc, goto.line, goto.col);
    v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
    v.focus();
  }, [goto]);

  return <div className="editor" ref={host} />;
}
