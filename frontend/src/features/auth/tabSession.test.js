import test from "node:test";
import assert from "node:assert/strict";
import { getTabId, claimTabId, resetTabIdForTests } from "./tabSession.js";

const memoryStorage = (initial = {}) => {
  const data = new Map(Object.entries(initial));
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) };
};

// Minimal BroadcastChannel: every instance on the same bus hears every other instance.
const makeBus = () => {
  const members = new Set();
  return class FakeChannel {
    constructor() { members.add(this); }
    postMessage(data) { for (const m of members) if (m !== this) queueMicrotask(() => m.onmessage?.({ data })); }
  };
};

test("a tab id is generated once, url-safe, and stable across calls (a reload keeps it)", () => {
  resetTabIdForTests();
  const storage = memoryStorage();
  const id = getTabId(storage);
  assert.match(id, /^[A-Za-z0-9_-]{16,64}$/, "must satisfy the server's cookie-name check");
  assert.equal(getTabId(storage), id);
  resetTabIdForTests(); // simulate a reload: module state gone, sessionStorage kept
  assert.equal(getTabId(storage), id);
});

test("two tabs get different ids", () => {
  resetTabIdForTests();
  const a = getTabId(memoryStorage());
  resetTabIdForTests();
  assert.notEqual(getTabId(memoryStorage()), a);
});

test("a duplicated tab (copied sessionStorage) is given a fresh id when the original is alive", async () => {
  const Channel = makeBus();
  resetTabIdForTests();
  const original = memoryStorage();
  const originalId = getTabId(original);
  await claimTabId({ storage: original, Channel, wait: 10 }); // original tab is listening

  // The copy has the same sessionStorage contents. Module state is shared in this test process,
  // so reset it to act as the new tab's fresh JS context.
  resetTabIdForTests();
  const copy = memoryStorage({ "codemon.tabId": originalId });
  const answer = await claimTabId({ storage: copy, Channel, wait: 50 });
  assert.notEqual(answer, originalId);
  assert.equal(copy.getItem("codemon.tabId"), answer);
});

test("a lone tab keeps its id", async () => {
  resetTabIdForTests();
  const storage = memoryStorage();
  const id = getTabId(storage);
  assert.equal(await claimTabId({ storage, Channel: makeBus(), wait: 10 }), id);
});
