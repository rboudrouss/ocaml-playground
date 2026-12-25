import { useEffect, useRef } from "react";
import { CircleAlert, Loader2 } from "lucide-react";
import { lastLine } from "./text";
import type { Block, Info, Phrase } from "./Transcript";

const STICKY_PX = 40;

type Props = {
  blocks: Block[];
  running: boolean;
  stacked: boolean;
  onStop: () => void;
  onClear: () => void;
  onGoto: (line: number) => void;
};

function useStickToBottom(content: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const stuck = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && stuck.current) el.scrollTop = el.scrollHeight;
  }, [content]);
  const onScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    stuck.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICKY_PX;
  };
  return { ref, onScroll };
}

export function Results({ blocks, running, stacked, onStop, onClear, onGoto }: Props) {
  const scroller = useStickToBottom(blocks);
  return (
    <>
      <div className="repl-head">
        <span>RESULTS</span>
        {running && <span className="repl-status"><Loader2 className="spin" size={12} /> running</span>}
        <span className="spacer" />
        {running && <button className="link" onClick={onStop} title="Interrupt (Ctrl+C in the prompt)">stop</button>}
        {blocks.length > 0 && !running && <button className="link" onClick={onClear}>clear</button>}
      </div>
      <div className="repl-blocks" {...scroller}>
        {blocks.length === 0 && !running && <Help stacked={stacked} />}
        {blocks.map((b) => (b.kind === "info" ? <InfoBlock key={b.key} info={b} /> : <PhraseBlock key={b.key} phrase={b} onGoto={onGoto} />))}
      </div>
    </>
  );
}

function Help({ stacked }: { stacked: boolean }) {
  return (
    <div className="repl-help">
      {stacked ? (
        <p><em>Run</em> runs the file and shows the value of each phrase here and next to its line. The prompt below evaluates an expression in the same session.</p>
      ) : (
        <>
          <p><kbd>Ctrl+Enter</kbd> runs the file and shows the value of each phrase here and next to its line.</p>
          <p><kbd>Shift+Enter</kbd> evaluates the selection or the current line in the same session, like the prompt below.</p>
        </>
      )}
      <p>Libraries added above are installed from opam.</p>
    </div>
  );
}

function InfoBlock({ info: { state, text, log } }: { info: Info }) {
  return (
    <div className={"repl-block info " + state}>
      <div className="repl-info">
        {state === "running" && <Loader2 className="spin" size={12} />}
        {state === "error" && <CircleAlert size={12} />}
        <span>{text}</span>
      </div>
      {state === "running" && log && <div className="repl-tail">{lastLine(log, 120)}</div>}
      {state === "error" && log && <details><summary>log</summary><pre>{log}</pre></details>}
    </div>
  );
}

function PhraseBlock({ phrase, onGoto }: { phrase: Phrase; onGoto: (line: number) => void }) {
  const { from, input, out, result, line, endLine } = phrase;
  const value = result?.text.trimEnd();
  if (!input && !out && !value) return null;
  return (
    <div className={"repl-block" + (result && !result.ok ? " failed" : "")}>
      {from === "file" && line > 0 ? (
        <span className="repl-line" title={`Line ${line}${endLine > line ? `-${endLine}` : ""}`} onClick={() => onGoto(line)}>{line}</span>
      ) : (
        <span className="repl-line">{input ? "#" : ""}</span>
      )}
      <div className="repl-body">
        {input && <pre className="repl-input">{input}</pre>}
        {out && <pre className="repl-out">{out}</pre>}
        {value && <pre className={"repl-result" + (result!.ok ? "" : " error")}>{value}</pre>}
      </div>
    </div>
  );
}
