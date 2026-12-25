import { useState } from "react";
import { temporary } from "../share/link";
import { InputHistory } from "../ui/InputHistory";
import { load, store } from "../ui/usePersisted";

const HISTORY_KEY = "ow.repl.history";
const HISTORY_MAX = 200;

type Props = { short: boolean; onSubmit: (code: string) => void; onInterrupt: () => void };

export function Prompt({ short, onSubmit, onInterrupt }: Props) {
  const [code, setCode] = useState("");
  const [history] = useState(() => new InputHistory(temporary ? [] : load<string[]>(HISTORY_KEY, []), HISTORY_MAX));

  const submit = () => {
    if (!code.trim()) return;
    if (history.add(code) && !temporary) store(HISTORY_KEY, history.entries);
    onSubmit(code);
    setCode("");
  };
  const browse = (step: 1 | -1) => {
    const entry = history.browse(step, code);
    if (entry !== null) setCode(entry);
  };
  const actionFor = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    const { selectionStart, selectionEnd } = e.currentTarget;
    if (e.key === "Enter" && !e.shiftKey) return submit;
    if (e.key === "ArrowUp" && !code.slice(0, selectionStart).includes("\n")) return () => browse(-1);
    if (e.key === "ArrowDown" && !code.slice(selectionEnd).includes("\n")) return () => browse(1);
    if (e.key === "c" && e.ctrlKey && selectionStart === selectionEnd) return onInterrupt;
  };

  return (
    <div className="repl-prompt">
      <span className="repl-line">#</span>
      <textarea value={code} rows={Math.min(8, code.split("\n").length)} spellCheck={false}
        title="Enter evaluates, Shift+Enter adds a line, Up and Down go through the history, Ctrl+C interrupts"
        placeholder={short ? "An expression" : "An expression to evaluate, e.g. List.rev squares"}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => {
          const action = actionFor(e);
          if (!action) return;
          e.preventDefault();
          action();
        }} />
    </div>
  );
}
