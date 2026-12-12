import { IDLE_MS, TYPING_MS } from "./cursorCss.js";

/**
 * Publishes this client's activity ("typing" | "moving" | "idle") through awareness
 * so peers can show a label only while someone is active. `publish` writes the
 * value; timers are injectable for tests.
 */
export function createActivityTracker(publish, { setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let current = null;
  let idleTimer = null;
  let typingTimer = null;

  const set = (value) => {
    if (value === current) return;
    current = value;
    publish(value);
  };
  const armIdle = () => {
    clearTimer(idleTimer);
    idleTimer = setTimer(() => { clearTimer(typingTimer); set("idle"); }, IDLE_MS);
  };

  return {
    typing() {
      set("typing");
      clearTimer(typingTimer);
      typingTimer = setTimer(() => set("moving"), TYPING_MS);
      armIdle();
    },
    moved() {
      if (current !== "typing") set("moving");
      armIdle();
    },
    dispose() {
      clearTimer(idleTimer);
      clearTimer(typingTimer);
    },
  };
}
