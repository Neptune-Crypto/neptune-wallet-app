import { useEffect, useState } from "react";

/**
 * Keys and the pointer both carry the Caps Lock state; the window has no
 * other way to read it.
 */
export function useCapsLock() {
  const [capsLock, setCapsLock] = useState(false);
  useEffect(() => {
    const read = (event: KeyboardEvent | MouseEvent) =>
      setCapsLock(event.getModifierState?.("CapsLock") ?? false);
    window.addEventListener("keydown", read);
    window.addEventListener("keyup", read);
    window.addEventListener("mousemove", read);
    return () => {
      window.removeEventListener("keydown", read);
      window.removeEventListener("keyup", read);
      window.removeEventListener("mousemove", read);
    };
  }, []);
  return capsLock;
}
