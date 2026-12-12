import { useSyncExternalStore } from "react";
import { THEME_EVENT, currentTheme } from "./theme";

const subscribe = (cb) => {
  window.addEventListener(THEME_EVENT, cb);
  const mq = window.matchMedia?.("(prefers-color-scheme: light)");
  mq?.addEventListener?.("change", cb);
  return () => { window.removeEventListener(THEME_EVENT, cb); mq?.removeEventListener?.("change", cb); };
};

/** Current theme, "light" | "dark". Re-renders when the toggle or the OS preference changes. */
export function useTheme() {
  return useSyncExternalStore(subscribe, () => currentTheme(), () => "dark");
}
