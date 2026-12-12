import test from "node:test";
import assert from "node:assert/strict";
import { resolveTheme, readStoredTheme, applyTheme, THEME_KEY } from "./theme.js";

test("stored choice wins over the OS preference", () => {
  assert.equal(resolveTheme("dark", true), "dark");
  assert.equal(resolveTheme("light", false), "light");
});
test("falls back to the OS preference, then to dark", () => {
  assert.equal(resolveTheme(null, true), "light");
  assert.equal(resolveTheme("bogus", false), "dark");
});
test("storage errors never throw", () => {
  const broken = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
  assert.equal(readStoredTheme(broken), null);
  const doc = { documentElement: { dataset: {} } };
  applyTheme("light", { doc, storage: broken });
  assert.equal(doc.documentElement.dataset.theme, "light");
});
test("applyTheme persists a valid theme and ignores an invalid one", () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const doc = { documentElement: { dataset: {} } };
  applyTheme("nope", { doc, storage });
  assert.equal(doc.documentElement.dataset.theme, undefined);
  applyTheme("dark", { doc, storage });
  assert.equal(store.get(THEME_KEY), "dark");
});
