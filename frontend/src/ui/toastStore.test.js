import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { toast, getToasts, subscribe, resetToasts, MAX_VISIBLE } from "./toastStore.js";

beforeEach(() => resetToasts());

test("pushes, notifies subscribers and dismisses", () => {
  let calls = 0;
  const off = subscribe(() => { calls += 1; });
  const id = toast.success("Saved", { duration: 0 });
  assert.equal(getToasts().length, 1);
  assert.equal(getToasts()[0].tone, "success");
  toast.dismiss(id);
  assert.equal(getToasts().length, 0);
  assert.equal(calls, 2);
  off();
});
test("ignores empty messages", () => {
  assert.equal(toast.error("   "), null);
  assert.equal(getToasts().length, 0);
});
test("collapses an immediate duplicate", () => {
  const a = toast.error("Network down", { duration: 0 });
  const b = toast.error("Network down", { duration: 0 });
  assert.equal(a, b);
  assert.equal(getToasts().length, 1);
});
test("keeps only the newest few", () => {
  for (let i = 0; i < MAX_VISIBLE + 3; i += 1) toast.info(`m${i}`, { duration: 0 });
  const list = getToasts();
  assert.equal(list.length, MAX_VISIBLE);
  assert.equal(list.at(-1).message, `m${MAX_VISIBLE + 2}`);
});
