// Pure helpers for the landing page's scroll choreography. Kept free of the DOM so they can be unit tested.

export const clamp01 = (n) => (n <= 0 ? 0 : n > 1 ? 1 : n);

/**
 * Progress of a tall section through the viewport: 0 when its top reaches the top of the viewport,
 * 1 when its bottom reaches the bottom. Used for sticky "scroll scene" sections.
 */
export function stickyProgress(rectTop, rectHeight, viewport) {
  const travel = rectHeight - viewport;
  if (travel <= 0) return rectTop <= 0 ? 1 : 0;
  return clamp01(-rectTop / travel);
}

/** Progress of an element passing through the viewport: 0 when its top enters the bottom edge, 1 when its centre-ish reaches `end` of the viewport. */
export function enterProgress(rectTop, rectHeight, viewport, end = 0.35) {
  const start = viewport; // top at bottom edge
  const stop = viewport * end; // top at 35% from the top
  if (start === stop) return 1;
  return clamp01((start - rectTop) / (start - stop));
}

/** How many of `total` words should be fully lit at `progress` (0..1). Fractional so the last word can fade in. */
export function wordsLit(total, progress) {
  return clamp01(progress) * total;
}

/** Opacity of word `index` given how many are lit: a soft 1-word-wide ramp from `floor` to 1. */
export function wordOpacity(index, lit, floor = 0.22) {
  const t = lit - index;
  return floor + (1 - floor) * clamp01(t);
}

/** Which of `count` tabs should be active at section progress `p`, leaving `lead` of the scroll for the window to grow first. */
export function tabForProgress(p, count, lead = 0.3) {
  if (p <= lead) return 0;
  const t = (p - lead) / (1 - lead);
  return Math.min(count - 1, Math.floor(t * count));
}

/** Scale of the showcase window: grows from `from` to 1 over the first `lead` of its scroll. */
export function windowScale(p, from = 0.84, lead = 0.3) {
  return from + (1 - from) * clamp01(p / lead);
}
