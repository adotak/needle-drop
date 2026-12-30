// The page of gestures, and the short words that confirm one.

const $ = id => document.getElementById(id);
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

// Finger tips for a hand drawn in a 48 x 48 box: index, middle, ring, little, then the thumb.
// null is a finger folded into the palm.
const OPEN = [[14, 9], [22, 5], [30, 7], [38, 13]], AWAY = [5, 27], IN = [27, 33], NONE = [null, null, null, null];
const SIDEWAYS = "M2 45H15M2 45l3.5-3M2 45l3.5 3M46 45H33M46 45l-3.5-3M46 45l-3.5 3";
const HANDS = {
  Music: [
    { poses: ["palm"], does: "Change song", how: "Swipe an open hand", tips: OPEN, thumb: AWAY, extra: SIDEWAYS },
    { poses: ["thumbUp"], does: "Play", how: "Thumbs up", side: true },
    { poses: ["thumbDown"], does: "Stop", how: "Thumbs down", side: true, turn: "scale(1 -1)" },
    { poses: ["point"], does: "Volume", how: "One finger up, move up or down", tips: [[16, 4], null, null, null], thumb: IN, extra: "M43 6V20M43 6l-3.5 4M43 6l3.5 4M43 20l-3.5-4M43 20l3.5-4" },
    { poses: ["left", "right"], does: "Skip 10 seconds", how: "Point left or right", tips: [[16, 4], null, null, null], thumb: IN, turn: "rotate(90)" },
    { poses: ["horns"], does: "Play again", how: "Rock horns", tips: [[14, 6], null, null, [37, 8]], thumb: IN },
    { poses: ["pinch"], does: "Scratch", how: "Pinch and move sideways", tips: [[10, 16], [22, 5], [30, 7], [38, 13]], thumb: [9, 19] },
    { poses: ["fist"], does: "Muffle", how: "Make a fist", tips: NONE, thumb: IN },
  ],
  Albums: [
    { poses: [], does: "Change album", how: "Swipe two fingers", tips: [[13, 6], [28, 5], null, null], thumb: IN, extra: SIDEWAYS },
    { poses: ["peace"], does: "Surprise album", how: "Hold two fingers still", tips: [[13, 6], [28, 5], null, null], thumb: IN },
  ],
  Player: [
    { poses: ["shaka"], does: "Show or hide it", how: "Thumb and little finger out", tips: [null, null, null, [42, 15]], thumb: [3, 24] },
  ],
};

function drawHand({ tips, thumb, extra, side, turn = "" }) {
  if (side) return `<svg viewBox="0 0 48 48" aria-hidden="true"><g transform="translate(24 24) ${turn} translate(-24 -24)">
    <path class="hand" d="M8 24V40"/><path class="hand palm" d="M18 24H37V40H18Z"/><path class="hand" d="M19 25L24 17V8"/>
    <path class="thumb" d="M30 27.5H41M30 32H41M30 36.5H41"/></g></svg>`;
  const fingers = tips.map((tip, i) => {
    const x = 16 + i * 6.2, y = 25 + (i === 3 ? 1.5 : 0), [tx, ty] = tip ?? [x, y - 3];
    return `<path d="M${x} ${y + 6}L${x} ${y}L${tx} ${ty}"/>`;
  }).join("");
  return `<svg viewBox="0 0 48 48" aria-hidden="true"><g transform="translate(24 24) ${turn} translate(-24 -24)"><g class="hand">
    <path class="palm" d="M15 27H35V37Q35 41 30 41H21Q15 41 15 36Z"/>${fingers}</g>
    <path class="${thumb === IN ? "thumb" : "hand"}" d="M17 37L${thumb === IN ? "19 34" : "11 33"}L${thumb.join(" ")}"/></g>
    ${extra ? `<path class="extra" d="${extra}"/>` : ""}</svg>`;
}

const items = [];
for (const [group, hands] of Object.entries(HANDS)) {
  const title = document.createElement("h3"), list = document.createElement("ul");
  title.textContent = group;
  for (const hand of hands) {
    const li = document.createElement("li"), text = document.createElement("div"), how = document.createElement("small");
    li.innerHTML = drawHand(hand);
    how.textContent = hand.how;
    text.append(hand.does, how);
    li.append(text);
    list.append(li);
    items.push([hand.poses, li]);
  }
  $("hands").append(title, list);
}

$("gestures").onclick = () => $("guide").showModal();
$("guideClose").onclick = () => $("guide").close();
$("guide").onclick = e => { if (e.target === $("guide")) $("guide").close(); };

const WORDS = { off: "Off", loading: "Loading...", on: "On", slow: "Computer too slow", failed: "Didn't load. Try again" };

export function showState(state) {
  $("gestureSwitch").lastElementChild.textContent = WORDS[state];
  $("gestureSwitch").setAttribute("aria-pressed", state === "on" || state === "loading");
  $("gestures").classList.toggle("on", state === "on");
}

export function light(pose) {
  if ($("guide").open) for (const [poses, li] of items) li.classList.toggle("now", poses.includes(pose));
}

// Says what a gesture did. `from` is the side the words come in from: -1, 0 or 1.
let gone = 0;
export function cue(text, { from = 0, live = false, art = null } = {}) {
  const el = $("cue");
  clearTimeout(gone);
  const fresh = el.hidden || !live;
  if (fresh || el.lastChild?.textContent !== text) {
    el.replaceChildren(text);
    if (art) { const img = new Image(); img.src = art; img.alt = ""; el.prepend(img); }
  }
  el.hidden = false;
  gone = setTimeout(() => { el.hidden = true; }, live ? 600 : 1200);
  if (fresh && !reduced) el.animate([{ transform: `translateX(${from * 50}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 200, easing: "ease-out" });
}

showState("off");
