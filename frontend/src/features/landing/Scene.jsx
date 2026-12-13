import { useEffect, useId, useState } from "react";
import { colorFor } from "../presence/colors";
import { useNarrow, useScrollVar } from "./hooks";
import { cloud, crestPath, fillPath, motes, ridgePoints, shafts, stars, treeLine, yAt } from "./geometry";

/**
 * Art direction
 *   Idea      A valley at first light where people are building together: small coloured beacons stand on the hills, each with
 *             a name flag, joined by a faint thread of light. They are the product's live carets, placed in the landscape.
 *   Light     One source, upper right. It rim-lights every crest on that side, throws long shafts across the valley and warms
 *             the haze. Dark theme is the blue hour after sunset with a moon and the last warm glow; light theme is morning.
 *   Depth     Five layers, far to near: craggy range, second range, wooded hills (beacons), near hills, framing conifers.
 *             Each is hazier and lighter the further it is, and drifts at its own rate as you scroll (--p), so the page reads
 *             like a camera moving forward through the valley.
 *   Life      Drifting cloud rows, birds crossing, shafts breathing, motes floating, beacons pulsing. All transform/opacity.
 * Everything is vector and generated from seeds, so it is sharp at any pixel density and identical on every render.
 */
const VB = { w: 1600, h: 900 };

const DEFS = {
  hero: {
    orb: [1355, 205],
    layers: [
      { key: "r1", up: 18, ridge: { seed: 11, base: 545, amp: 175, cell: 230, octaves: 6, gain: 0.55, ridged: true } },
      { key: "r2", up: 42, ridge: { seed: 23, base: 620, amp: 110, cell: 250, octaves: 6, gain: 0.52, ridged: true }, mist: true },
      { key: "r3", up: 78, ridge: { seed: 37, base: 700, amp: 70, cell: 260, octaves: 5, gain: 0.5 }, trees: { seed: 5, count: 70, minH: 24, maxH: 52 }, flags: true, mist: true },
      { key: "r4", up: 130, ridge: { seed: 51, base: 790, amp: 55, cell: 300, octaves: 4, gain: 0.5 }, trees: { seed: 9, count: 30, minH: 56, maxH: 110 } },
      { key: "fg", up: 200, ridge: { seed: 77, base: 862, amp: 22, cell: 320, octaves: 3, gain: 0.5 }, frame: true },
    ],
  },
  lake: {
    orb: [1300, 330],
    layers: [
      { key: "r1", up: 14, ridge: { seed: 61, base: 560, amp: 200, cell: 240, octaves: 6, gain: 0.55, ridged: true } },
      { key: "r2", up: 34, ridge: { seed: 73, base: 640, amp: 120, cell: 250, octaves: 6, gain: 0.52, ridged: true }, mist: true },
      { key: "r3", up: 60, ridge: { seed: 87, base: 710, amp: 55, cell: 260, octaves: 5, gain: 0.5 }, trees: { seed: 3, count: 70, minH: 22, maxH: 46 }, mist: true },
      { key: "water", up: 0, water: true },
      { key: "fg", up: 130, ridge: { seed: 91, base: 842, amp: 20, cell: 320, octaves: 3, gain: 0.5 }, frame: true },
    ],
  },
};

const build = (def) => def.layers.map((l) => {
  if (l.water) return l;
  const pts = ridgePoints(l.ridge);
  const out = { ...l, pts, fill: fillPath(pts), crest: crestPath(pts), top: Math.min(...pts.map((p) => p[1])) };
  if (l.trees) out.trees = treeLine({ points: pts, ...l.trees });
  if (l.frame) {
    out.trees = treeLine({ points: pts, seed: 13, count: 9, minH: 230, maxH: 420, from: -30, to: 250, sink: 6 })
      + treeLine({ points: pts, seed: 29, count: 9, minH: 230, maxH: 420, from: 1360, to: 1630, sink: 6 })
      + treeLine({ points: pts, seed: 41, count: 6, minH: 110, maxH: 190, from: 250, to: 520, sink: 4 })
      + treeLine({ points: pts, seed: 43, count: 6, minH: 110, maxH: 190, from: 1100, to: 1360, sink: 4 });
  }
  if (l.flags) {
    out.flags = [[250, "asha"], [1175, "rohan"], [1292, "meera"], [1408, "dev"]].map(([x, who]) => ({ x, y: yAt(pts, x), who, color: colorFor(who), name: who[0].toUpperCase() + who.slice(1) }));
  }
  return out;
});

// Phones crop the scene to its right-hand third, so the moon and beacons are framed there and kept clear of the text.
const NARROW_ORB = { hero: [1500, 235], lake: [1440, 520] };
const GEO = { hero: build(DEFS.hero), lake: build(DEFS.lake) };
const STARS = stars(7, 120, 1600, 360);
const CLOUDS_HIGH = [[3, 260, 170, 300], [8, 760, 120, 240], [12, 1210, 190, 320], [17, 1500, 110, 200]].map(([s, x, y, w]) => cloud(s, x, y, w));
const BIRDS = [[0, 0, 1], [34, 16, 0.82], [-30, 22, 0.78], [66, 34, 0.66], [-62, 40, 0.6]];
const MOTES = motes(5, 28);

// True while the scene is near the viewport; loops are paused otherwise so off-screen scenes cost nothing.
function useLive(ref) {
  const [live, setLive] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return undefined;
    const io = new IntersectionObserver(([e]) => setLive(e.isIntersecting), { rootMargin: "120px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return live;
}

function Cloud({ puffs, gradId, shadeId }) {
  return (
    <g>
      {puffs.map(([cx, cy, rx, ry, o], i) => <ellipse key={`s${i}`} cx={cx} cy={cy + ry * 0.45} rx={rx * 0.95} ry={ry * 0.8} fill={`url(#${shadeId})`} opacity={o * 0.55} />)}
      {puffs.map(([cx, cy, rx, ry, o], i) => <ellipse key={i} cx={cx} cy={cy} rx={rx} ry={ry} fill={`url(#${gradId})`} opacity={o} />)}
    </g>
  );
}

// Non-hero scenes parallax with their own pass through the viewport: 0 as the scene's top enters, 1 as its bottom leaves.
const passProgress = (r, vh) => Math.min(1, Math.max(0, (vh - r.top) / (vh + r.height)));

export default function Scene({ variant = "hero", birds = variant === "hero" }) {
  const narrow = useNarrow();
  const ref = useScrollVar(passProgress, { name: "--p", rest: 0.5, disabled: variant === "hero" });
  const live = useLive(ref);
  const uid = useId().replace(/:/g, "");
  const key = variant === "hero" ? "hero" : "lake";
  const geo = GEO[key];
  const [ox, oy] = narrow ? NARROW_ORB[key] : DEFS[key].orb;
  const rays = shafts(ox, oy, 9, 64, 1200, -16);
  const id = (n) => `${uid}-${n}`;
  const par = narrow ? "xMaxYMax slice" : "xMidYMax slice";
  const art = { viewBox: `0 0 ${VB.w} ${VB.h}`, preserveAspectRatio: par, shapeRendering: "geometricPrecision", focusable: "false" };
  const flagLayer = geo.find((l) => l.flags);
  // Each depth is its own <svg>, so the browser can promote it to a compositor layer and parallax is a texture move, not a repaint.
  return (
    <div className="lp-scene" data-variant={variant} data-live={live || undefined} ref={ref} aria-hidden="true">
      <div className="lp-sky" />
      <svg className="lp-stars" viewBox="0 0 1600 360" preserveAspectRatio={narrow ? "xMaxYMin slice" : "xMidYMin slice"} focusable="false">
        {STARS.map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} />)}
      </svg>

      <svg className="lp-defs" width="0" height="0" focusable="false">
        <defs>
          <radialGradient id={id("glow")}><stop offset="0" style={{ stopColor: "var(--lp-glow-a)" }} /><stop offset="0.35" style={{ stopColor: "var(--lp-glow-b)" }} /><stop offset="1" style={{ stopColor: "var(--lp-glow-b)", stopOpacity: 0 }} /></radialGradient>
          <radialGradient id={id("orb")} cx="0.4" cy="0.38" r="0.7"><stop offset="0" style={{ stopColor: "var(--lp-orb-a)" }} /><stop offset="1" style={{ stopColor: "var(--lp-orb-b)" }} /></radialGradient>
          <linearGradient id={id("ray")} x1="0" y1="0" x2="0" y2="1"><stop offset="0" style={{ stopColor: "var(--lp-ray)", stopOpacity: 0.3 }} /><stop offset="1" style={{ stopColor: "var(--lp-ray)", stopOpacity: 0 }} /></linearGradient>
          <radialGradient id={id("cloud")}><stop offset="0" style={{ stopColor: "var(--lp-cloud)", stopOpacity: 0.95 }} /><stop offset="0.6" style={{ stopColor: "var(--lp-cloud)", stopOpacity: 0.55 }} /><stop offset="1" style={{ stopColor: "var(--lp-cloud)", stopOpacity: 0 }} /></radialGradient>
          <radialGradient id={id("shade")}><stop offset="0" style={{ stopColor: "var(--lp-cloud-shade)", stopOpacity: 0.7 }} /><stop offset="1" style={{ stopColor: "var(--lp-cloud-shade)", stopOpacity: 0 }} /></radialGradient>
          <linearGradient id={id("haze")} x1="0" y1="0" x2="0" y2="1"><stop offset="0" style={{ stopColor: "var(--lp-haze)", stopOpacity: 0 }} /><stop offset="0.5" style={{ stopColor: "var(--lp-haze)", stopOpacity: 0.62 }} /><stop offset="1" style={{ stopColor: "var(--lp-haze)", stopOpacity: 0 }} /></linearGradient>
          <linearGradient id={id("rim")} gradientUnits="userSpaceOnUse" x1={ox - 900} y1="0" x2={ox + 420} y2="0"><stop offset="0" style={{ stopColor: "var(--lp-rim)", stopOpacity: 0 }} /><stop offset="0.7" style={{ stopColor: "var(--lp-rim)", stopOpacity: 0.55 }} /><stop offset="1" style={{ stopColor: "var(--lp-rim)", stopOpacity: 1 }} /></linearGradient>
          <linearGradient id={id("water")} x1="0" y1="0" x2="0" y2="1"><stop offset="0" style={{ stopColor: "var(--lp-water-a)" }} /><stop offset="1" style={{ stopColor: "var(--lp-water-b)" }} /></linearGradient>
          <radialGradient id={id("sheen")}><stop offset="0" style={{ stopColor: "var(--lp-glint)", stopOpacity: 0.55 }} /><stop offset="1" style={{ stopColor: "var(--lp-glint)", stopOpacity: 0 }} /></radialGradient>
          {geo.map((l) => !l.water && (
            <linearGradient key={l.key} id={id(l.key)} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" style={{ stopColor: `var(--lp-${l.key}-a)` }} />
              <stop offset="1" style={{ stopColor: `var(--lp-${l.key}-b)` }} />
            </linearGradient>
          ))}
        </defs>
      </svg>

      <div className="lp-lyr lp-rise" style={{ "--i": 0 }}>
        <svg className="lp-art lp-px" style={{ "--up": "8px" }} {...art}>
          <circle cx={ox} cy={oy} r="520" fill={`url(#${id("glow")})`} />
          <circle cx={ox} cy={oy} r="44" fill={`url(#${id("orb")})`} />
          <g className="lp-craters"><circle cx={ox - 14} cy={oy - 10} r="7" /><circle cx={ox + 12} cy={oy + 4} r="10" /><circle cx={ox - 4} cy={oy + 18} r="5" /></g>
        </svg>
        <svg className="lp-art lp-rays" {...art}>
          {rays.map((q, i) => <path key={i} d={`M${q[0]} ${q[1]}L${q[2]} ${q[3]}L${q[4]} ${q[5]}Z`} fill={`url(#${id("ray")})`} />)}
        </svg>
      </div>

      <div className="lp-lyr lp-drift-wrap">
        <svg className="lp-cloudstrip" viewBox="0 0 3200 900" preserveAspectRatio="xMinYMid slice" focusable="false">
          <Cloud puffs={CLOUDS_HIGH.flat()} gradId={id("cloud")} shadeId={id("shade")} />
          <g transform="translate(1600 0)"><Cloud puffs={CLOUDS_HIGH.flat()} gradId={id("cloud")} shadeId={id("shade")} /></g>
        </svg>
      </div>

      {birds && (
        <div className="lp-lyr">
          <svg className="lp-art lp-fly" {...art}>
            {BIRDS.map(([dx, dy, s], i) => (
              <g key={i} transform={`translate(${dx} ${dy + 220}) scale(${s})`}>
                <path className="lp-bird" style={{ "--d": `${i * 0.18}s` }} d="M0 0C5-8 10-8 13-1 16-8 21-8 26 0 21-3 17-2 13 3 9-2 5-3 0 0Z" />
              </g>
            ))}
          </svg>
        </div>
      )}

      {geo.map((l, i) => (
        <div key={l.key} className="lp-lyr lp-rise" style={{ "--i": i + 1 }}>
          <svg className="lp-art lp-px" style={{ "--up": `${l.up}px` }} {...art}>
            {l.water ? (
              <>
                <rect x="-20" y="745" width="1640" height="260" fill={`url(#${id("water")})`} />
                <ellipse cx={ox} cy="800" rx="70" ry="110" fill={`url(#${id("sheen")})`} />
              </>
            ) : (
              <>
                <path d={l.fill} fill={`url(#${id(l.key)})`} />
                <path className="lp-crest" d={l.crest} stroke={`url(#${id("rim")})`} />
                {l.trees && <path d={l.trees} style={{ fill: `var(--lp-${l.key}-tree, var(--lp-${l.key}-b))` }} />}
                {l.mist && <rect x="-20" y={l.top + 24} width="1640" height="280" fill={`url(#${id("haze")})`} />}
              </>
            )}
          </svg>
        </div>
      ))}

      {flagLayer && (
        <div className="lp-lyr lp-flags-wrap">
          <svg className="lp-art lp-px" style={{ "--up": `${flagLayer.up}px` }} {...art}>
            <path className="lp-thread" d={`M${flagLayer.flags[1].x} ${flagLayer.flags[1].y - 60}Q${(flagLayer.flags[1].x + flagLayer.flags[2].x) / 2} ${flagLayer.flags[1].y - 112} ${flagLayer.flags[2].x} ${flagLayer.flags[2].y - 60}T${flagLayer.flags[3].x} ${flagLayer.flags[3].y - 60}`} />
            {flagLayer.flags.map((f, k) => (
              <g key={f.who} className="lp-flag" transform={`translate(${f.x} ${f.y})`} style={{ "--c": f.color, "--d": `${k * 0.5}s` }}>
                <circle className="lp-flag-pulse" cx="0" cy="0" r="6" />
                <rect x="-1.2" y="-60" width="2.4" height="60" rx="1.2" />
                <rect x="0" y="-68" width={f.name.length * 6.6 + 12} height="17" rx="4" />
                <text x="6" y="-56" className="lp-flag-text">{f.name}</text>
              </g>
            ))}
          </svg>
        </div>
      )}
      {!flagLayer && (
        <div className="lp-lyr lp-glints-wrap">
          <svg className="lp-art" {...art}>
            <g className="lp-glints">{Array.from({ length: 22 }, (_, k) => <rect key={k} x={ox - 160 + ((k * 83) % 320)} y={752 + ((k * 29) % 130)} width={18 + ((k * 47) % 60)} height="1.6" rx="0.8" style={{ "--d": `${(k % 6) * 0.7}s` }} />)}</g>
          </svg>
        </div>
      )}

      <div className="lp-motes">
        {MOTES.map(([l, t, s, dur, del, drift], i) => <i key={i} style={{ left: `${l}%`, top: `${t}%`, width: s, height: s, "--dur": `${dur}s`, "--del": `${del}s`, "--drift": `${drift}px` }} />)}
      </div>
      <div className="lp-dawn" />
      <div className="lp-grain" />
    </div>
  );
}
