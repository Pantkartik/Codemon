import test from "node:test";
import assert from "node:assert/strict";
import { colorFor, PRESENCE_PALETTE } from "./colors.js";

test("colour is stable per name and always from the palette", () => {
  assert.equal(colorFor("kartik"), colorFor("kartik"));
  for (const n of ["a", "bob", "carol-99", ""]) assert.ok(PRESENCE_PALETTE.includes(colorFor(n)));
});

import { remoteCursorCss, labelPlacement, cssString } from "./cursorCss.js";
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
