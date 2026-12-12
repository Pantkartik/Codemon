// Theme preference: "system" (default), "light" or "dark". Stored locally, applied as <html data-theme>.
export const THEME_KEY = "codemon-theme";
export const THEME_EVENT = "codemon-theme-change";
const VALID = new Set(["light", "dark"]);

/** Pure: what to paint, given a stored value and whether the OS prefers light. */
export function resolveTheme(stored, systemPrefersLight) {
  if (VALID.has(stored)) return stored;
  return systemPrefersLight ? "light" : "dark";
}

export function readStoredTheme(storage = globalThis.localStorage) {
  try {
    const value = storage?.getItem(THEME_KEY);
    return VALID.has(value) ? value : null;
  } catch {
    return null;
  }
}

export function currentTheme(doc = globalThis.document, matchMedia = globalThis.matchMedia) {
  const explicit = doc?.documentElement?.dataset?.theme;
  if (VALID.has(explicit)) return explicit;
  return resolveTheme(null, Boolean(matchMedia?.("(prefers-color-scheme: light)")?.matches));
}

export function applyTheme(theme, { doc = globalThis.document, storage = globalThis.localStorage } = {}) {
  if (!VALID.has(theme)) return;
  doc.documentElement.dataset.theme = theme;
  try { storage?.setItem(THEME_KEY, theme); } catch { /* private mode: the choice just will not persist */ }
  doc.defaultView?.dispatchEvent?.(new Event(THEME_EVENT));
}

/** Call once before first render so there is no flash of the wrong theme. */
export function initTheme() {
  const stored = readStoredTheme();
  if (stored) document.documentElement.dataset.theme = stored;
}
