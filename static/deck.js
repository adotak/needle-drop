// The turntable: the record, the tonearm, scratching and the two faders.

import { TURN } from "/static/player.js";

const $ = id => document.getElementById(id);
const wait = ms => new Promise(done => setTimeout(done, ms));
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const rad = Math.PI / 180;

// ---- Where the needle is ----
// In the arm's drawing (100 x 100) the record's centre is 50,50 and its edge is 39.6 away.
// The arm turns around PIVOT. NEEDLE is the needle's tip when the arm isn't turned.
const PIVOT = [91, 16], NEEDLE = [77, 78], EDGE = 39.6, REST = -12;
const START = 0.94, END = 0.42;     // where the song begins and ends, as parts of the radius

function needleAt(turn) {
  const x = NEEDLE[0] - PIVOT[0], y = NEEDLE[1] - PIVOT[1], c = Math.cos(turn * rad), s = Math.sin(turn * rad);
  const dx = PIVOT[0] + x * c - y * s - 50, dy = PIVOT[1] + x * s + y * c - 50;
  return { radius: Math.hypot(dx, dy) / EDGE, angle: Math.atan2(dy, dx) };
}
function turnForRadius(radius) {
  let low = REST, high = 34;        // the needle gets steadily closer to the centre in between
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2;
    needleAt(middle).radius > radius ? low = middle : high = middle;
  }
  return low;
}
const turnForPart = part => turnForRadius(START + (END - START) * part);
const LAST = turnForPart(1);

export class Deck {
  loaded = false;                   // is there a song under the needle?
  #turn = REST; #arm = "rest"; #held = REST; #hand = null; #volume = null; #spin = ""; #armAt = "";

  // `press` is called when the person starts or stops the record themselves.
  constructor(player, press) {
    this.player = player;
    this.press = press;
    this.#scratching();
    this.#armDragging();
    $("power").onclick = () => press(!this.player.playing);
    $("speed").oninput = () => {
      let speed = $("speed").value / 100;
      if (Math.abs(speed - 1) < 0.04) { speed = 1; $("speed").value = 100; }   // clicks into the middle
      this.player.setRate(speed);
      $("rpm").textContent = `${Math.round(33.33 * speed)} rpm`;
    };
    $("volume").onpointerdown = $("volume").onkeydown = () => { this.#volume = null; };
    $("volume").oninput = () => this.player.setVolume(($("volume").value / 100) ** 1.5);
    $("volume").oninput();
  }

  // Swap what's making the sound: our own player, or Spotify.
  use(player) {
    this.player = player;
    $("volume").oninput();
    const fixed = player.canScratch === false;
    $("speedBox").hidden = fixed;                 // Spotify only plays at normal speed
    if (!fixed) $("speed").oninput();
  }

  get held() { return !!this.#hand; }
  get needleDown() { return this.#arm === "play"; }

  lift() { this.#arm = "rest"; }
  async drop() { this.#arm = "play"; await wait(calm ? 0 : 420); }

  showPower(on) {
    $("power").disabled = !this.loaded;
    $("power").querySelector("use").setAttribute("href", on ? "#i-pause" : "#i-play");
    $("power").ariaLabel = $("power").title = on ? "Stop" : "Play";
  }

  draw() {
    const { player } = this, part = player.at / player.length;
    // The disc's angle IS the song's position. That's why scratching lines up.
    const spin = `rotate(${player.at * TURN}deg)`;
    if ((!calm || this.#hand) && spin !== this.#spin) $("record").style.transform = this.#spin = spin;
    const want = { rest: $("deck").classList.contains("engaged") ? REST : -2, play: turnForPart(part), held: this.#held }[this.#arm];
    this.#turn += (want - this.#turn) * (calm || this.#arm === "held" ? 1 : 0.18);
    const arm = `rotate(${this.#turn.toFixed(2)}deg)`;
    if (arm !== this.#armAt) $("armTurn").style.transform = this.#armAt = arm;
  }

  // Presses the song into the record: one spiral, thick where it's loud. The disc turns
  // with the song, so what's under the needle really is what you're hearing.
  pressGroove(loud, length) {
    const canvas = $("groove"), ctx = canvas.getContext("2d"), R = canvas.width / 2;
    ctx.setTransform(1, 0, 0, 1, R, R);
    ctx.clearRect(-R, -R, 2 * R, 2 * R);
    ctx.fillStyle = "#17141a";
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, 7);
    ctx.fill();
    ctx.strokeStyle = "#0c0a0e";
    ctx.lineWidth = 2;
    for (const edge of [0.965, 0.395]) { ctx.beginPath(); ctx.arc(0, 0, R * edge, 0, 7); ctx.stroke(); }

    const steps = Math.round(length * TURN / 3), gap = R * (START - END) / (length * TURN / 360);
    const widest = Math.min(gap * 0.8, R * 0.05);
    // Pieces that are equally loud are drawn together, which is many times faster.
    const LEVELS = 12, paths = Array.from({ length: LEVELS }, () => new Path2D());
    let before = null;
    for (let i = 0; i <= steps; i++) {
      const part = i / steps, needle = needleAt(turnForPart(part));
      const angle = needle.angle - part * length * TURN * rad;
      const point = [Math.cos(angle) * needle.radius * R, Math.sin(angle) * needle.radius * R];
      if (before) {
        const v = loud ? loud[Math.min(loud.length - 1, Math.floor(part * loud.length))] : 0.12;
        const path = paths[Math.min(LEVELS - 1, Math.floor(v * LEVELS))];
        path.moveTo(...before);
        path.lineTo(...point);
      }
      before = point;
    }
    paths.forEach((path, i) => {
      const v = (i + 0.5) / LEVELS, shade = Math.round(38 + v * 40);
      ctx.lineWidth = 1.2 + v ** 1.3 * widest;
      ctx.strokeStyle = `rgb(${shade} ${shade - 5} ${shade + 9})`;
      ctx.stroke(path);
    });
  }

  // ---- records in motion ----

  // `from` is where the record starts, as a box on screen. Without one it rises from below.
  async flyIn(art, from) {
    this.loaded = false;
    this.showPower(false);
    $("record").hidden = true;
    if (!calm) {
      const home = $("platter").getBoundingClientRect(), size = home.width * 0.92;
      const middle = [home.left + home.width / 2, home.top + home.height / 2];
      const start = from?.width ? { x: from.left + from.width / 2, y: from.top + from.height / 2, scale: from.width / size }
        : { x: middle[0], y: innerHeight + size / 2, scale: 0.6 };
      const flyer = document.createElement("div");
      flyer.className = "disc flying";
      flyer.style.cssText = `width:${size}px;left:${middle[0] - size / 2}px;top:${middle[1] - size / 2}px`;
      flyer.style.setProperty("--art", art);
      document.body.append(flyer);
      const dx = start.x - middle[0], dy = start.y - middle[1];
      await flyer.animate([
        { transform: `translate(${dx}px, ${dy}px) scale(${start.scale}) perspective(800px) rotateX(48deg) rotate(-240deg)` },
        { transform: `translate(${dx * 0.4}px, ${dy * 0.4 - 80}px) scale(${(start.scale + 1.25) / 2}) perspective(800px) rotateX(-25deg) rotateY(20deg) rotate(-90deg)`, offset: 0.55 },
        { transform: "none" },
      ], { duration: 480, easing: "cubic-bezier(.4, 0, .3, 1)" }).finished;
      requestAnimationFrame(() => flyer.remove());
    }
    this.pressGroove(null, 30);
    $("label").style.setProperty("--art", art);
    $("record").hidden = false;
    $("platter").classList.remove("land");
    $("platter").offsetWidth;       // so that the animation can run again
    $("platter").classList.add("land");
  }

  takeOff() {
    if (calm || $("record").hidden) return;
    const box = $("platter").getBoundingClientRect(), old = document.createElement("div"), size = box.width * 0.92;
    old.className = "disc flying";
    old.style.cssText = `width:${size}px;left:${box.left + box.width * 0.04}px;top:${box.top + box.height * 0.04}px`;
    old.style.setProperty("--art", $("label").style.getPropertyValue("--art"));
    document.body.append(old);
    old.animate({ transform: `translate(${innerWidth * 0.7}px, -60px) rotate(300deg)` }, { duration: 560, easing: "ease-in" })
      .finished.then(() => old.remove());
  }

  // ---- hands on ----

  // A hand on the record, from the mouse or from the camera. False if there's nothing to hold.
  grab() {
    if (!this.needleDown || !this.loaded || this.#hand) return false;
    this.#hand = { wasPlaying: this.player.playing };
    this.player.spin(0, true);
    return true;
  }
  scratch(speed) { if (this.#hand) this.player.spin(speed, true); }
  letGo() {
    const hand = this.#hand;
    if (!hand) return;
    clearTimeout(hand.still);
    this.#hand = null;
    this.press(hand.wasPlaying);
  }

  // Moves the volume fader by part of its length. Returns the new volume, 0..100.
  nudgeVolume(change) {
    this.#volume = Math.max(0, Math.min(100, (this.#volume ?? +$("volume").value) + change * 100));
    $("volume").value = this.#volume;
    $("volume").oninput();
    return Math.round(this.#volume);
  }

  #scratching() {
    const platter = $("platter");
    const angleOf = e => {
      const box = platter.getBoundingClientRect();
      return Math.atan2(e.clientY - box.top - box.height / 2, e.clientX - box.left - box.width / 2) / rad;
    };
    platter.onpointerdown = e => {
      if (!this.grab()) {
        if (this.loaded && !this.needleDown) this.press(true);
        return;
      }
      platter.setPointerCapture(e.pointerId);
      Object.assign(this.#hand, { angle: angleOf(e), time: e.timeStamp, down: e.timeStamp, moved: 0 });
    };
    platter.onpointermove = e => {
      const hand = this.#hand;
      if (!hand?.time) return;
      const angle = angleOf(e), moved = ((angle - hand.angle + 540) % 360) - 180, ms = e.timeStamp - hand.time;
      if (ms < 8) return;
      hand.moved += Math.abs(moved);
      this.player.spin(Math.max(-8, Math.min(8, moved / TURN / (ms / 1000))), true);
      hand.angle = angle;
      hand.time = e.timeStamp;
      clearTimeout(hand.still);
      hand.still = setTimeout(() => this.#hand && this.player.spin(0, true), 60);
    };
    platter.onpointerup = platter.onpointercancel = e => {
      const hand = this.#hand;
      // A quick press without turning is a click: stop or start.
      if (hand?.down && hand.moved < 4 && e.timeStamp - hand.down < 300) hand.wasPlaying = !hand.wasPlaying;
      this.letGo();
    };
    platter.onkeydown = e => {
      if (!this.loaded) return;
      if (e.key === "ArrowRight") this.player.seek(this.player.at + 3);
      else if (e.key === "ArrowLeft") this.player.seek(this.player.at - 3);
      else if (e.key === " " || e.key === "Enter") this.press(!this.player.playing);
      else return;
      e.preventDefault();
    };
    setInterval(() => {
      platter.setAttribute("aria-valuemax", Math.round(this.player.length));
      platter.setAttribute("aria-valuenow", Math.round(this.player.at));
    }, 1000);
  }

  // Pick up the needle, put it down anywhere on the song.
  #armDragging() {
    const grip = $("grip");
    let offset = 0;
    const angleOf = e => {
      const box = $("arm").getBoundingClientRect();
      return Math.atan2(e.clientY - box.top - box.height * PIVOT[1] / 100, e.clientX - box.left - box.width * PIVOT[0] / 100) / rad;
    };
    grip.onpointerdown = e => {
      if (!this.loaded) return;
      grip.setPointerCapture(e.pointerId);
      grip.classList.add("held");
      offset = this.#turn - angleOf(e);
      this.#held = this.#turn;
      this.#arm = "held";
      this.press(false);
    };
    grip.onpointermove = e => {
      if (this.#arm === "held") this.#held = Math.max(REST, Math.min(LAST, angleOf(e) + offset));
    };
    grip.onpointerup = grip.onpointercancel = () => {
      if (this.#arm !== "held") return;
      grip.classList.remove("held");
      const { radius } = needleAt(this.#held);
      if (radius > 1) return this.lift();          // put back beside the record
      this.#arm = "play";
      this.player.seek(Math.max(0, (START - radius) / (START - END)) * this.player.length);
      this.player.needle();
      this.press(true);
    };
  }
}
