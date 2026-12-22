import { copyFileSync, createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { type Connect, defineConfig, type Plugin } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const programs: Record<string, string> = {
  ocamlrun: "runtime/out",
  dune: "dune-wasm/out",
  opam: "opam-wasm/out",
  ocamllsp: "lsp-wasm/out",
  ocamlyacc: "tools/out",
  make: "tools/out",
  sed: "tools/out",
  gawk: "tools/out",
  coreutils: "tools/out",
  grep: "tools/out",
  diff: "tools/out",
  cmp: "tools/out",
  find: "tools/out",
  xargs: "tools/out",
  dash: "tools/out",
  clang: "clang-wasm/out",
  lld: "clang-wasm/out",
  "llvm-ar": "clang-wasm/out",
  chost: "runtime/out",
};
const assets: Record<string, string> = { "bundle/base.tar.gz": "out/bundle/base.tar.gz", "bundle/cc.tar.gz": "out/bundle/cc.tar.gz" };
for (const [name, dir] of Object.entries(programs))
  for (const ext of [".js", ".wasm"]) assets[`wasm/${name}${ext}`] = `${dir}/${name}${ext}`;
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
