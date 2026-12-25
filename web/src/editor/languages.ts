import { StreamLanguage } from "@codemirror/language";
import { oCaml } from "@codemirror/legacy-modes/mode/mllike";
import { commonLisp } from "@codemirror/legacy-modes/mode/commonlisp";
import { c, cpp } from "@codemirror/legacy-modes/mode/clike";
import { baseName } from "../files/paths";

export function language(path: string) {
  const base = baseName(path);
  if (/\.mli?$|\.mll$|\.mly$/.test(base)) return StreamLanguage.define(oCaml);
  if (base === "dune" || base === "dune-project" || base === "dune-workspace") return StreamLanguage.define(commonLisp);
  if (/\.[ch]$/.test(base)) return StreamLanguage.define(c);
  if (/\.(cc|cpp|cxx|hh|hpp|hxx)$/.test(base)) return StreamLanguage.define(cpp);
  return [];
}
