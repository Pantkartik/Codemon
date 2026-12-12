import { useCallback, useRef } from "react";

/** const { ref, shake } = useShake(); call shake() when a submit fails. Restarts cleanly if triggered twice. */
export function useShake() {
  const ref = useRef(null);
  const shake = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.classList.remove("ui-shake");
    void el.offsetWidth; // restart the animation
    el.classList.add("ui-shake");
  }, []);
  return { ref, shake };
}
