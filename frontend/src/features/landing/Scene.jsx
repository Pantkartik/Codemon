import { useId } from "react";
import { crestPath, fillPath, ridgePoints, stars, treeLine } from "./geometry";
import { useScrollVar } from "./hooks";

/**
 * Original vector landscape. Four ridgelines are generated from seeded fractal noise (so mountains are craggy and hills are
 * soft, never repeating shapes), each with a vertical colour gradient, an atmospheric haze band, a lit crest edge, and conifers
 * on the near layers. Everything is SVG so it stays crisp at any pixel density; colour comes from --lp-* variables so the same
 * geometry reads as dusk with a moon in dark and a bright valley in light. Layers drift at different rates (--s) for depth.
 */
const SCENES = {
  hero: {
    layers: [
      { key: "r1", ridge: { seed: 11, base: 560, amp: 190, cell: 230, octaves: 6, gain: 0.55, ridged: true }, k: 110 },
      { key: "r2", ridge: { seed: 23, base: 620, amp: 95, cell: 300, octaves: 5, gain: 0.5 }, k: 70, mist: true },
      { key: "r3", ridge: { seed: 37, base: 700, amp: 80, cell: 280, octaves: 5, gain: 0.5 }, k: 38, trees: { seed: 5, count: 70, minH: 22, maxH: 46 }, mist: true },
      { key: "r4", ridge: { seed: 51, base: 800, amp: 70, cell: 320, octaves: 4, gain: 0.5 }, k: 0, trees: { seed: 9, count: 34, minH: 48, maxH: 96 } },
    ],
  },
  lake: {
    layers: [
      { key: "r1", ridge: { seed: 61, base: 475, amp: 200, cell: 240, octaves: 6, gain: 0.55, ridged: true }, k: 90 },
      { key: "r2", ridge: { seed: 73, base: 560, amp: 110, cell: 300, octaves: 5, gain: 0.5, ridged: true }, k: 55, mist: true },
      { key: "r3", ridge: { seed: 87, base: 650, amp: 60, cell: 260, octaves: 5, gain: 0.5 }, k: 28, trees: { seed: 3, count: 60, minH: 20, maxH: 40 }, mist: true },
      { key: "water", water: true, k: 0 },
    ],
  },
};

const GEOM = Object.fromEntries(Object.entries(SCENES).map(([name, def]) => [name, def.layers.map((l) => {
  if (l.water) return l;
  const pts = ridgePoints(l.ridge);
  return { ...l, fill: fillPath(pts), crest: crestPath(pts), trees: l.trees ? treeLine({ points: pts, ...l.trees }) : null, top: Math.min(...pts.map((p) => p[1])) };
})]));
const STARS = stars(7, 110, 1600, 380);
const BIRDS = [[150, 200, 1.05, 0], [215, 168, 0.8, 0.5], [275, 214, 0.7, 1.1], [1335, 190, 1, 0.3], [1405, 150, 0.75, 0.9], [1470, 205, 0.85, 1.4]];
const GLINTS = Array.from({ length: 16 }, (_, i) => [160 + ((i * 97) % 1280), 735 + ((i * 41) % 110), 30 + ((i * 53) % 70), (i % 5) * 0.7]);

// Parallax value written to --s: hero layers lag as the hero scrolls away (0..1); other scenes centre on the viewport (-1..1).
const measure = (variant) => (variant === "hero"
  ? (r, vh) => Math.min(1, Math.max(0, -r.top / vh))
  : (r, vh) => Math.min(1, Math.max(-1, (r.top + r.height / 2 - vh / 2) / (vh / 2 + r.height / 2))));

export default function Scene({ variant = "hero", birds = variant === "hero" }) {
  const uid = useId().replace(/:/g, "");
  const ref = useScrollVar(measure(variant), { name: "--s", rest: 0 });
  const geo = GEOM[variant === "hero" ? "hero" : "lake"];
  return (
    <div className="lp-scene" data-variant={variant} ref={ref} aria-hidden="true">
      <div className="lp-sky" />
      <svg className="lp-stars" viewBox="0 0 1600 420" preserveAspectRatio="xMidYMin slice" focusable="false">
        {STARS.map(([x, y, r, d], i) => <circle key={i} cx={x} cy={y} r={r} style={{ "--d": `${d}s` }} />)}
      </svg>
      <div className="lp-sun" />
      <svg className="lp-ridges" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" shapeRendering="geometricPrecision" focusable="false">
        <defs>
          {geo.map((l) => !l.water && (
            <linearGradient key={l.key} id={`${uid}-${l.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: `var(--lp-${l.key}-a)` }} />
              <stop offset="1" style={{ stopColor: `var(--lp-${l.key}-b)` }} />
            </linearGradient>
          ))}
          <linearGradient id={`${uid}-haze`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--lp-haze)" stopOpacity="0" />
            <stop offset="0.55" stopColor="var(--lp-haze)" stopOpacity="0.5" />
            <stop offset="1" stopColor="var(--lp-haze)" stopOpacity="0" />
          </linearGradient>
          <linearGradient id={`${uid}-water`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: "var(--lp-water-a)" }} />
            <stop offset="1" style={{ stopColor: "var(--lp-water-b)" }} />
          </linearGradient>
        </defs>
        {geo.map((l) => (
          <g key={l.key} className="lp-layer" style={{ "--k": `${l.k}px` }}>
            {l.water ? (
              <>
                <rect x="-20" y="715" width="1640" height="260" fill={`url(#${uid}-water)`} />
                <g className="lp-glints">
                  {GLINTS.map(([x, y, w, d], i) => <rect key={i} x={x} y={y} width={w} height="1.6" rx="0.8" style={{ "--d": `${d}s` }} />)}
                </g>
              </>
            ) : (
              <>
                <path d={l.fill} fill={`url(#${uid}-${l.key})`} />
                <path className="lp-crest" d={l.crest} />
                {l.trees && <path className="lp-trees" d={l.trees} style={{ fill: `var(--lp-${l.key}-tree)` }} />}
                {l.mist && <rect x="-20" y={l.top + 20} width="1640" height="260" fill={`url(#${uid}-haze)`} />}
              </>
            )}
          </g>
        ))}
      </svg>
      {birds && (
        <svg className="lp-birds" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMin slice" focusable="false">
          {BIRDS.map(([x, y, s, d], i) => (
            <g key={i} transform={`translate(${x} ${y}) scale(${s})`}>
              <path className="lp-bird" style={{ "--d": `${d}s`, "--n": i }} d="M0 0C5-7 10-7 12-1 14-7 19-7 24 0 19-3 15-2 12 2 9-2 5-3 0 0Z" />
            </g>
          ))}
        </svg>
      )}
      <div className="lp-grain" />
      
    </div>
  );
}
