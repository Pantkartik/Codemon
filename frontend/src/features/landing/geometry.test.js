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
