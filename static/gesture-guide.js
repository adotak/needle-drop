// The strip of little hands along the top of the camera, and the big words that confirm
// what a gesture just did.

const $ = id => document.getElementById(id);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

// Finger tips for a hand drawn in a 48 x 48 box: index, middle, ring, little, then the thumb.
// null is a finger folded into the palm.
const OPEN = [[14, 9], [22, 5], [30, 7], [38, 13]], AWAY = [5, 27], IN = [27, 33];
const HANDS = [
  { pose: "swipe", does: "Change song", how: "Swipe an open hand left or right", tips: OPEN, thumb: AWAY, extra: "M2 44H16M2 44l4-3.5M2 44l4 3.5M46 44H32M46 44l-4-3.5M46 44l-4 3.5" },
  { pose: "palm", does: "Stop or start", how: "Hold up an open hand", tips: OPEN, thumb: AWAY },
  { pose: "pinch", does: "Scratch", how: "Pinch, then move sideways", tips: [[10, 16], [22, 5], [30, 7], [38, 13]], thumb: [9, 19] },
  { pose: "point", does: "Volume", how: "Point one finger up, then raise or lower your hand", tips: [[16, 4], null, null, null], thumb: IN, extra: "M43 6V20M43 6l-3.5 4M43 6l3.5 4M43 20l-3.5-4M43 20l3.5-4" },
  { pose: "fist", does: "Muffle", how: "Make a fist, and open it to let the music back", tips: [null, null, null, null], thumb: IN },
  { pose: "peace", does: "Surprise me", how: "Hold up two fingers", tips: [[13, 6], [28, 5], null, null], thumb: IN },
  { pose: "horns", does: "Play again", how: "Hold up your index and little finger", tips: [[14, 6], null, null, [37, 8]], thumb: IN },
];

function drawHand({ tips, thumb, extra }) {
  const knuckle = i => [16 + i * 6.2, 25 + (i === 3 ? 1.5 : 0)];
  const fingers = tips.map((tip, i) => {
    const [x, y] = knuckle(i), [tx, ty] = tip ?? [x, y - 3];
    return `<path d="M${x} ${y + 6}L${x} ${y}L${tx} ${ty}"/>`;
  }).join("");
  return `<svg viewBox="0 0 48 48" aria-hidden="true"><g class="hand">
    <path class="palm" d="M15 27H35V37Q35 41 30 41H21Q15 41 15 36Z"/>${fingers}</g>
    <path class="${thumb === IN ? "thumb over" : "hand"}" d="M17 37L${thumb === IN ? "19 34" : "11 33"}L${thumb.join(" ")}"/>
    ${extra ? `<path class="extra" d="${extra}"/>` : ""}</svg>`;
}

const items = new Map();
let shrink = 0;

for (const hand of HANDS) {
  const li = document.createElement("li");
  li.innerHTML = drawHand(hand);
  const name = document.createElement("span");
  name.textContent = hand.does;
  li.append(name);
  li.title = hand.how;
  items.set(hand.pose, li);
  $("guide").append(li);
}

const MESSAGES = {
  loading: "Getting hand gestures ready. The first time takes a moment.",
  slow: "Hand gestures need a faster computer, so they're off. Everything else still works.",
  failed: "The hand tracker didn't load. Check your internet, then turn gestures on again.",
};

export function showGuide(state) {
  $("guide").hidden = state !== "on";
  $("guideNote").textContent = MESSAGES[state] ?? "";
  $("gestures").textContent = state === "on" || state === "loading" ? "Turn gestures off" : "Turn gestures on";
  clearTimeout(shrink);
  $("guide").classList.remove("small");
  // Once you've had time to read it, it shrinks to the pictures.
  if (state === "on") shrink = setTimeout(() => $("guide").classList.add("small"), 15000);
  if (state === "slow" || state === "failed") shrink = setTimeout(() => { $("guideNote").textContent = ""; }, 9000);
}

export function light(pose) {
  for (const [name, li] of items) li.classList.toggle("now", name === pose);
}

// Big words over the camera. `from` is the side they come in from: -1, 0 or 1.
let gone = 0;
export function cue(text, from = 0, live = false) {
  const el = $("cue");
  clearTimeout(gone);
  const fresh = el.hidden || !live;
  el.textContent = text;
  el.hidden = false;
  gone = setTimeout(() => { el.hidden = true; }, live ? 500 : 1100);
  if (fresh && !calm) el.animate([
    { transform: `translateX(${from * 60}%) scale(${from ? 1 : 0.6})`, opacity: 0 },
    { transform: "none", opacity: 1 },
  ], { duration: 220, easing: "cubic-bezier(.2, .9, .3, 1.2)" });
}
