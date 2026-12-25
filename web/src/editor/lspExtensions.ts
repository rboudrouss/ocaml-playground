import type { EditorState } from "@codemirror/state";
import { EditorView, hoverTooltip, keymap } from "@codemirror/view";
import { autocompletion, type Completion, type CompletionContext } from "@codemirror/autocomplete";
import { languageOf, lsp, pathOf, type Position } from "../kernel/lsp";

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

export function lspExtensions(path: string, onDefinition: (path: string, line: number, col: number) => void) {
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
