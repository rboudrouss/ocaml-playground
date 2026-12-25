export type Target = "wasm64" | "wasm32";

export const jspi = () => "Suspending" in WebAssembly && "promising" in WebAssembly;

export const memory64 = () => {
  try {
    new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 4, 0]));
    return true;
  } catch {
    return false;
  }
};

export const target: Target = new URLSearchParams(location.search).has("wasm32") || !memory64() ? "wasm32" : "wasm64";
