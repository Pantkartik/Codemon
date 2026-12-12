// Stable per-author colour for comments. Derived only from the username, so every
// client shows the same colour with no coordination. We pick a hue; lightness and
// saturation are fixed per theme in collab.css (see AUTHOR_LIGHTNESS) so contrast
// against the panel background holds for every hue.

/** Lightness (%) used for author text per theme, at saturation AUTHOR_SATURATION. */
export const AUTHOR_LIGHTNESS = { dark: 72, light: 24 };
export const AUTHOR_SATURATION = 70;

// FNV-1a: spreads similar names ("test90", "test91") far apart, unlike a plain sum.
export function authorHue(name = "") {
  let h = 0x811c9dc5;
  const s = String(name).toLowerCase();
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h % 360;
}

/** Inline style for an author's name: sets --author-h, collab.css turns it into a themed colour. */
export const authorStyle = (name) => ({ "--author-h": authorHue(name) });

export const authorHandle = (name) => `@${name || "former-member"}`;

/** WCAG contrast ratio of an HSL colour against a hex background. Used by tests. */
export function contrastOnHex(h, s, l, hex) {
  const lin = (c) => (c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  const lum = (r, g, b) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const sat = s / 100, light = l / 100;
  const k = (n) => (n + h / 30) % 12;
  const a = sat * Math.min(light, 1 - light);
  const f = (n) => 255 * (light - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))));
  const fg = lum(f(0), f(8), f(4));
  const bg = lum(...[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));
  const [hi, lo] = fg > bg ? [fg, bg] : [bg, fg];
  return (hi + 0.05) / (lo + 0.05);
}
