// Deterministic landscape geometry for the SVG scenes. Everything here is pure so it can be tested and
// computed once at module load: same seed, same silhouette, in every theme and on every render.

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 1-D value noise with smoothstep interpolation, built from a seeded lattice. Returns f(x) in [0, 1]. */
export function valueNoise(seed, cell) {
  const rand = rng(seed);
  const lattice = Array.from({ length: 512 }, () => rand());
  const at = (i) => lattice[((i % 512) + 512) % 512];
  return (x) => {
    const g = x / cell;
    const i = Math.floor(g);
    const f = g - i;
    const s = f * f * (3 - 2 * f);
    return at(i) * (1 - s) + at(i + 1) * s;
  };
}

/** Fractal noise: `octaves` layers of valueNoise, each half the size and `gain` the weight. Result in [0, 1]. */
export function fractal(seed, cell, octaves = 4, gain = 0.5) {
  const layers = Array.from({ length: octaves }, (_, o) => valueNoise(seed + o * 101, cell / 2 ** o));
  const total = layers.reduce((s, _, o) => s + gain ** o, 0);
  return (x) => layers.reduce((s, f, o) => s + f(x) * gain ** o, 0) / total;
}

/**
 * A ridgeline as sampled points. `ridged` folds the noise so peaks are sharp (mountains); otherwise it is rounded (hills).
 * y = base - amp * shape, so larger values are higher on screen.
 */
export function ridgePoints({ seed, base, amp, cell, octaves = 4, gain = 0.5, ridged = false, width = 1600, step = 8, tilt = 0 }) {
  const f = fractal(seed, cell, octaves, gain);
  const pts = [];
  for (let x = -step * 2; x <= width + step * 2; x += step) {
    const n = f(x);
    const shape = ridged ? 1 - Math.abs(n * 2 - 1) : n;
    pts.push([x, base - amp * shape + tilt * (x / width - 0.5)]);
  }
  return pts;
}

const r1 = (n) => Math.round(n * 10) / 10;

/** Smooth closed fill path (quadratic through midpoints) from points down to `bottom`. */
export function fillPath(points, bottom = 900) {
  const [x0, y0] = points[0];
  let d = `M${r1(x0)} ${r1(y0)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += `Q${r1(x)} ${r1(y)} ${r1((x + nx) / 2)} ${r1((y + ny) / 2)}`;
  }
  const [lx, ly] = points[points.length - 1];
  return `${d}L${r1(lx)} ${r1(ly)}L${r1(lx)} ${bottom}L${r1(x0)} ${bottom}Z`;
}

/** The same ridgeline as an open stroke, for the lit crest edge. */
export function crestPath(points) {
  const [x0, y0] = points[0];
  let d = `M${r1(x0)} ${r1(y0)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [x, y] = points[i];
    const [nx, ny] = points[i + 1];
    d += `Q${r1(x)} ${r1(y)} ${r1((x + nx) / 2)} ${r1((y + ny) / 2)}`;
  }
  return d;
}

/** y of the ridgeline at x by linear interpolation of the samples. */
export function yAt(points, x) {
  const step = points[1][0] - points[0][0];
  const i = Math.max(0, Math.min(points.length - 2, Math.floor((x - points[0][0]) / step)));
  const [xa, ya] = points[i];
  const [xb, yb] = points[i + 1];
  return ya + ((yb - ya) * (x - xa)) / (xb - xa);
}

/** A three-tier conifer silhouette centred on x with its foot at y. Returns a path fragment. */
export function conifer(x, y, h, w) {
  const t = (k) => r1(k);
  const tiers = [[0.0, 1.0], [0.28, 0.78], [0.52, 0.56]];
  let d = `M${t(x - w * 0.06)} ${t(y)}L${t(x - w * 0.06)} ${t(y - h * 0.12)}`;
  const left = [];
  const right = [];
  for (const [at, wide] of tiers) {
    const yy = y - h * (0.12 + at * 0.88 * 0.7);
    left.push(`L${t(x - (w / 2) * wide)} ${t(yy)}`);
    right.unshift(`L${t(x + (w / 2) * wide)} ${t(yy)}`);
  }
  d += left.join("") + `L${t(x)} ${t(y - h)}` + right.join("") + `L${t(x + w * 0.06)} ${t(y - h * 0.12)}L${t(x + w * 0.06)} ${t(y)}Z`;
  return d;
}

/** Trees scattered along a ridgeline, denser in clusters. Returns a single merged path string. */
export function treeLine({ points, seed, count, minH, maxH, from = 0, to = 1600, sink = 2 }) {
  const rand = rng(seed);
  const cluster = fractal(seed + 7, 160, 3);
  let d = "";
  let placed = 0;
  let guard = 0;
  while (placed < count && guard < count * 12) {
    guard += 1;
    const x = from + rand() * (to - from);
    if (cluster(x) < 0.5 + (rand() - 0.5) * 0.25) continue;
    const h = minH + rand() * (maxH - minH);
    d += conifer(x, yAt(points, x) + sink, h, h * (0.36 + rand() * 0.1));
    placed += 1;
  }
  return d;
}

/** Stars for the dark sky: [x, y, r, delay]. */
export function stars(seed, count, width = 1600, height = 420) {
  const rand = rng(seed);
  return Array.from({ length: count }, () => [r1(rand() * width), r1(rand() * height), r1(0.5 + rand() * 0.8), r1(rand() * 6)]);
}

/** A cumulus-style cloud as overlapping soft ellipses with a flat-ish base: [cx, cy, rx, ry, opacity]. */
export function cloud(seed, cx, cy, width) {
  const rand = rng(seed);
  const puffs = [];
  const n = 6 + Math.floor(rand() * 3);
  for (let i = 0; i < n; i += 1) {
    const t = i / (n - 1);
    const hump = Math.sin(t * Math.PI); // taller in the middle
    const rx = width * (0.16 + rand() * 0.1) * (0.6 + 0.5 * hump);
    const ry = rx * (0.42 + rand() * 0.16);
    puffs.push([r1(cx - width / 2 + t * width), r1(cy - hump * width * 0.07 - rand() * 6), r1(rx), r1(ry), r1(0.55 + rand() * 0.4)]);
  }
  return puffs;
}

/** Light shafts fanning from (sx, sy) towards the bottom: each is a thin quad [x1, y1, x2, y2, x3, y3, x4, y4]. */
export function shafts(sx, sy, count, spread, reach = 1100, lean = 0) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const a = lean - spread / 2 + (spread * i) / (count - 1);
    const w = 0.035 + ((i * 37) % 5) * 0.012;
    const ang = (deg) => [Math.sin((deg * Math.PI) / 180), Math.cos((deg * Math.PI) / 180)];
    const [ax, ay] = ang(a - w * 57);
    const [bx, by] = ang(a + w * 57);
    out.push([r1(sx), r1(sy), r1(sx + ax * reach), r1(sy + ay * reach), r1(sx + bx * reach), r1(sy + by * reach), r1(sx), r1(sy)]);
  }
  return out;
}

/** Seeded motes (fireflies by night, pollen by day): [left %, top %, size px, duration s, delay s, drift px]. */
export function motes(seed, count) {
  const rand = rng(seed);
  return Array.from({ length: count }, () => [r1(rand() * 100), r1(45 + rand() * 50), r1(1.5 + rand() * 2.5), r1(9 + rand() * 9), r1(rand() * -14), r1(14 + rand() * 30)]);
}
