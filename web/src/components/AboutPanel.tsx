import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { kernel } from "../lib/kernel";
import { clearCaches } from "../lib/update";
import type { Theme } from "../lib/theme";

const repo = "https://github.com/rboudrouss/ocaml-playground";

const names: Record<string, string> = {
  ocaml: "OCaml",
  dune: "dune",
  "ocaml-lsp-server": "ocaml-lsp-server",
  llvm: "clang (LLVM)",
  dash: "dash",
  make: "GNU make",
  sed: "GNU sed",
  gawk: "GNU awk",
  coreutils: "GNU coreutils",
  grep: "GNU grep",
  diffutils: "GNU diffutils",
  findutils: "GNU findutils",
};

const replShortcuts: [string, string][] = [
  ["Ctrl+Enter", "Run the file from the start"],
  ["Shift+Enter", "Evaluate the selection or the line"],
  ["Enter, Shift+Enter", "In the prompt: evaluate, new line"],
  ["Up, Down", "History of the prompt"],
  ["Ctrl+C", "In the prompt: interrupt the evaluation"],
];

const shortcuts: [string, string][] = [
  ["Ctrl+S", "Save"],
  ["Ctrl+B", "Build"],
  ["Ctrl+Enter", "Build and run"],
  ["Shift+Enter", "Send the selection or the line to the toplevel"],
  ["F12, Ctrl+click", "Go to definition"],
  ["F8, Shift+F8", "Next, previous problem"],
  ["Ctrl+F", "Find, replace"],
  ["Ctrl+C", "Interrupt the terminal's program, again if it does not stop"],
  ["Ctrl+D", "End of input: leaves the toplevel"],
  ["Up, Down", "History, one per shell and toplevel"],
  ["Ctrl+W, Ctrl+K, Ctrl+U", "Delete a word, to the end, to the start"],
  ["Ctrl+←, Ctrl+→", "Move by word"],
];

const jspi = () => "Suspending" in WebAssembly && "promising" in WebAssembly;
const memory64 = () => {
  try {
    return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 5, 3, 1, 4, 0]));
  } catch {
    return false;
  }
};
const size = (n: number) => (n > 1 << 30 ? `${(n / (1 << 30)).toFixed(1)} GB` : `${Math.round(n / (1 << 20))} MB`);

type Props = {
  temporary: boolean;
  theme: Theme;
  setTheme: (t: Theme) => void;
  proxy: string;
  setProxy: (p: string) => void;
  version: number;
};

export function AboutPanel({ temporary, theme, setTheme, proxy, setProxy, version }: Props) {
  const b = __OW_BUILD__;
  const [storage, setStorage] = useState<{ usage?: number; quota?: number; persisted?: boolean }>({});
  const [installed, setInstalled] = useState<number | null>(null);
  const [proxyText, setProxyText] = useState(proxy);

  const refresh = async () => {
    const e = await navigator.storage?.estimate?.().catch(() => ({}) as StorageEstimate);
    const persisted = await navigator.storage?.persisted?.().catch(() => false);
    setStorage({ usage: e?.usage, quota: e?.quota, persisted });
  };
  useEffect(() => { refresh(); }, [version]);
  useEffect(() => {
    kernel.packages().then((p) => setInstalled(Object.keys(p.installed).filter((n) => !p.base.includes(n)).length));
  }, [version]);

  const reset = async () => {
    if (!confirm("Delete all your files and installed packages from this browser?")) return;
    await kernel.reset();
    await clearCaches();
    localStorage.clear();
    location.reload();
  };
  const commit = b.commit.replace(/-dirty$/, "");

  return (
    <div className="side-panel about">
      <div className="side-title"><span>ABOUT</span></div>
      <div className="about-body">
        <section>
          <p>
            OCaml in the browser: the compiler, dune, opam, ocaml-lsp-server, clang and a POSIX shell, compiled to WebAssembly and
            run in the page. Nothing runs on a server: your files and packages stay in this browser.
          </p>
          <p className="links">
            <a href={repo} target="_blank" rel="noreferrer">Source <ExternalLink size={11} /></a>
            <a href="https://github.com/rboudrouss/ocaml-emcc" target="_blank" rel="noreferrer">ocaml-emcc <ExternalLink size={11} /></a>
            <a href={`${repo}/issues`} target="_blank" rel="noreferrer">Report a problem <ExternalLink size={11} /></a>
          </p>
        </section>
        <section>
          <h4>This version</h4>
          <table>
            <tbody>
              <tr><td>Commit</td><td>{b.commit ? <a href={`${repo}/commit/${commit}`} target="_blank" rel="noreferrer">{b.commit}</a> : "unknown"}</td></tr>
              {b.date && <tr><td>Date</td><td>{new Date(b.date).toLocaleString()}</td></tr>}
              {Object.entries(names).filter(([k]) => b.versions[k]).map(([k, n]) => (
                <tr key={k}><td>{n}</td><td>{b.versions[k]}</td></tr>
              ))}
              <tr><td>Patches</td><td>{b.patches}, in deps/</td></tr>
            </tbody>
          </table>
        </section>
        <section>
          <h4>This browser</h4>
          <table>
            <tbody>
              <tr><td>JSPI</td><td className={jspi() ? "yes" : "no"}>{jspi() ? "yes" : "no"}</td></tr>
              <tr><td>memory64</td><td className={memory64() ? "yes" : "no"}>{memory64() ? "yes" : "no"}</td></tr>
              {storage.usage !== undefined && <tr><td>Storage</td><td>{size(storage.usage)}{storage.quota ? ` of ${size(storage.quota)}` : ""}</td></tr>}
              <tr><td>Session</td><td>{temporary ? "temporary, nothing saved" : "saved in this browser"}</td></tr>
              {installed !== null && <tr><td>Packages</td><td>{installed} installed with opam</td></tr>}
            </tbody>
          </table>
          {!storage.persisted && navigator.storage?.persist && (
            <button onClick={() => navigator.storage.persist().then(refresh)} title="Asks the browser not to clear this site's data when space runs low">
              Keep my data when space runs low
            </button>
          )}
        </section>
        <section>
          <h4>Settings</h4>
          <label className="setting">
            Theme
            <select value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </label>
          <label className="setting column">
            Download proxy, for the hosts of opam packages without CORS
            <input className="field" value={proxyText} onChange={(e) => setProxyText(e.target.value)}
              onBlur={() => proxyText !== proxy && setProxy(proxyText)} onKeyDown={(e) => { if (e.key === "Enter") setProxy(proxyText); }} />
          </label>
        </section>
        <section>
          <h4>Shortcuts in the REPL</h4>
          <table>
            <tbody>{replShortcuts.map(([k, v]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{v}</td></tr>)}</tbody>
          </table>
          <h4>Shortcuts in a project</h4>
          <table>
            <tbody>{shortcuts.map(([k, v]) => <tr key={k}><td><kbd>{k}</kbd></td><td>{v}</td></tr>)}</tbody>
          </table>
        </section>
        <section>
          <button className="danger" onClick={reset}>Delete all data</button>
        </section>
      </div>
    </div>
  );
}
