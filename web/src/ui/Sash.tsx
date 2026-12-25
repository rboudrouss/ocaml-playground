type Props = {
  axis: "x" | "y";
  size: number;
  min: number;
  max: () => number;
  invert?: boolean;
  onResize: (size: number) => void;
};

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

export function Sash({ axis, size, min, max, invert = false, onResize }: Props) {
  const position = (e: { clientX: number; clientY: number }) => (axis === "x" ? e.clientX : e.clientY);

  const startDrag = (e: React.MouseEvent) => {
    e.preventDefault();
    const origin = position(e);
    const move = (ev: MouseEvent) => {
      const moved = position(ev) - origin;
      onResize(clamp(size + (invert ? -moved : moved), min, max()));
    };
    const stop = () => {
      removeEventListener("mousemove", move);
      removeEventListener("mouseup", stop);
      document.body.classList.remove("dragging", axis);
    };
    document.body.classList.add("dragging", axis);
    addEventListener("mousemove", move);
    addEventListener("mouseup", stop);
  };

  return <div className={`sash ${axis === "x" ? "vertical" : "horizontal"}`} onMouseDown={startDrag} />;
}
