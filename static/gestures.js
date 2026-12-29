// Loads the hand tracker and feeds what it sees to the GestureReader.

import { GestureReader } from "/static/gesture-reader.js";

// Google's MediaPipe Hands. The browser downloads it once (about 13 MB) and keeps it.
const HANDS = "https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/";
const TOO_SLOW = 220;               // ms for one look, above which the page would stutter

const wait = ms => new Promise(done => setTimeout(done, ms));
let tracker = null;

function load() {
  tracker ??= (async () => {
    await new Promise((done, fail) => {
      const script = document.createElement("script");
      script.src = HANDS + "hands.js";
      script.crossOrigin = "anonymous";
      script.onload = done;
      script.onerror = () => fail(new Error("Couldn't download the hand tracker"));
      document.head.append(script);
    });
    const hands = new window.Hands({ locateFile: file => HANDS + file });
    hands.setOptions({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.6, minTrackingConfidence: 0.5 });
    await hands.initialize();
    return hands;
  })();
  tracker.catch(() => { tracker = null; });     // so that it can be tried again
  return tracker;
}

export class Gestures {
  points = null;                    // the hand on screen right now, 0..1 of the picture
  state = "off";                    // off, loading, on, slow or failed
  #run = 0;

  // onState is called when `state` changes. blocked() is true while hands should be ignored.
  constructor(on, onState, blocked) {
    this.reader = new GestureReader(on);
    this.onState = onState;
    this.blocked = blocked;
  }

  #set(state) { this.state = state; this.onState(state); }

  stop() {
    this.#run++;
    this.points = null;
    this.reader.reset();
    if (this.state !== "off") this.#set("off");
  }

  async start(video, mirrored) {
    const mine = ++this.#run, over = () => mine !== this.#run;
    this.#set("loading");
    let hands;
    try { hands = await load(); } catch (e) {
      console.error(e);
      if (!over()) this.#set("failed");
      return;
    }
    hands.reset();
    let hand = null;
    hands.onResults(r => { hand = r.multiHandLandmarks?.[0] ?? null; });

    const times = [];
    while (!over()) {
      if (document.hidden || video.readyState < 2) { await wait(200); continue; }
      const before = performance.now();
      try { await hands.send({ image: video }); } catch (e) {
        console.error(e);
        if (!over()) { this.stop(); this.#set("failed"); }
        return;
      }
      if (over()) return;
      const now = performance.now(), took = now - before;
      if (this.state === "loading") this.#set("on");
      else if (times.push(took) === 6) {        // the very first look is always slow
        times.sort((a, b) => a - b);
        if (times[3] > TOO_SLOW) { this.stop(); return this.#set("slow"); }
      }

      // On a laptop you face the camera, so the picture is shown as a mirror.
      this.points = hand?.map(p => [mirrored ? 1 - p.x : p.x, p.y]) ?? null;
      const wide = video.videoWidth / video.videoHeight;
      this.reader.update(this.points && !this.blocked() ? this.points.map(([x, y]) => [x * wide, y]) : null, now);
      await wait(Math.max(4, 33 - took));
    }
  }
}
