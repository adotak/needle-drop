// The record player's eyes. They follow what's going on, move to the music and fall asleep.

import { $, still } from "/static/util.js";

const eyes = [...$("eyes").children].map(eye => ({ eye, pupil: eye.querySelector("b"), top: eye.querySelector(".top"), low: eye.querySelector(".low") }));
// How far each mood closes the lids (0..1), and how big the eyes and pupils get.
const MOODS = {
  awake: { top: 0.08, low: 0, size: 1, pupil: 1 },
  asleep: { top: 1, low: 0, size: 1, pupil: 1 },
  search: { top: 0.3, low: 0.16, size: 1, pupil: 0.8 },
  wide: { top: -0.1, low: 0, size: 1.16, pupil: 0.72 },
  happy: { top: 0.02, low: 0.5, size: 1.05, pupil: 1.15 },
  dizzy: { top: 0.14, low: 0.1, size: 1.04, pupil: 0.62 },
  cross: { top: 0.42, low: 0.22, size: 0.94, pupil: 0.8 },
};
const NAP = 90000;                  // ms without anything happening

export class Eyes {
  #now = { top: 0, low: 0, size: 1, pupil: 1, x: -.65, y: 0, hop: 0 };
  #mood = null; #until = 0; #target = null; #busy = performance.now() || 1; #blink = 0; #box = null; #drawn = "";

  constructor() {
    addEventListener("pointermove", e => { if (e.isPrimary) this.lookAt(e.clientX, e.clientY); }, { passive: true });
    addEventListener("pointerdown", e => this.lookAt(e.clientX, e.clientY), { passive: true });
    addEventListener("resize", () => { this.#box = null; });
    addEventListener("scroll", () => { this.#box = null; }, { passive: true });
    new ResizeObserver(() => { this.#box = null; }).observe($("deck"));
    $("eyes").onpointerdown = e => { e.stopPropagation(); this.feel("cross", 900); };
  }

  // A spot on screen, for as long as nothing else asks for attention.
  lookAt(x, y, ms = 4000) {
    this.#target = { x, y, until: performance.now() + ms };
    this.#busy = performance.now();
  }

  feel(mood, ms = 1200) {
    this.#mood = mood;
    this.#until = performance.now() + ms;
    this.#busy = performance.now();
  }

  // `loud` is 0..1. `usual` is the mood to go back to.
  draw(now, loud, usual) {
    if (!this.#box) {
      const box = $("eyes").getBoundingClientRect();
      this.#box = { x: box.left + box.width / 2, y: box.top + box.height / 2, wide: box.width };
    }
    if (usual !== "awake" || loud) this.#busy = now;
    let mood = now < this.#until ? this.#mood : now - this.#busy > NAP || !this.#busy ? "asleep" : usual;
    const want = MOODS[mood], me = this.#now, quick = still ? 1 : 0.22;

    if (now > this.#blink) this.#blink = now + 2200 + Math.random() * 4200;
    const blinking = this.#blink - now < 110 && mood !== "asleep" && !still;
    me.top += ((blinking ? 1 : want.top) - me.top) * (blinking ? 0.6 : quick);
    for (const key of ["low", "size", "pupil"]) me[key] += (want[key] - me[key]) * quick;

    let x = 0, y = 0;
    if (mood === "dizzy" && !still) { x = Math.cos(now / 90) * 0.8; y = Math.sin(now / 90) * 0.8; }
    else if (this.#target && now < this.#target.until) {
      const dx = this.#target.x - this.#box.x, dy = this.#target.y - this.#box.y, far = Math.hypot(dx, dy);
      const reach = Math.min(1, far / this.#box.wide) / (far || 1);
      x = dx * reach; y = dy * reach;
    } else if (mood !== "asleep" && !still) { x = -.48 + Math.sin(now / 1900) * 0.28; y = Math.sin(now / 2700) * 0.25; }
    me.x += (x - me.x) * quick;
    me.y += (y - me.y) * quick;
    me.hop += ((still ? 0 : loud) - me.hop) * (loud > me.hop ? 0.5 : 0.18);     // up fast, down slow

    const drawn = `${me.top.toFixed(2)} ${me.low.toFixed(2)} ${me.size.toFixed(2)} ${me.pupil.toFixed(2)} ${me.x.toFixed(2)} ${me.y.toFixed(2)} ${me.hop.toFixed(2)}`;
    if (drawn === this.#drawn) return;
    this.#drawn = drawn;
    eyes.forEach(({ eye, pupil, top, low }, i) => {
      const lift = me.hop * (i ? 20 : 26);
      eye.style.transform = `translateY(${-lift}%) scale(${me.size * (1 - me.hop * 0.05)}, ${me.size * (1 + me.hop * 0.07)})`;
      pupil.style.transform = `translate(${me.x * 42}%, ${me.y * 42}%) scale(${me.pupil})`;
      top.style.transform = `translateY(${(me.top - 1) * 100}%)`;
      low.style.transform = `translateY(${(1 - me.low) * 100}%)`;
    });
  }
}

// A handful of small records thrown up from a spot on screen.
export function burst(x, y) {
  if (still) return;
  for (let i = 0; i < 14; i++) {
    const bit = document.createElement("div"), turn = Math.random() * 6.28, far = 90 + Math.random() * 150;
    bit.className = i % 3 ? "bit" : "bit disc";
    bit.style.cssText = `left:${x}px;top:${y}px`;
    (document.querySelector("dialog[open]") ?? document.body).append(bit);
    const dx = Math.cos(turn) * far, dy = Math.sin(turn) * far;
    bit.animate([
      { transform: "translate(-50%, -50%) scale(.2)" },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy - 50}px)) scale(1)`, offset: 0.45, easing: "ease-in" },
      { transform: `translate(calc(-50% + ${dx * 1.3}px), calc(-50% + ${dy + 260}px)) rotate(300deg) scale(.5)` },
    ], { duration: 800 + Math.random() * 300, easing: "cubic-bezier(.1, .8, .4, 1)" }).finished.then(() => bit.remove());
  }
}
