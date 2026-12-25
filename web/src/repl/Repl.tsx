import { type Ref, useImperativeHandle, useState } from "react";
import { Editor, type Target, selectionOrLine } from "../editor/Editor";
import { Sash } from "../ui/Sash";
import { usePersisted } from "../ui/usePersisted";
import { LibraryBar } from "./LibraryBar";
import { Prompt } from "./Prompt";
import { Results } from "./Results";
import { SCRATCH_FILE } from "./scratch";
import { type ReplOptions, useRepl } from "./useRepl";

export type ReplHandle = { run: () => void; stop: () => void; save: () => Promise<void>; dirty: () => boolean };

type Props = ReplOptions & { ref: Ref<ReplHandle>; stacked: boolean; dark: boolean; wrap: boolean };

export function Repl({ ref, stacked, dark, wrap, ...options }: Props) {
  const { scratch, libraries, blocks, inline, diagnostics, running, run, evaluate, stop, clear } = useRepl(options);
  const [goto, setGoto] = useState<Target | null>(null);
  const [width, setWidth] = usePersisted("ow.repl.width", Math.round(innerWidth * 0.42));
  useImperativeHandle(ref, () => ({ run, stop, save: scratch.save, dirty: scratch.dirty }));

  const style = { display: options.visible ? undefined : "none" };
  if (scratch.text === null) return <div className="repl" style={style} />;

  return (
    <div className={"repl" + (stacked ? " stacked" : "")} style={style}>
      <div className="repl-left">
        <LibraryBar libs={scratch.libs} states={libraries.states} onAdd={libraries.add} onRemove={libraries.remove} />
        <Editor path={SCRATCH_FILE} text={scratch.text} diagnostics={diagnostics} dark={dark} wrap={wrap} inline={inline} goto={goto}
          onChange={scratch.edit} onSave={scratch.save}
          shortcuts={{ "Mod-Enter": run, "Shift-Enter": (view) => evaluate(selectionOrLine(view)) }} />
      </div>
      {!stacked && <Sash axis="x" size={width} min={260} max={() => innerWidth - 320} invert onResize={setWidth} />}
      <div className="repl-right" style={stacked ? undefined : { width }}>
        <Results blocks={blocks} running={running} stacked={stacked} onStop={stop} onClear={clear} onGoto={(line) => setGoto({ line, col: 0 })} />
        <Prompt short={stacked} onSubmit={evaluate} onInterrupt={stop} />
      </div>
    </div>
  );
}
