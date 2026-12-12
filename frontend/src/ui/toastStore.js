// Tiny framework-free toast store so any module can call toast.error("...") without a provider.
const DEFAULT_MS = { info: 4000, success: 3500, error: 7000 };
export const MAX_VISIBLE = 4;

let toasts = [];
let nextId = 1;
const listeners = new Set();
const timers = new Map();

const emit = () => listeners.forEach((l) => l());

export const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
export const getToasts = () => toasts;

export function dismiss(id) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  if (!toasts.some((t) => t.id === id)) return;
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export function push(tone, message, { duration } = {}) {
  const text = String(message ?? "").trim();
  if (!text) return null;
  // The same message twice in a row is one toast, not a stack of them.
  const dupe = toasts.find((t) => t.tone === tone && t.message === text);
  if (dupe) { clearTimeout(timers.get(dupe.id)); timers.set(dupe.id, setTimeout(() => dismiss(dupe.id), duration ?? DEFAULT_MS[tone])); return dupe.id; }
  const id = nextId++;
  toasts = [...toasts, { id, tone, message: text }].slice(-MAX_VISIBLE);
  const ms = duration ?? DEFAULT_MS[tone] ?? DEFAULT_MS.info;
  if (ms > 0) timers.set(id, setTimeout(() => dismiss(id), ms));
  emit();
  return id;
}

export const toast = {
  info: (m, o) => push("info", m, o),
  success: (m, o) => push("success", m, o),
  error: (m, o) => push("error", m, o),
  dismiss,
};

export function resetToasts() {
  timers.forEach((t) => clearTimeout(t));
  timers.clear();
  toasts = [];
  emit();
}
