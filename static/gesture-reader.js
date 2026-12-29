// Turns 21 points on a hand into gestures. No camera, no page, only geometry and time,
// so it can be tested on its own (tests/gestures.test.mjs).
//
// Points are [x, y] as seen on screen, both measured in picture heights. Every distance is
// compared with the size of the palm, so it works the same close up and across the room.

const TIPS = [8, 12, 16, 20], MIDDLES = [6, 10, 14, 18], KNUCKLES = [5, 9, 13, 17];
const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export const palmSize = p => Math.max(far(p[0], p[9]), 1.25 * far(p[5], p[17]));

export const palmCentre = p => [0, 1].map(k => (p[0][k] + p[5][k] + p[9][k] + p[13][k] + p[17][k]) / 5);

// Which of the shapes we care about is this hand making?
export function poseOf(p) {
  const size = palmSize(p);
  // A finger is out if its tip is further from the wrist than its middle joint is,
  // and well away from its own knuckle.
  const [index, middle, ring, little] = TIPS.map((tip, i) =>
    far(p[tip], p[0]) > 1.1 * far(p[MIDDLES[i]], p[0]) && far(p[tip], p[KNUCKLES[i]]) > 0.5 * size);
  const out = [index, middle, ring, little].filter(Boolean).length;
  const upright = p[0][1] - p[9][1] > 0.5 * far(p[0], p[9]);
  // Folded, the thumb lies on the fingers' middle joints.
  const thumb = MIDDLES.every(i => far(p[4], p[i]) > 0.55 * size);
  const lean = (from, to) => [(p[to][0] - p[from][0]) / size, (p[to][1] - p[from][1]) / size];

  if (far(p[4], p[8]) < 0.3 * size && middle && ring) return "pinch";
  if (out === 4) return upright ? "palm" : "flat";
  if (out === 0 && thumb) {
    const [x, y] = lean(2, 4);
    if (Math.abs(y) > 1.2 * Math.abs(x)) return y < 0 ? "thumbUp" : "thumbDown";
    return "other";
  }
  if (index && out === 1) {
    const [x, y] = lean(5, 8);
    if (Math.abs(x) > 1.4 * Math.abs(y)) return x > 0 ? "right" : "left";
    return y < 0 ? "point" : "other";
  }
  if (!upright) return "other";             // hands hanging down
  if (little && out === 1 && thumb) return "shaka";
  if (index && little && !middle && !ring) return "horns";
  if (index && middle && !ring && !little) return "peace";
  return out === 0 ? "fist" : "other";
}

const SETTLE = 110;                         // ms a shape must last before we believe it
// Shapes that do something once, after being held still for this many ms.
const HOLD = { thumbUp: 450, thumbDown: 450, peace: 900, horns: 600, shaka: 600 };
const HELD = { thumbUp: "play", thumbDown: "stop", peace: "surprise", horns: "encore", shaka: "bar" };
const REPEAT = 650;                         // ms between skips while pointing sideways

export class GestureReader {
  // `on` holds the functions to call: next, previous, nextAlbum, previousAlbum, play, stop,
  // surprise, encore, bar, skip(-1 or 1), scratch(speed or null when let go),
  // volume(change since last time), muffle(true or false).
  constructor(on) {
    this.on = on;
    this.reset();
  }

  reset() {
    this.pose = null;                       // the shape we believe in
    this.progress = 0;                      // 0..1, how far a held gesture has got
    this.#maybe = null;
    this.#trail = [];
    this.#spent = false;
    this.#end();
  }

  #maybe; #since = 0; #trail = []; #seen = 0; #stillSince = 0; #spent = false;
  #quietUntil = 0; #armed = true; #active = null; #last = null; #speed = 0; #skipped = 0;

  // Call for every frame. `points` is null when no hand is in view.
  update(points, now) {
    if (!points) {
      // The tracker loses fast hands for a frame or two. Only a longer gap counts as gone.
      if (this.pose && now - this.#seen > 220) this.reset();
      this.#armed ||= now - this.#seen > 220 && now > this.#quietUntil;
      this.progress = 0;
      return;
    }
    const size = palmSize(points), [x, y] = palmCentre(points), raw = poseOf(points);
    const sinceLast = Math.max(1, now - this.#seen);
    this.#seen = now;

    if (raw !== this.#maybe) { this.#maybe = raw; this.#since = now; }
    if (raw !== this.pose && now - this.#since >= SETTLE) {
      this.#end();
      this.pose = raw;
      this.#spent = false;
      this.#stillSince = now;
    }

    this.#trail.push({ x, y, now, hand: raw === "palm" || raw === "flat" ? "song" : raw === "peace" ? "album" : null });
    this.#trail = this.#trail.filter(t => now - t.now < 420);
    this.#swipe(now, x, y, size);
    this.#hold(now, x, y, size);
    this.#continuous(points, size, sinceLast, now);
  }

  // An open hand moving fast sideways changes the song, two fingers change the album.
  #swipe(now, x, y, size) {
    const trail = this.#trail, recent = trail.filter(t => now - t.now < 200);
    // After a swipe the hand comes back. Wait for it to rest, or that counts as one too.
    if (!this.#armed) {
      const still = recent.length > 1 && now - recent[0].now > 100 && far([recent[0].x, 0], [x, 0]) < 0.3 * size;
      if (now > this.#quietUntil && still) { this.#armed = true; this.#trail = trail.slice(-1); }
      return;
    }
    const kind = ["song", "album"].find(k => trail.filter(t => t.hand === k).length >= trail.length * 0.6);
    if (!kind) return;
    for (const from of trail) {
      const dx = x - from.x, dy = y - from.y;
      if (Math.abs(dx) < 1.5 * size || Math.abs(dy) > 0.55 * Math.abs(dx)) continue;
      this.#armed = false;
      this.#quietUntil = now + 850;
      this.#spent = true;                   // the hand that swiped shouldn't also hold something
      this.on[(dx > 0 ? "next" : "previous") + (kind === "album" ? "Album" : "")]();
      return;
    }
  }

  // A shape held still until its ring fills up.
  #hold(now, x, y, size) {
    this.progress = 0;
    const time = HOLD[this.pose], start = this.#trail.find(t => now - t.now < 250);
    if (!time || this.#spent || !this.#armed) return;
    if (start && far([start.x, start.y], [x, y]) > 0.3 * size) this.#stillSince = now;
    this.progress = Math.min(1, (now - this.#stillSince) / time);
    if (this.progress < 1) return;
    this.#spent = true;
    this.progress = 0;
    this.on[HELD[this.pose]]();
  }

  // Shapes that do something for as long as you make them.
  #continuous(points, size, ms, now) {
    const { pose } = this;
    if ((pose === "left" || pose === "right") && now - this.#stillSince > 120 && now - this.#skipped > REPEAT) {
      this.#skipped = now;
      this.on.skip(pose === "right" ? 1 : -1);
    }
    if (pose !== "pinch" && pose !== "point" && pose !== "fist") return;
    const spot = pose === "pinch" ? [(points[4][0] + points[8][0]) / 2, (points[4][1] + points[8][1]) / 2] : palmCentre(points);
    if (this.#active !== pose) {
      this.#active = pose;
      this.#last = spot;
      this.#speed = 0;
      if (pose === "fist") this.on.muffle(true);
      if (pose === "pinch") this.on.scratch(0);
      return;
    }
    const dx = (spot[0] - this.#last[0]) / size, dy = (spot[1] - this.#last[1]) / size;
    this.#last = spot;
    if (pose === "point" && Math.abs(dy) > 0.004) this.on.volume(-dy * 0.32);
    if (pose === "pinch") {
      // Three palms a second is normal speed. Below a tremble, the record is held still.
      this.#speed += (dx / (ms / 1000) / 3 - this.#speed) * 0.55;
      this.on.scratch(Math.abs(this.#speed) < 0.12 ? 0 : Math.max(-6, Math.min(6, this.#speed)));
    }
  }

  #end() {
    if (this.#active === "fist") this.on.muffle(false);
    if (this.#active === "pinch") this.on.scratch(null);
    this.#active = null;
  }
}
