import { useEffect } from "react";
import { usePersisted } from "./usePersisted";

const isAltZ = (e: KeyboardEvent) => {
  const z = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === "z" : e.code === "KeyZ";
  return z && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
};

export function useLineWrap() {
  const [wrap, setWrap] = usePersisted("ocaml-playground-wrap", false);
  useEffect(() => {
    const toggle = (e: KeyboardEvent) => {
      if (!isAltZ(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setWrap((w) => !w);
    };
    addEventListener("keydown", toggle, true);
    return () => removeEventListener("keydown", toggle, true);
  }, [setWrap]);
  return wrap;
}
