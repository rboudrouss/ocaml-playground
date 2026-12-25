import { useCallback, useEffect, useRef, useState } from "react";
import { kernel } from "../kernel/kernel";
import { useLatest } from "../ui/useLatest";
import { SCRATCH_FILE, ensureScratch, writeLibs } from "./scratch";

const SAVE_DELAY = 400;

export type Scratch = ReturnType<typeof useScratch>;

type Options = {
  visible: boolean;
  onLoaded: (text: string) => void;
  onError: (e: unknown) => void;
  onEdited: () => void;
};

export function useScratch(options: Options) {
  const { visible } = options;
  const [text, setText] = useState<string | null>(null);
  const [libs, setLibs] = useState<string[]>([]);
  const textRef = useRef("");
  const savedRef = useRef("");
  const libsRef = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useLatest(options);

  const dirty = () => textRef.current !== savedRef.current;
  const show = (saved: string) => {
    textRef.current = savedRef.current = saved;
    setText(saved);
  };
  const showLibs = (next: string[]) => {
    libsRef.current = next;
    setLibs(next);
  };

  useEffect(() => {
    ensureScratch().then((scratch) => {
      showLibs(scratch.libs);
      show(scratch.text);
      latest.current.onLoaded(scratch.text);
    }, (e) => latest.current.onError(e));
  }, []);

  useEffect(() => {
    if (!visible || text === null || dirty()) return;
    ensureScratch().then((scratch) => {
      if (scratch.libs.join(" ") !== libsRef.current.join(" ")) showLibs(scratch.libs);
      if (scratch.text !== textRef.current && !dirty()) show(scratch.text);
    }, () => {});
  }, [visible]);

  const save = useCallback(async () => {
    clearTimeout(timer.current);
    if (!dirty()) return;
    const saving = textRef.current;
    await kernel.write(SCRATCH_FILE, saving);
    savedRef.current = saving;
    latest.current.onEdited();
  }, [latest]);

  const edit = (next: string) => {
    textRef.current = next;
    setText(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(save, SAVE_DELAY);
  };

  const changeLibs = async (next: string[]) => {
    showLibs(next);
    await writeLibs(next);
    latest.current.onEdited();
  };

  return { text, libs, textRef, libsRef, dirty, edit, save, changeLibs };
}
