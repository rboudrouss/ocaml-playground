import { copyFileSync, createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { type Connect, defineConfig, type Plugin } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const assets: Record<string, string> = {
  "wasm/ocamlrun.js": "runtime/out/ocamlrun.js",
  "wasm/ocamlrun.wasm": "runtime/out/ocamlrun.wasm",
  "wasm/dune.js": "dune-wasm/out/dune.js",
  "wasm/dune.wasm": "dune-wasm/out/dune.wasm",
  "wasm/opam.js": "opam-wasm/out/opam.js",
  "wasm/opam.wasm": "opam-wasm/out/opam.wasm",
  "wasm/ocamllsp.js": "lsp-wasm/out/ocamllsp.js",
  "wasm/ocamllsp.wasm": "lsp-wasm/out/ocamllsp.wasm",
  "bundle/base.tar.gz": "out/bundle/base.tar.gz",
};
const types: Record<string, string> = { ".wasm": "application/wasm", ".js": "text/javascript", ".gz": "application/gzip" };

// the programs of the kernel and the base image, from their build directories
function kernelAssets(): Plugin {
  let outDir = "dist";
  const serve = (server: { middlewares: Connect.Server }) => {
    server.middlewares.use("/proxy/", async (req, res) => {
      const url = (req.url ?? "").replace(/^\//, "");
      if (!/^https:\/\//.test(url) || req.method !== "GET") { res.statusCode = 400; return res.end(); }
      try {
        const r = await fetch(url, { redirect: "follow" });
        res.statusCode = r.status;
        res.setHeader("Content-Type", r.headers.get("content-type") ?? "application/octet-stream");
        res.end(Buffer.from(await r.arrayBuffer()));
      } catch (e) {
        res.statusCode = 502;
        res.end(String(e));
      }
    });
    server.middlewares.use((req, res, next) => {
      const name = (req.url ?? "").split("?")[0].replace(/^\//, "");
      const src = assets[name];
      if (!src || !existsSync(join(root, src))) return next();
      const file = join(root, src);
      res.setHeader("Content-Type", types[extname(file)] ?? "application/octet-stream");
      res.setHeader("Content-Length", statSync(file).size);
      res.setHeader("Cache-Control", "no-cache");
      createReadStream(file).pipe(res);
    });
  };
  return {
    name: "kernel-assets",
    configResolved(c) { outDir = c.build.outDir; },
    configureServer: serve,
    configurePreviewServer: serve,
    closeBundle() {
      for (const [name, src] of Object.entries(assets)) {
        const dst = join(outDir, name);
        mkdirSync(dirname(dst), { recursive: true });
        copyFileSync(join(root, src), dst);
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), kernelAssets()],
  server: { fs: { allow: [root] } },
  worker: { format: "es" },
  build: { target: "es2022" },
});
