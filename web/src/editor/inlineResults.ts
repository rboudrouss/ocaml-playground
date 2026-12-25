import { RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";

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

export const setInline = StateEffect.define<Inline[]>();
export const inlineField = StateField.define<DecorationSet>({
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
