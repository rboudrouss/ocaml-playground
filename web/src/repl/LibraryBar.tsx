import { useState } from "react";
import { CircleAlert, Loader2, Plus, X } from "lucide-react";
import type { LibraryState } from "./useLibraries";
import { usePackageSearch } from "./usePackageSearch";

const BLUR_MS = 150;

type Props = {
  libs: string[];
  states: Record<string, LibraryState>;
  onAdd: (lib: string) => void;
  onRemove: (lib: string) => void;
};

export function LibraryBar({ libs, states, onAdd, onRemove }: Props) {
  const [adding, setAdding] = useState(false);
  const search = usePackageSearch();

  const open = () => {
    setAdding(true);
    search.load();
  };
  const close = () => setAdding(false);
  const choose = (name: string) => {
    close();
    onAdd(name);
  };

  return (
    <div className="libbar-wrap">
      <div className="libbar">
        <span className="libbar-title">Libraries</span>
        {libs.map((lib) => <LibraryChip key={lib} lib={lib} state={states[lib]} onRemove={() => onRemove(lib)} />)}
        {adding
          ? <LibraryPicker search={search} onChoose={choose} onClose={close} />
          : <button className="chip add" onClick={open} title="Install an opam package and load it in the REPL"><Plus size={11} /> Add</button>}
      </div>
    </div>
  );
}

function LibraryChip({ lib, state, onRemove }: { lib: string; state?: LibraryState; onRemove: () => void }) {
  const installing = state?.state === "installing";
  return (
    <span className={"chip" + (state ? ` ${state.state}` : "")} title={state?.message ?? (installing ? "Installing" : `#require "${lib}"`)}>
      {installing && <Loader2 className="spin" size={11} />}
      {state?.state === "error" && <CircleAlert size={11} />}
      {lib}
      <X size={11} onClick={onRemove} />
    </span>
  );
}

type PickerProps = { search: ReturnType<typeof usePackageSearch>; onChoose: (name: string) => void; onClose: () => void };

function LibraryPicker({ search, onChoose, onClose }: PickerProps) {
  const { query, setQuery, wanted, matches, installed, fetching } = search;
  const [selected, setSelected] = useState(0);

  const submit = () => {
    const isSublibrary = wanted.includes(".");
    const name = isSublibrary ? wanted : matches[selected] ?? wanted;
    if (name) onChoose(name);
  };
  const actions: Record<string, () => void> = {
    ArrowDown: () => setSelected((i) => Math.min(i + 1, matches.length - 1)),
    ArrowUp: () => setSelected((i) => Math.max(i - 1, 0)),
    Enter: submit,
    Escape: onClose,
  };

  return (
    <span className="libpick">
      <input autoFocus value={query} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="done"
        placeholder={fetching ? "Fetching the package list…" : "opam package or library, e.g. yojson"}
        onChange={(e) => { setQuery(e.target.value); setSelected(0); }}
        onBlur={() => setTimeout(onClose, BLUR_MS)}
        onKeyDown={(e) => {
          const action = actions[e.key];
          if (!action) return;
          e.preventDefault();
          action();
        }} />
      {(fetching || matches.length > 0) && (
        <div className="libpick-list">
          {fetching && <div className="muted"><Loader2 className="spin" size={11} /> Fetching the package list…</div>}
          {!wanted && matches.length > 0 && <div className="libpick-hint">Popular</div>}
          {matches.map((name, i) => (
            <div key={name} className={i === selected ? "on" : ""} onMouseDown={(e) => { e.preventDefault(); onChoose(name); }}>
              {name}{installed[name] !== undefined && <span className="muted"> installed</span>}
            </div>
          ))}
        </div>
      )}
    </span>
  );
}
