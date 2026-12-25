import { useEffect, useRef } from "react";
import type { Exclusive } from "../app/useJobs";
import { messageOf } from "../ui/useNotices";
import { SCRATCH, setupCommand } from "./scratch";
import { Session } from "./Session";
import { toplevelSupport } from "./toplevelSupport";
import type { Transcript } from "./Transcript";
import type { Processes } from "./useProcesses";

const STOP_MS = 2500;

type Options = { processes: Processes; transcript: Transcript; exclusive: Exclusive };

export function useOcamlSession({ processes, transcript, exclusive }: Options) {
  const session = useRef<Session | null>(null);
  const loaded = useRef("");
  const setups = useRef(new Map<string, string>());

  const kill = () => session.current?.kill();
  useEffect(() => kill, []);

  const fail = (log: string) => {
    const info = transcript.info("Loading the libraries failed");
    info.log(log);
    info.end("error");
  };

  const setupFor = async (libs: string[]) => {
    if (!libs.length) return "";
    const key = libs.join(" ");
    const known = setups.current.get(key);
    if (known !== undefined) return known;
    const command = await setupCommand();
    const { code, log } = await exclusive(() => processes.exec(command, SCRATCH));
    if (code !== 0) throw new Error(log.trim() || `${command.join(" ")} failed`);
    setups.current.set(key, log);
    return log;
  };

  const start = async (libs: string[]) => {
    kill();
    session.current = null;
    let setup: string;
    try {
      setup = await setupFor(libs);
    } catch (e) {
      if (processes.stopped.current) transcript.info("Stopped while loading the libraries").end("error");
      else fail(messageOf(e));
      return null;
    }
    const s = new Session(SCRATCH, () => { if (session.current === s) session.current = null; });
    session.current = s;
    await s.start();
    const errors: string[] = [];
    if (setup) await s.request("quiet", setup, (m) => { if (typeof m !== "string" && m.t === "result" && !m.ok) errors.push(m.text ?? ""); });
    if (errors.length) fail(errors[errors.length - 1]);
    else for (const load of await toplevelSupport(setup)) await s.request("quiet", load, () => {});
    loaded.current = libs.join(" ");
    return s;
  };

  const current = () => session.current;
  const currentWith = (libs: string[]) => (loaded.current === libs.join(" ") ? session.current : null);

  const interrupt = () => {
    const s = session.current;
    if (!s) return;
    s.interrupt();
    setTimeout(() => {
      if (!s.running || session.current !== s) return;
      s.kill();
      transcript.info("The session did not stop and was ended").end("error");
    }, STOP_MS);
  };

  return { start, kill, current, currentWith, interrupt };
}
