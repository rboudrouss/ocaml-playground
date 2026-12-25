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
