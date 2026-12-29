// Turns the two strong colours of a cover into a calm page: a pale or a dark tint of it
// for the background, and one clear colour for what matters.

function oklch(hex) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0514 * b), m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b), s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.6300 * b);
  const a = 1.978 * l - 2.4286 * m + 0.4506 * s, y = 0.0259 * l + 0.7828 * m - 0.8087 * s;
  return { l: 0.2105 * l + 0.7936 * m - 0.0041 * s, c: Math.hypot(a, y), h: (Math.atan2(y, a) * 180 / Math.PI + 360) % 360 };
}

export function calm({ ground, accent }) {
  const g = oklch(ground), a = oklch(accent), strong = a.c > g.c ? a : g;
  const dark = g.l < 0.42, hue = (g.c > 0.025 ? g : strong).h, tint = Math.min(1, g.c / 0.12);
  const color = (l, c, h) => `oklch(${l.toFixed(3)} ${c.toFixed(3)} ${h.toFixed(1)})`;
  // The accent has to stand out from the page, so dark pages get a light one and the reverse.
  const grey = strong.c < 0.035;
  const l = dark ? Math.max(0.72, Math.min(0.86, strong.l)) : Math.max(0.4, Math.min(0.57, strong.l));
  return {
    ground: dark ? color(0.215, 0.012 + 0.028 * tint, hue) : color(0.948, 0.006 + 0.02 * tint, hue),
    ink: dark ? color(0.95, 0.012, hue) : color(0.26, 0.03, hue),
    accent: grey ? color(dark ? 0.85 : 0.35, 0.02, hue) : color(l, Math.min(0.2, Math.max(0.1, strong.c)), strong.h),
    onAccent: dark ? color(0.2, 0.03, hue) : "#fff",
  };
}
