/**
 * Original illustrated landscape: a sky, a sun (or moon in dark), four ridgelines and a few birds, all inline SVG
 * and coloured from --lp-* variables, so it follows the theme and costs no image request.
 * `data-layer` values are used by the hero for parallax; the SVG has a fixed viewBox so nothing shifts as it loads.
 */
export default function Scene({ variant = "hero" }) {
  const water = variant === "lake";
  return (
    <div className="lp-scene" data-variant={variant} aria-hidden="true">
      <div className="lp-sky" />
      <div className="lp-sun" data-layer="sun" />
      <svg className="lp-ridges" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" focusable="false">
        <g data-layer="far">
          <path className="lp-ridge r1" d="M0 470 C120 430 200 380 320 400 C430 418 480 340 600 330 C720 320 760 400 880 410 C1000 420 1080 340 1200 350 C1320 360 1440 430 1600 400 L1600 900 L0 900Z" />
        </g>
        <g data-layer="mid">
          <path className="lp-ridge r2" d="M0 560 C140 500 230 470 360 500 C500 535 560 470 700 460 C840 450 900 540 1040 540 C1180 540 1260 470 1400 480 C1500 487 1560 520 1600 530 L1600 900 L0 900Z" />
        </g>
        <g data-layer="near">
          <path className="lp-ridge r3" d="M0 640 C100 600 180 560 300 590 C420 620 470 690 600 700 C740 711 800 640 940 630 C1080 620 1150 560 1280 575 C1400 589 1500 650 1600 640 L1600 900 L0 900Z" />
        </g>
        <g data-layer="front">
          {water
            ? <path className="lp-water" d="M0 760 C300 740 600 770 900 750 C1200 735 1400 765 1600 750 L1600 900 L0 900Z" />
            : <path className="lp-ridge r4" d="M0 760 C140 720 260 700 400 730 C560 764 640 810 800 810 C960 810 1060 750 1200 730 C1340 710 1480 740 1600 780 L1600 900 L0 900Z" />}
        </g>
      </svg>
      <svg className="lp-birds" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMin slice" focusable="false">
        {[[260, 150, 1], [330, 120, 0.8], [420, 190, 0.7], [1180, 140, 0.9], [1260, 170, 0.7], [1340, 120, 1]].map(([x, y, s], i) => (
          <path key={i} className="lp-bird" style={{ "--d": `${i * 0.7}s` }} d={`M${x} ${y} q${8 * s} ${-9 * s} ${16 * s} 0 q${8 * s} ${-9 * s} ${16 * s} 0`} />
        ))}
      </svg>
    </div>
  );
}
