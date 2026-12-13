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
 * Writes a number into a CSS variable on the element as the page scrolls. `measure(rect, viewport)` returns the target.
 * The written value chases the target with exponential easing, so scroll-linked motion glides instead of stepping with
 * every wheel notch. Scroll and resize only measure; one rAF loop runs while the value is still settling, then stops.
 * Under reduced motion the variable is pinned to `rest` and nothing is listened to. `onValue` receives the eased value.
 */
export function useScrollVar(measure, { name = "--p", rest = 1, onValue, ease = 0.12 } = {}) {
  const ref = useRef(null);
  const measureRef = useRef(measure);
  const onValueRef = useRef(onValue);
  useEffect(() => { measureRef.current = measure; onValueRef.current = onValue; });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (globalThis.matchMedia?.(reducedMotionQuery).matches) { el.style.setProperty(name, String(rest)); return undefined; }
    let raf = 0;
    let target = 0;
    let value = null;
    const write = () => { el.style.setProperty(name, value.toFixed(4)); onValueRef.current?.(value); };
    const tick = () => {
      raf = 0;
      value += (target - value) * ease;
      if (Math.abs(target - value) < 0.0006) value = target; else raf = requestAnimationFrame(tick);
      write();
    };
    const measureNow = () => { target = measureRef.current(el.getBoundingClientRect(), window.innerHeight); };
    const onScroll = () => { measureNow(); if (!raf) raf = requestAnimationFrame(tick); };
    measureNow(); value = target; write(); // first paint is exact, only later movement is eased
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => { window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll); if (raf) cancelAnimationFrame(raf); };
  }, [name, rest, ease]);
  return ref;
}

const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/**
 * Eased scroll to an element id (nav links). Duration scales with distance, any wheel, touch or key press hands control
 * back immediately, and under reduced motion it jumps. Returns false when the target does not exist so the browser can handle it.
 */
export function smoothScrollTo(id, { offset = 72 } = {}) {
  const el = id === "top" ? document.documentElement : document.getElementById(id);
  if (!el) return false;
  const from = window.scrollY;
  const to = id === "top" ? 0 : Math.max(0, el.getBoundingClientRect().top + from - offset);
  if (globalThis.matchMedia?.(reducedMotionQuery).matches || Math.abs(to - from) < 4) { window.scrollTo(0, to); return true; }
  const duration = Math.min(1400, 450 + Math.abs(to - from) * 0.35);
  const start = performance.now();
  let raf = 0;
  const stop = () => { cancelAnimationFrame(raf); ["wheel", "touchstart", "keydown", "mousedown"].forEach((e) => window.removeEventListener(e, stop)); };
  const step = (now) => {
    const t = Math.min(1, (now - start) / duration);
    window.scrollTo(0, from + (to - from) * easeInOutCubic(t));
    if (t < 1) raf = requestAnimationFrame(step); else stop();
  };
  ["wheel", "touchstart", "keydown", "mousedown"].forEach((e) => window.addEventListener(e, stop, { passive: true }));
  raf = requestAnimationFrame(step);
  return true;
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
