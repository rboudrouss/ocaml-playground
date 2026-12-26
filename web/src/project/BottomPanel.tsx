import { type RefObject, useEffect, useRef } from "react";
import { relative } from "../files/paths";
import { Terminal, type TerminalHandle } from "../terminal/Terminal";
import { Sash } from "../ui/Sash";
import { usePersisted } from "../ui/usePersisted";
import type { Theme } from "../ui/useTheme";
import type { BottomPanelState, BottomTab } from "./useBottomPanel";
import type { Problems } from "./useProblems";

const tabs: BottomTab[] = ["terminal", "output", "problems"];

type Props = { panel: BottomPanelState; problems: Problems; terminal: RefObject<TerminalHandle | null>; theme: Theme };

export function BottomPanel({ panel: { tab, show, output, clear }, problems, terminal, theme }: Props) {
  const [height, setHeight] = usePersisted("ocaml-playground-bottom-height", Math.round(innerHeight * 0.36));
  const pre = useRef<HTMLPreElement>(null);
  const open = (t: BottomTab) => {
    show(t);
    if (t === "terminal") terminal.current?.focus();
  };
  useEffect(() => { if (pre.current) pre.current.scrollTop = pre.current.scrollHeight; }, [output]);

  return (
    <>
      <Sash axis="y" size={height} min={80} max={() => innerHeight - 160} invert onResize={setHeight} />
      <div className="bottom" style={{ height }}>
        <div className="bottom-tabs">
          {tabs.map((t) => (
            <span key={t} className={tab === t ? "on" : ""} onClick={() => open(t)}>
              {t.toUpperCase()}{t === "problems" && problems.all.length ? ` (${problems.all.length})` : ""}
            </span>
          ))}
          {tab === "output" && <span className="clear" onClick={clear}>clear</span>}
        </div>
        <div className="bottom-body">
          <div style={{ display: tab === "terminal" ? "block" : "none", height: "100%" }}>
            <Terminal ref={terminal} visible={tab === "terminal"} theme={theme} />
          </div>
          {tab === "output" && <pre className="output" ref={pre}>{output}</pre>}
          {tab === "problems" && <ProblemList problems={problems} />}
        </div>
      </div>
    </>
  );
}

function ProblemList({ problems: { all, show } }: { problems: Problems }) {
  return (
    <div className="problems">
      {all.length === 0 && <div className="muted">No problems.</div>}
      {all.map((d, i) => (
        <div key={i} className={"problem " + d.severity} onClick={() => show(i)}>
          <span className="where">{relative(d.file)}:{d.line}:{d.col}</span>
          <pre>{d.message}</pre>
        </div>
      ))}
    </div>
  );
}
