import { useEffect, useState } from "react";

const phone = "(max-width: 760px), (pointer: coarse) and (max-height: 500px)";

export function useMobile() {
  const [mobile, setMobile] = useState(() => matchMedia(phone).matches);
  useEffect(() => {
    const m = matchMedia(phone);
    const change = () => setMobile(m.matches);
    m.addEventListener("change", change);
    return () => m.removeEventListener("change", change);
  }, []);
  return mobile;
}

export type Typing = "editor" | "other";

const typingIn = (el: Element | null): Typing => (el?.closest(".cm-content") ? "editor" : "other");

// iOS Safari scrolls the page under its keyboard instead of resizing it, so the app follows the visual viewport
export function useKeyboard(on: boolean) {
  const [typing, setTyping] = useState<Typing | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement.style;
    if (!on || !vv) return;
    let width = 0;
    let tallest = 0;
    const update = () => {
      if (vv.width !== width) [width, tallest] = [vv.width, 0];
      tallest = Math.max(tallest, vv.height);
      root.setProperty("--vvh", `${vv.height}px`);
      root.setProperty("--vvtop", `${vv.offsetTop}px`);
      setTyping(vv.height < tallest * 0.8 ? typingIn(document.activeElement) : null);
    };
    const later = () => setTimeout(update);
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    document.addEventListener("focusin", later);
    document.addEventListener("focusout", later);
    return () => {
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      document.removeEventListener("focusin", later);
      document.removeEventListener("focusout", later);
      root.removeProperty("--vvh");
      root.removeProperty("--vvtop");
      setTyping(null);
    };
  }, [on]);
  return typing;
}
