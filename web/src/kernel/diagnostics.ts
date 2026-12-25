import type { LspDiagnostic } from "./lsp";

export type Diagnostic = {
  file: string;
  line: number;
  col: number;
  endLine: number;
  endCol: number;
  severity: "error" | "warning" | "info";
  message: string;
};

const header = /^File "([^"]+)", lines? (\d+)(?:-(\d+))?, characters (\d+)-(\d+):?/;

// OCaml compiler messages in the output of dune, with paths relative to root
export function parseDiagnostics(output: string, root: string): Diagnostic[] {
  const out: Diagnostic[] = [];
  const lines = output.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const m = header.exec(lines[i]);
    if (!m) continue;
    const msg: string[] = [];
    let severity: Diagnostic["severity"] = "error";
    let j = i + 1;
    while (j < lines.length && /^\s*\d+ \||^\s+\^/.test(lines[j])) j++;
    for (; j < lines.length && !header.test(lines[j]) && !/^\s*\(cd |^-> required by/.test(lines[j]); j++) msg.push(lines[j]);
    const text = msg.join("\n").trim();
    if (/^Warning|^Alert/.test(text)) severity = "warning";
    const line = +m[2];
    const endLine = m[3] ? +m[3] : line;
    const file = m[1].startsWith("/") ? m[1] : `${root}/${m[1]}`;
    out.push({ file, line, col: +m[4], endLine, endCol: +m[5], severity, message: text.replace(/^Error: /, "") });
    i = j - 1;
  }
  return out;
}

export const fromLsp = (file: string, d: LspDiagnostic): Diagnostic => ({
  file,
  line: d.range.start.line + 1,
  col: d.range.start.character,
  endLine: d.range.end.line + 1,
  endCol: d.range.end.character,
  severity: d.severity === 1 || d.severity === undefined ? "error" : d.severity === 2 ? "warning" : "info",
  message: d.message,
});
