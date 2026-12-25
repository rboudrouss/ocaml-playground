export const firstLine = (s: string, max = 100) => {
  const line = s.trim().split("\n")[0] ?? "";
  return line.length > max ? line.slice(0, max - 1) + "…" : line;
};

export const lastLine = (s: string, max?: number) => firstLine(s.trimEnd().split("\n").pop() ?? "", max);

export const errorLine = (text: string) => {
  const i = text.search(/^(Error|Exception)/m);
  return firstLine(i >= 0 ? text.slice(i) : text);
};
