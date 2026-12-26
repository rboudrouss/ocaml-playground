import { Loader2 } from "lucide-react";

export function BootScreen({ failed, message }: { failed: boolean; message: string }) {
  return (
    <>
      <div className="boot-title">OCaml Playground</div>
      {failed ? (
        <>
          <div className="boot-error">{message}</div>
          <div className="boot-hint">This page needs WebAssembly JSPI (Chrome or Edge 137, Firefox 153, Safari 27 or later).</div>
        </>
      ) : (
        <div className="boot-msg"><Loader2 className="spin" size={16} /> {message}…</div>
      )}
    </>
  );
}
