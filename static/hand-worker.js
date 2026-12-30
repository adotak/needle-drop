// Follows your hand beside the page instead of in it, so that the page never has to wait.
// The model is Google's MediaPipe Hands. The browser downloads it once (about 13 MB).

// MediaPipe expects to live in a page. These are the few parts of one that it looks for.
let lost = false;                   // after sleep or a graphics crash the model goes blind
self.window = self;
self.HTMLVideoElement = self.HTMLImageElement = class {};
self.document = {
  createElement(tag) {
    if (tag === "canvas") {
      const canvas = new OffscreenCanvas(1, 1);
      canvas.addEventListener("webglcontextlost", () => { lost = true; });
      return canvas;
    }
    return { on: {}, setAttribute(name, value) { this[name] = value; }, addEventListener(name, run) { this.on[name] = run; } };
  },
  body: { appendChild(script) {
    try { importScripts(script.src); script.on.load?.(); } catch (e) { script.on.error?.(e); }
  } },
};
self.document.head = self.document.body;

let hands = null, hand = null;

onmessage = async ({ data }) => {
  try {
    if (data.from) {
      importScripts(data.from + "hands.js");
      hands = new self.Hands({ locateFile: file => data.from + file });
      hands.setOptions({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.6, minTrackingConfidence: 0.5 });
      hands.onResults(r => { hand = r.multiHandLandmarks?.[0]?.map(p => [p.x, p.y]) ?? null; });
      await hands.initialize();
      return postMessage({ ready: true });
    }
    if (data.lighter) return hands.setOptions({ modelComplexity: 0 });
    if (data.forget) { hand = null; return hands.reset(); }
    const before = performance.now();
    await hands.send({ image: data.image });
    data.image.close();
    if (lost) return postMessage({ failed: "The graphics card was reset", again: true });
    postMessage({ hand, took: performance.now() - before });
  } catch (e) { postMessage({ failed: String(e) }); }
};
