import { execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { type Connect, defineConfig, type Plugin } from "vite";
import { assets, types } from "./assets.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
function buildInfo() {
  const git = (args: string) => {
    try { return execSync(`git ${args}`, { cwd: root, encoding: "utf8" }).trim(); } catch { return ""; }
  };
  const makefile = readFileSync(join(root, "Makefile"), "utf8");
  const vars = Object.fromEntries([...makefile.matchAll(/^([\w-]+) := (.*)$/gm)].map((m) => [m[1], m[2]]));
  const expand = (v: string) => v.replace(/\$\(([\w-]+)\)/g, (_, n) => vars[n] ?? "");
  const versions = Object.entries(vars)
    .filter(([k]) => k.endsWith("_URL"))
    .map(([k, v]) => [k.slice(0, -4), /-(\d+(?:\.\d+)+)(?:\.src)?\.(?:tar|tbz)/.exec(expand(v))?.[1]])
    .filter(([, v]) => v);
  const patches = readdirSync(join(root, "deps")).reduce((n, d) => {
    const p = join(root, "deps", d, "patches");
    return n + (existsSync(p) ? readdirSync(p).filter((f) => f.endsWith(".patch")).length : 0);
  }, 0);
  return {
    commit: git("describe --always --dirty --abbrev=10"),
    date: git("log -1 --format=%cI"),
    built: new Date().toISOString(),
    versions: Object.fromEntries(versions),
    patches,
  };
}
const build = buildInfo();

function versionFile(): Plugin {
  return {
    name: "version-file",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ commit: build.commit, built: build.built, programs: JSON.parse(process.env.OW_PROGRAMS ?? "null") }) });
    },
  };
}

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
      if (process.env.VITE_OW_ASSETS) return;
      for (const [name, src] of Object.entries(assets)) {
        if (!existsSync(join(root, src))) continue;
        const dst = join(outDir, name);
        mkdirSync(dirname(dst), { recursive: true });
        copyFileSync(join(root, src), dst);
      }
    },
  };
}

// sw.js with the files of this build and their revisions
function serviceWorker(): Plugin {
  let outDir = "dist";
  const revision = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);
  return {
    name: "service-worker",
    apply: "build",
    configResolved(c) { outDir = c.build.outDir; },
    closeBundle() {
      const site: [string, string][] = [];
      const walk = (dir: string) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          const file = join(dir, e.name);
          const path = relative(outDir, file).split(sep).join("/");
          if (e.isDirectory()) { if (!/^(wasm|bundle|wasm32)$/.test(path)) walk(file); }
          else if (!/^(sw\.js|version\.json)$/.test(path)) site.push([path === "index.html" ? "" : path, revision(file)]);
        }
      };
      walk(outDir);
      const remote: Record<string, string> | null = process.env.VITE_OW_ASSETS ? JSON.parse(process.env.VITE_OW_ASSETS) : null;
      const programs: [string, string, string][] = [];
      for (const name of Object.keys(assets)) {
        if (remote?.[name]) programs.push([name, remote[name], new URL(remote[name]).pathname.split("/")[1]]);
        else if (!remote && existsSync(join(outDir, name))) programs.push([name, name, revision(join(outDir, name))]);
      }
      const fill = (src: string, name: string, list: unknown[]) => {
        const line = `const ${name} = [];`;
        if (!src.includes(line)) throw new Error(`sw.js: no "${line}" line`);
        return src.replace(line, () => `const ${name} = ${JSON.stringify(list)};`);
      };
      const template = readFileSync(join(root, "web/sw.js"), "utf8");
      writeFileSync(join(outDir, "sw.js"), fill(fill(template, "site", site), "programs", programs));
    },
  };
}

export default defineConfig({
  plugins: [react(), kernelAssets(), versionFile(), serviceWorker()],
  define: { __OW_BUILD__: JSON.stringify(build) },
  server: { fs: { allow: [root] } },
  worker: { format: "es" },
  build: { target: "es2022" },
});
