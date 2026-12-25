import { useEffect, useRef } from "react";
import { EditorState, Compartment, StateEffect, StateField, RangeSetBuilder } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, hoverTooltip, Decoration, WidgetType, type DecorationSet } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { StreamLanguage, bracketMatching, indentOnInput, syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { oCaml } from "@codemirror/legacy-modes/mode/mllike";
import { commonLisp } from "@codemirror/legacy-modes/mode/commonlisp";
import { c, cpp } from "@codemirror/legacy-modes/mode/clike";
import { linter, lintGutter, type Diagnostic as CmDiagnostic } from "@codemirror/lint";
import { searchKeymap, highlightSelectionMatches } from "@codemirror/search";
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext, type Completion } from "@codemirror/autocomplete";
import { oneDark } from "@codemirror/theme-one-dark";
import type { Diagnostic } from "../lib/diagnostics";
import { lsp, languageOf, pathOf, type Position } from "../lib/lsp";

const kinds: Record<number, string> = { 2: "method", 3: "function", 5: "property", 6: "variable", 7: "class", 8: "interface", 9: "namespace", 10: "property", 13: "enum", 14: "keyword", 20: "enum", 22: "type", 25: "type" };

function lspPosition(doc: EditorState["doc"], pos: number): Position {
  const l = doc.lineAt(pos);
  return { line: l.number - 1, character: pos - l.from };
}

function hoverText(contents: any): string {
  if (!contents) return "";
  if (typeof contents === "string") return contents;
  if (Array.isArray(contents)) return contents.map(hoverText).join("\n");
  return contents.value ?? "";
}

function lspExtensions(path: string, onDefinition: (path: string, line: number, col: number) => void) {
  if (!languageOf(path)) return [];
  const synced = (state: EditorState) => lsp.change(path, state.doc.toString());
  const definition = async (view: EditorView, pos: number) => {
    await synced(view.state);
    const r = await lsp.definition(path, lspPosition(view.state.doc, pos)).catch(() => null);
    const loc = Array.isArray(r) ? r[0] : r;
    if (loc?.uri) onDefinition(pathOf(loc.uri), loc.range.start.line + 1, loc.range.start.character);
  };
  return [
    hoverTooltip(async (view, pos) => {
      await synced(view.state);
      const r = await lsp.hover(path, lspPosition(view.state.doc, pos)).catch(() => null);
      const text = hoverText(r?.contents).replace(/^```ocaml\n?|```$|^\*\*\*$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
      if (!text) return null;
      return {
        pos,
        create: () => {
          const dom = document.createElement("pre");
          dom.className = "hover";
          dom.textContent = text;
          return { dom };
        },
      };
    }, { hoverTime: 350 }),
    autocompletion({
      override: [async (ctx: CompletionContext) => {
        const word = ctx.matchBefore(/[A-Za-z0-9_']*/);
        const before = ctx.state.sliceDoc(Math.max(0, ctx.pos - 1), ctx.pos);
        if (!ctx.explicit && (!word || word.from === word.to) && before !== ".") return null;
        await synced(ctx.state);
        const r = await lsp.completion(path, lspPosition(ctx.state.doc, ctx.pos)).catch(() => null);
        const items: any[] = Array.isArray(r) ? r : r?.items ?? [];
        const options: Completion[] = items.slice(0, 200).map((i) => ({ label: i.label, detail: i.detail, type: kinds[i.kind] }));
        return { from: word ? word.from : ctx.pos, options, validFor: /^[A-Za-z0-9_']*$/ };
      }],
    }),
    keymap.of([{ key: "F12", run: (v) => { definition(v, v.state.selection.main.head); return true; } }]),
    EditorView.domEventHandlers({
      mousedown: (e, view) => {
        if (!(e.ctrlKey || e.metaKey)) return false;
        const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos === null) return false;
        definition(view, pos);
        e.preventDefault();
        return true;
      },
    }),
  ];
}

function language(path: string) {
  const base = path.split("/").pop() ?? "";
  if (/\.mli?$|\.mll$|\.mly$/.test(base)) return StreamLanguage.define(oCaml);
  if (base === "dune" || base === "dune-project" || base === "dune-workspace") return StreamLanguage.define(commonLisp);
  if (/\.[ch]$/.test(base)) return StreamLanguage.define(c);
  if (/\.(cc|cpp|cxx|hh|hpp|hxx)$/.test(base)) return StreamLanguage.define(cpp);
  return [];
}

function offset(doc: EditorState["doc"], line: number, col: number) {
  if (line < 1) return 0;
  if (line > doc.lines) return doc.length;
  const l = doc.line(line);
  return Math.min(l.from + col, l.to);
}

export type Inline = { line: number; text: string; error?: boolean };

class InlineWidget extends WidgetType {
  constructor(readonly text: string, readonly error: boolean) { super(); }
  eq(o: InlineWidget) { return o.text === this.text && o.error === this.error; }
  toDOM() {
    const s = document.createElement("span");
    s.className = "cm-inline-result" + (this.error ? " error" : "");
    s.textContent = this.text;
    return s;
  }
  ignoreEvent() { return true; }
}

const setInline = StateEffect.define<Inline[]>();
const inlineField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setInline)) continue;
      const b = new RangeSetBuilder<Decoration>();
      for (const r of [...e.value].sort((a, b) => a.line - b.line)) {
        if (r.line < 1 || r.line > tr.state.doc.lines) continue;
        const at = tr.state.doc.line(r.line).to;
        b.add(at, at, Decoration.widget({ widget: new InlineWidget(r.text, !!r.error), side: 1 }));
      }
      deco = b.finish();
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

type Props = {
  path: string;
  text: string;
  diagnostics: Diagnostic[];
  onChange: (text: string) => void;
  onSave: () => void;
  extraKeys?: { key: string; run: (view: EditorView) => boolean }[];
  goto?: { line: number; col: number } | null;
  onDefinition?: (path: string, line: number, col: number) => void;
  dark?: boolean;
  inline?: Inline[];
  wrap?: boolean;
};

export function Editor({ path, text, diagnostics, onChange, onSave, extraKeys = [], goto, onDefinition = () => {}, dark = true, inline, wrap = false }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const lint = useRef(new Compartment());
  const theme = useRef(new Compartment());
  const wrapping = useRef(new Compartment());
  const cbs = useRef({ onChange, onSave, onDefinition });
  cbs.current = { onChange, onSave, onDefinition };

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
        languageOf(path) ? [] : autocompletion(),
        lspExtensions(path, (p, l, c) => cbs.current.onDefinition(p, l, c)),
        highlightSelectionMatches(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        language(path),
        theme.current.of(dark ? oneDark : []),
        wrapping.current.of(wrap ? EditorView.lineWrapping : []),
        lintGutter(),
        lint.current.of([]),
        inlineField,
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
    lsp.open(path, text);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sync = EditorView.updateListener.of((u) => {
      if (!u.docChanged) return;
      clearTimeout(timer);
      timer = setTimeout(() => lsp.change(path, u.state.doc.toString()), 300);
    });
    v.dispatch({ effects: StateEffect.appendConfig.of(sync) });
    return () => { clearTimeout(timer); v.destroy(); };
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

  useEffect(() => {
    view.current?.dispatch({ effects: theme.current.reconfigure(dark ? oneDark : []) });
  }, [dark]);

  useEffect(() => {
    view.current?.dispatch({ effects: wrapping.current.reconfigure(wrap ? EditorView.lineWrapping : []) });
  }, [wrap]);

  useEffect(() => {
    view.current?.dispatch({ effects: setInline.of(inline ?? []) });
  }, [inline, path]);

  useEffect(() => {
    const v = view.current;
    if (!v || !goto) return;
    const pos = offset(v.state.doc, goto.line, goto.col);
    v.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, { y: "center" }) });
    v.focus();
  }, [goto]);

  return <div className="editor" ref={host} />;
}
