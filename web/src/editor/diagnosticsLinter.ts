import type { Text } from "@codemirror/state";
import { linter, type Diagnostic as LintDiagnostic } from "@codemirror/lint";
import type { Diagnostic } from "../kernel/diagnostics";

export function offsetOf(doc: Text, line: number, col: number) {
  if (line < 1) return 0;
  if (line > doc.lines) return doc.length;
  const l = doc.line(line);
  return Math.min(l.from + col, l.to);
}

export const diagnosticsLinter = (diagnostics: Diagnostic[]) =>
  linter(({ state: { doc } }) => diagnostics.map((d): LintDiagnostic => {
    const from = offsetOf(doc, d.line, d.col);
    const to = Math.max(from, offsetOf(doc, d.endLine, d.endCol));
    return { from, to, severity: d.severity, message: d.message };
  }), { delay: 0 });
