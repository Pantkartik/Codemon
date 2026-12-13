import test from "node:test";
import assert from "node:assert/strict";
import { rng, valueNoise, fractal, ridgePoints, fillPath, crestPath, yAt, conifer, treeLine, stars } from "./geometry.js";

test("rng is deterministic and in [0, 1)", () => {
  const a = rng(5); const b = rng(5);
  for (let i = 0; i < 20; i += 1) { const v = a(); assert.equal(v, b()); assert.ok(v >= 0 && v < 1); }
});

test("noise stays in [0, 1] and is continuous", () => {
  const f = fractal(3, 200, 4);
  let prev = f(0);
  for (let x = 1; x < 1600; x += 1) {
    const v = f(x);
    assert.ok(v >= 0 && v <= 1);
    assert.ok(Math.abs(v - prev) < 0.05, "no jumps between neighbouring pixels");
    prev = v;
  }
  assert.ok(valueNoise(1, 50)(10) >= 0);
});

test("ridgePoints covers the full width and stays inside the amplitude band", () => {
  const pts = ridgePoints({ seed: 9, base: 500, amp: 80, cell: 300 });
  assert.ok(pts[0][0] < 0 && pts[pts.length - 1][0] > 1600);
  for (const [, y] of pts) assert.ok(y <= 500 && y >= 420);
});

test("ridged mountains are spikier than hills", () => {
  const rough = (pts) => pts.slice(1).reduce((s, p, i) => s + Math.abs(p[1] - pts[i][1]), 0);
  const hills = ridgePoints({ seed: 4, base: 500, amp: 80, cell: 300 });
  const peaks = ridgePoints({ seed: 4, base: 500, amp: 80, cell: 300, ridged: true });
  assert.ok(rough(peaks) > rough(hills));
});

test("paths are closed fills and open crests", () => {
  const pts = ridgePoints({ seed: 2, base: 600, amp: 40, cell: 200 });
  assert.match(fillPath(pts), /^M[\d.-]+ [\d.-]+Q.*Z$/);
  assert.ok(!crestPath(pts).endsWith("Z"));
});

test("yAt interpolates between samples", () => {
  const pts = [[0, 10], [10, 20], [20, 40]];
  assert.equal(yAt(pts, 5), 15);
  assert.equal(yAt(pts, 15), 30);
});

test("conifers and tree lines produce path data", () => {
  assert.match(conifer(100, 200, 40, 16), /^M.*Z$/);
  const pts = ridgePoints({ seed: 2, base: 600, amp: 40, cell: 200 });
  const d = treeLine({ points: pts, seed: 1, count: 20, minH: 20, maxH: 40 });
  assert.ok((d.match(/M/g) || []).length > 5);
});

test("stars are reproducible", () => {
  assert.deepEqual(stars(1, 10), stars(1, 10));
  assert.equal(stars(1, 10).length, 10);
});

import { cloud, shafts, motes } from "./geometry.js";

test("clouds are made of 6-8 puffs inside a sane box", () => {
  const c = cloud(3, 500, 200, 300);
  assert.ok(c.length >= 6 && c.length <= 8);
  for (const [cx, , rx, ry, o] of c) { assert.ok(cx >= 300 && cx <= 700); assert.ok(rx > 0 && ry > 0 && ry < rx); assert.ok(o > 0 && o <= 1); }
});

test("shafts fan out from the light source and start at it", () => {
  const s = shafts(1200, 250, 5, 40);
  assert.equal(s.length, 5);
  for (const q of s) { assert.equal(q[0], 1200); assert.equal(q[1], 250); assert.ok(q[3] > 250); }
  assert.ok(s[0][2] < s[4][2], "left to right");
});

test("motes are reproducible and inside the frame", () => {
  assert.deepEqual(motes(2, 12), motes(2, 12));
  for (const [l, t] of motes(2, 12)) { assert.ok(l >= 0 && l <= 100); assert.ok(t >= 45 && t <= 95); }
});
