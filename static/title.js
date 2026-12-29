// The album title. Each letter is one bar of an equaliser: bass on the left, treble on
// the right. With nothing playing, the letters stretch toward your pointer instead.

const el = document.getElementById("name");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
let letters = [], born = 0, room = 1, pointer = null;

export function setTitle(text) {
  if (el.ariaLabel === text) return;
  el.ariaLabel = text;
  letters = [];
  const parts = [];
  for (const word of text.split(/\s+/)) {
    const box = document.createElement("span");
    box.className = "word";
    box.ariaHidden = "true";
    // Joined scripts such as Urdu break if split into letters, so those stay whole.
    const joined = /[\u0600-\u06ff\u0750-\u077f\u0900-\u0dff]/.test(word);
    for (const char of joined ? [word] : [...word]) {
      const i = document.createElement("i");
      i.textContent = char;
      box.append(i);
      letters.push({ el: i, height: 0, drawn: -1, x: 0 });
    }
    parts.push(box, " ");
  }
  el.replaceChildren(...parts);
  born = performance.now();
  fit();
}

// Short titles are set wide and huge, long ones narrow, so every sleeve looks typeset.
export function fit() {
  if (!letters.length) return;
  const n = el.ariaLabel.length, small = innerWidth < 820;
  el.style.fontStretch = n < 11 ? "120%" : n < 20 ? "98%" : "68%";
  const lines = n > (small ? 14 : 30) ? 2 : 1;
  let size = lines === 1 ? (small ? 60 : innerHeight < 780 ? 76 : 96) : (small ? 42 : innerHeight < 780 ? 42 : 58);
  do el.style.fontSize = `${size}px`; while ((el.scrollHeight > size * (lines + 0.45) || el.scrollWidth > el.clientWidth) && (size -= 2) > 20);
  // How far a letter may grow before it hits what's above it.
  room = lines === 1 ? 0.85 : 0.22;
  const left = el.getBoundingClientRect().left;
  for (const l of letters) l.x = l.el.offsetLeft + l.el.offsetWidth / 2 + left;
}
addEventListener("resize", fit);
document.fonts?.ready.then(fit);
el.addEventListener("pointermove", e => { pointer = e.clientX; });
el.addEventListener("pointerleave", () => { pointer = null; });

export function drawTitle(now, player) {
  if (calm) return;
  const levels = player.levels(letters.length);
  letters.forEach((letter, i) => {
    let want = levels ? Math.max(0, levels[i] - 0.25) * 1.33 : 0;
    if (pointer !== null) want = Math.max(want, Math.exp(-(((letter.x - pointer) / 90) ** 2)));
    // Jump up fast, settle slowly.
    letter.height += (want - letter.height) * (want > letter.height ? 0.45 : 0.12);
    // On arrival the letters spring up from the baseline, one after another.
    const t = Math.min(1, Math.max(0, (now - born - i * 26) / 460));
    const spring = 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;
    const scale = Math.round(spring * (1 + letter.height * room) * 200) / 200;
    if (scale !== letter.drawn) letter.el.style.transform = `scaleY(${letter.drawn = scale})`;
  });
}
