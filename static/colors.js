// Turns the two strong colours of a cover into a whole page: one colour for the background,
// a stronger one for the panel and the buttons, and text that's readable on both.

function oklch(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.6300 * b);
  const a = 1.978 * l - 2.4286 * m + 0.4506 * s, y = 0.0259 * l + 0.7828 * m - 0.8087 * s;
  return { l: 0.2105 * l + 0.7936 * m - 0.0041 * s, c: Math.hypot(a, y), h: (Math.atan2(y, a) * 180 / Math.PI + 360) % 360 };
}

export function pageColors({ ground, accent }) {
  const g = oklch(ground), a = oklch(accent), strong = a.c > g.c ? a : g;
  const grey = strong.c < 0.04, dark = g.l < 0.42;
  const hue = (g.c > 0.03 ? g : strong).h, tint = grey ? 0.2 : Math.min(1, 0.45 + g.c / 0.16);
  const color = (l, c, h) => `oklch(${l.toFixed(3)} ${c.toFixed(3)} ${h.toFixed(1)})`;
  // The panel has to stand out from the page: dark pages get a light one and the reverse.
  const l = dark ? Math.max(0.74, Math.min(0.86, strong.l)) : Math.max(0.36, Math.min(0.475, strong.l));
  return {
    ground: dark ? color(0.27, 0.075 * tint, hue) : color(0.885, 0.08 * tint, hue),
    ink: dark ? color(0.965, 0.02 * tint, hue) : color(0.22, 0.05 * tint, hue),
    accent: grey ? color(dark ? 0.9 : 0.34, 0.008, hue) : color(l, Math.min(0.2, Math.max(0.12, strong.c)), strong.h),
    onAccent: dark ? color(0.2, 0.05 * tint, hue) : "#fff",
  };
}
