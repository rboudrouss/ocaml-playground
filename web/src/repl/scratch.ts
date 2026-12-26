import { kernel } from "../kernel/kernel";
import { isPpx } from "./libraries";

export const SCRATCH = "/work/scratch";
export const SCRATCH_FILE = `${SCRATCH}/main.ml`;
const DUNE = `${SCRATCH}/dune`;

export const starter = `let greet name = Printf.sprintf "Hello, %s!" name

let () = print_endline (greet "OCaml")

let squares = List.init 10 (fun i -> i * i)

let sum = List.fold_left ( + ) 0 squares

type shape = Circle of float | Rect of float * float

let area = function
  | Circle r -> Float.pi *. r *. r
  | Rect (w, h) -> w *. h

let areas = List.map area [ Circle 1.; Rect (2., 3.) ]
`;

const MODULE = `${SCRATCH}/scratch_libs.ml`;

const fields = (name: string, items: string[]) => (items.length ? ` (${name} ${items.join(" ")})` : "");
const duneFile = (libs: string[], ppx: string[]) => {
  const pps = ppx.length ? ` (preprocess (pps ${ppx.join(" ")}))` : "";
  return `(library (name scratch_libs) (modules scratch_libs)${fields("libraries", libs)}${pps})\n` +
    `(executable (name main) (modules main) (libraries scratch_libs)${pps})\n`;
};

export const libsOf = (dune: string) => {
  const lib = /\(library \(name scratch_libs\)[^\n]*/.exec(dune)?.[0] ?? "";
  const items = (re: RegExp) => (re.exec(lib)?.[1] ?? "").split(/\s+/).filter(Boolean);
  return [...items(/\(libraries([^)]*)\)/), ...items(/\(pps([^)]*)\)/)];
};

export async function writeLibs(libs: string[]) {
  const ppx = await Promise.all(libs.map(isPpx));
  if (!(await kernel.exists(MODULE))) await kernel.write(MODULE, "");
  await kernel.write(DUNE, duneFile(libs.filter((_, i) => !ppx[i]), libs.filter((_, i) => ppx[i])));
}

export async function ensureScratch(text?: string) {
  if (text !== undefined || !(await kernel.exists(SCRATCH_FILE))) {
    await kernel.write(`${SCRATCH}/dune-project`, "(lang dune 3.0)\n");
    await kernel.write(SCRATCH_FILE, text ?? starter);
  }
  const dune = (await kernel.exists(DUNE)) ? await kernel.read(DUNE) : "";
  const libs = libsOf(dune);
  if (!dune.includes("(modules scratch_libs)")) await writeLibs(libs);
  return { text: await kernel.read(SCRATCH_FILE), libs };
}

// the toplevel directives loading the libraries and setting their ppx
export const setupCommand = async () =>
  (await kernel.read(DUNE)).includes("(pps ") ? ["dune", "ocaml", "top-module", "scratch_libs.ml"] : ["dune", "top"];
