import { useEffect, useRef, useState } from "react";

export const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(() => globalThis.matchMedia?.(reducedMotionQuery).matches ?? false);
  useEffect(() => {
    const mq = globalThis.matchMedia?.(reducedMotionQuery);
    if (!mq) return undefined;
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** Sets data-in="true" on the element the first time it scrolls into view. No React state, so no re-render. */
export function useInView({ margin = "0px 0px -12% 0px" } = {}) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (typeof IntersectionObserver === "undefined") { el.dataset.in = "true"; return undefined; }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { el.dataset.in = "true"; io.disconnect(); }
    }, { rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [margin]);
  return ref;
}

/**
 * Writes a 0..1 value into a CSS variable on the element as the page scrolls. `measure(rect, viewport)` returns the value.
 * One passive listener and one rAF per frame; nothing re-renders. Under reduced motion the variable is pinned to `rest`.
 * `onValue` is optional and gets the same number (used to switch tabs).
 */
export function useScrollVar(measure, { name = "--p", rest = 1, onValue } = {}) {
  const ref = useRef(null);
  const measureRef = useRef(measure);
  const onValueRef = useRef(onValue);
  useEffect(() => { measureRef.current = measure; onValueRef.current = onValue; });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (globalThis.matchMedia?.(reducedMotionQuery).matches) { el.style.setProperty(name, String(rest)); return undefined; }
    let raf = 0;
    const update = () => {
      raf = 0;
      const r = el.getBoundingClientRect();
      const v = measureRef.current(r, window.innerHeight);
      el.style.setProperty(name, v.toFixed(4));
      onValueRef.current?.(v);
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => { window.removeEventListener("scroll", schedule); window.removeEventListener("resize", schedule); if (raf) cancelAnimationFrame(raf); };
  }, [name, rest]);
  return ref;
}

/** True once the page has scrolled past `px`. Drives the floating nav pill. */
export function useScrolled(px = 24) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > px);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, [px]);
  return scrolled;
}
