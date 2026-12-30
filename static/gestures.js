// Runs the hand tracker (hand-worker.js) and feeds what it sees to the GestureReader.

import { GestureReader } from "/static/gesture-reader.js";

const HANDS = "https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/";
const TOO_SLOW = 130;               // ms for one look, above which gestures can't be told apart
const WIDE = 480;                   // the tracker shrinks pictures anyway, so send a small one

const wait = ms => new Promise(done => setTimeout(done, ms));
let worker = null, answered = null;

// Sends the worker something and waits for what it says.
function ask(message, give = []) {
  return new Promise((done, fail) => {
    answered = answer => answer.failed ? fail(Object.assign(new Error(answer.failed), answer)) : done(answer);
    worker.postMessage(message, give);
  });
}

function stopWorker() {
  worker?.terminate();
  worker = null;
}

async function startWorker() {
  if (worker) return worker.postMessage({ forget: true });
  worker = new Worker("/static/hand-worker.js");
  worker.onmessage = ({ data }) => answered?.(data);
  worker.onerror = e => answered?.({ failed: e.message });
  await ask({ from: HANDS });
}

export class Gestures {
  points = null;                    // the hand on screen right now, 0..1 of the picture
  state = "off";                    // off, loading, on, slow or failed
  #run = 0; #light = false; #turn = Promise.resolve();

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

  start(video, mirrored) {
    const mine = ++this.#run;
    this.#set("loading");
    // One at a time: an older run may still be waiting for its last answer.
    this.#turn = this.#turn.then(() => this.#follow(video, mirrored, () => mine !== this.#run)).catch(e => {
      console.error(e);
      stopWorker();                 // a broken one stays broken, so the next start makes a new one
      this.#light = false;
      if (mine !== this.#run) return;
      if (e.again) return this.start(video, mirrored);
      this.stop();
      this.#set("failed");
    });
  }

  async #follow(video, mirrored, over) {
    if (over()) return;
    await startWorker();
    const times = [];
    while (!over()) {
      if (document.hidden || video.readyState < 2) {
        if (this.points || this.reader.pose) { this.points = null; this.reader.reset(); }   // let go of everything
        await wait(200);
        continue;
      }
      const wide = video.videoWidth / video.videoHeight;
      const image = await createImageBitmap(video, { resizeWidth: WIDE, resizeHeight: Math.round(WIDE / wide) });
      const seen = performance.now(), { hand, took } = await ask({ image }, [image]);
      if (over()) return;
      if (this.state === "loading") this.#set("on");
      else if (times.push(took) === 6) {        // the very first look is always slow
        times.sort((a, b) => a - b);
        if (times[3] > TOO_SLOW) {
          if (this.#light) { this.stop(); return this.#set("slow"); }
          this.#light = true;                   // try again with the smaller, less exact model
          times.length = 0;
          worker.postMessage({ lighter: true });
          continue;
        }
      }
      // On a laptop you face the camera, so the picture is shown as a mirror.
      this.points = hand?.map(([x, y]) => [mirrored ? 1 - x : x, y]) ?? null;
      this.reader.update(this.points && !this.blocked() ? this.points.map(([x, y]) => [x * wide, y]) : null, seen);
      await wait(Math.max(4, 33 - took));
    }
  }
}
