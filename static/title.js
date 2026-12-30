// The album title, as big as it can be in the space it has.

import { $ } from "/static/util.js";

const el = $("name"), stage = $("stage");
let size = null;

export function setTitle(text) {
  if (el.textContent !== text) el.textContent = text;
  el.classList.toggle("rtl", /[\u0590-\u08ff]/.test(text));
  fit();
}

function fit() {
  if (!size) return;                    // not on screen yet
  const [w, h] = size, text = el.textContent.trim(), phone = innerWidth <= 700, tall = h > w;
  const wide = w * (phone ? 0.5 : tall ? 0.8 : 0.44), high = h * (phone ? 0.4 : tall ? 0.25 : 0.52);
  const most = Math.min(h * (tall ? 0.09 : 0.26), phone ? 36 : 84);
  const longest = Math.max(...text.split(/\s+/).map(word => word.length));
  // The letters are about 0.64 as wide as they're tall. Long titles may take three lines.
  const byWord = wide / (longest * 0.66), byLength = Math.sqrt(wide * high / (text.length * 0.7));
  el.style.fontSize = `${Math.max(20, Math.min(most, byWord, byLength)).toFixed(1)}px`;
}

new ResizeObserver(([{ contentRect: box }]) => { size = [box.width, box.height]; fit(); }).observe(stage);
