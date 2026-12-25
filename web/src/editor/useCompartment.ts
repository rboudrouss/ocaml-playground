import { type RefObject, useEffect, useState } from "react";
import { Compartment, type Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export function useCompartment(view: RefObject<EditorView | null>, extension: Extension) {
  const [compartment] = useState(() => new Compartment());
  useEffect(() => { view.current?.dispatch({ effects: compartment.reconfigure(extension) }); }, [view, compartment, extension]);
  return compartment.of(extension);
}
