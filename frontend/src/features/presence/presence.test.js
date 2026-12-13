import test from "node:test";
import assert from "node:assert/strict";
import { colorFor, PRESENCE_PALETTE } from "./colors.js";

test("colour is stable per name and always from the palette", () => {
  assert.equal(colorFor("kartik"), colorFor("kartik"));
  for (const n of ["a", "bob", "carol-99", ""]) assert.ok(PRESENCE_PALETTE.includes(colorFor(n)));
});

import { remoteCursorCss, labelPlacement, cssString, isSelf } from "./cursorCss.js";
import { createActivityTracker } from "./activity.js";

const peers = (...entries) => new Map(entries);

test("remote cursor css skips self, derives colour locally and ignores wire colour", () => {
  const css = remoteCursorCss(peers(
    [1, { user: { name: "me" } }],
    [2, { user: { name: "ana", color: "red;}body{display:none" }, activity: "typing" }],
  ), 1);
  assert.ok(!css.includes("yRemoteSelectionHead-1"));
  assert.ok(css.includes(`content:"ana \u00b7 typing"`));
  assert.ok(css.includes(colorFor("ana")));
  assert.ok(!css.includes("display:none"));
});

test("names cannot break out of the css string", () => {
  assert.equal(cssString('a"}body{x:"\\\n'), 'a\\"}body{x:\\"\\\\');
  const css = remoteCursorCss(peers([2, { user: { name: 'x";}*{display:none;/*' } }]), 1);
  assert.ok(css.includes('content:"x\\";}*{display:none;/*"'));
});

test("idle peers hide the label, active peers show it", () => {
  const opacity = (activity) => /::after\{[^}]*opacity:([\d.]+)/.exec(remoteCursorCss(peers([2, { user: { name: "b" }, activity }]), 1))[1];
  assert.equal(opacity("idle"), "0");
  assert.equal(opacity("moving"), "0.92");
  assert.equal(opacity("typing"), "1");
  assert.equal(opacity("bogus"), "0");
});

test("label flips near the top and aligns to the end near the right edge", () => {
  const editorRect = { top: 100, right: 800 };
  const base = { headTop: 300, headLeft: 200, editorRect, nameLength: 8 };
  assert.deepEqual(labelPlacement(base), { flip: false, alignEnd: false });
  assert.equal(labelPlacement({ ...base, headTop: 105 }).flip, true);
  assert.equal(labelPlacement({ ...base, headLeft: 780 }).alignEnd, true);
});

test("activity tracker moves typing -> moving -> idle and dedupes", () => {
  const timers = [];
  const published = [];
  const t = createActivityTracker((v) => published.push(v), {
    setTimer: (fn, ms) => { timers.push({ fn, ms, live: true }); return timers.length - 1; },
    clearTimer: (i) => { if (timers[i]) timers[i].live = false; },
  });
  t.typing(); t.typing(); t.moved();
  assert.deepEqual(published, ["typing"]);
  const fire = (ms) => timers.filter((x) => x.live && x.ms === ms).forEach((x) => { x.live = false; x.fn(); });
  fire(1200);
  assert.deepEqual(published, ["typing", "moving"]);
  fire(3000);
  assert.deepEqual(published, ["typing", "moving", "idle"]);
});

test("a caret is never labelled with the viewer's own name, even from another clientID", () => {
  const css = remoteCursorCss(peers(
    [1, { user: { name: "test90" } }], // this client
    [7, { user: { name: "test90" }, activity: "typing" }], // same account, other tab or stale state
    [9, { user: { name: "test1234" }, activity: "moving" }],
  ), 1, "test90");
  assert.ok(!/content:"test90/.test(css));
  assert.ok(css.includes(".yRemoteSelectionHead-7::after{content:none}"));
  assert.ok(css.includes(`content:"test1234"`));
  assert.ok(isSelf("test90", "test90") && !isSelf("Bob", "bob") && !isSelf("TEST90", "test90") && !isSelf("a", "") && !isSelf("a", "b"));
});

test("two users each see only the other's name", () => {
  const states = peers([1, { user: { name: "test90" }, activity: "moving" }], [2, { user: { name: "test1234" }, activity: "moving" }]);
  assert.ok(remoteCursorCss(states, 1, "test90").includes(`"test1234"`));
  assert.ok(!remoteCursorCss(states, 1, "test90").includes(`"test90"`));
  assert.ok(remoteCursorCss(states, 2, "test1234").includes(`"test90"`));
  assert.ok(!remoteCursorCss(states, 2, "test1234").includes(`"test1234"`));
});

test("accounts differing only by case are different people", () => {
  const css = remoteCursorCss(peers([2, { user: { name: "Bob" }, activity: "moving" }]), 1, "bob");
  assert.ok(css.includes('content:"Bob"'));
});

import { blameFlagText } from "./blameFlag.js";

test("the inline blame note never names the viewer, only other people", () => {
  const mine = { author: "kartik", timestamp: Date.now() };
  const theirs = { author: "ana", timestamp: Date.now() };
  assert.equal(blameFlagText(mine, "kartik"), null);
  assert.ok(blameFlagText(theirs, "kartik").includes("ana"));
  assert.equal(blameFlagText(null, "kartik"), null);
  // Names are case-sensitive accounts: "Kartik" is somebody else.
  assert.ok(blameFlagText({ author: "Kartik", timestamp: 0 }, "kartik").includes("Kartik"));
});

import * as Y from "yjs";
import { Awareness, encodeAwarenessUpdate, applyAwarenessUpdate } from "y-protocols/awareness";
import { SocketIOProvider } from "y-socket.io";
import { guardAwarenessRelay } from "./relayGuard.js";

test("provider forwards only this client's own awareness, never what it heard from others", () => {
  const doc = new Y.Doc();
  const provider = new SocketIOProvider("http://localhost:1", "y-test", doc, { autoConnect: false, disableBc: true });
  const sent = [];
  provider.socket.emit = (event, payload) => { sent.push([event, payload]); return provider.socket; };
  provider.socket.close?.();

  // Control: without the guard the provider echoes a peer's state back out.
  const peer = new Awareness(new Y.Doc());
  peer.setLocalState({ user: { name: "bob" } });
  const heard = encodeAwarenessUpdate(peer, [peer.clientID]);
  applyAwarenessUpdate(provider.awareness, heard, provider);
  assert.equal(sent.filter(([e]) => e === "awareness-update").length, 1, "stock provider relays remote awareness");

  sent.length = 0;
  guardAwarenessRelay(provider);
  peer.setLocalStateField("activity", "typing");
  applyAwarenessUpdate(provider.awareness, encodeAwarenessUpdate(peer, [peer.clientID]), provider);
  assert.equal(sent.length, 0, "remote awareness is not echoed");

  provider.awareness.setLocalStateField("user", { name: "me" });
  assert.equal(sent.filter(([e]) => e === "awareness-update").length, 1, "own changes still go out");
  provider.destroy(); peer.destroy();
});

import { createRemoteEditGate } from "./remoteEditGate.js";

test("edit gate: a peer's change is remote while observers run, the local binding's is not", () => {
  const a = new Y.Doc(); const b = new Y.Doc();
  const binding = {};
  const gate = createRemoteEditGate(b, () => binding);
  const seen = [];
  b.getText("t").observe(() => seen.push(gate.isRemote()));
  a.getText("t").insert(0, "hi");
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a)); // network update: origin is not the binding
  b.transact(() => b.getText("t").insert(2, "!"), binding); // what y-monaco does for local typing
  assert.deepEqual(seen, [true, false]);
  assert.equal(gate.isRemote(), false, "gate resets after the transaction");
  gate.dispose();
});
