export type Theme = "dark" | "light";

export const systemTheme = (): Theme => (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");

export const terminalTheme = (t: Theme) =>
  t === "dark"
    ? { background: "#1e1e1e", foreground: "#d4d4d4", cursor: "#d4d4d4", selectionBackground: "#264f78" }
    : { background: "#ffffff", foreground: "#1f1f1f", cursor: "#1f1f1f", selectionBackground: "#add6ff",
        black: "#000000", white: "#7f7f7f", brightWhite: "#3f3f3f", yellow: "#946b00", brightYellow: "#7a5a00" };
