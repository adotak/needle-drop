// Run with: node --test tests/gestures.test.mjs
// hands.json holds hand points that MediaPipe found in its own sample photos.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { GestureReader, palmSize, poseOf } from "../static/gesture-reader.js";

const HANDS = JSON.parse(readFileSync(new URL("hands.json", import.meta.url)));
const FRAME = 40;       // ms, 25 looks a second

function stage() {
  const log = [], add = name => (...args) => log.push(args.length ? [name, args[0]] : name);
  const names = ["next", "previous", "toggle", "surprise", "encore", "scratch", "volume", "muffle"];
  const reader = new GestureReader(Object.fromEntries(names.map(n => [n, add(n)])));
  let now = 1000, x = 0, y = 0, seed = 1;
  const shake = () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 0.004; };
  return {
    log,
    // Hold a shape for some time while moving it `dx`, `dy` palms.
    show(name, ms, dx = 0, dy = 0) {
      const size = palmSize(HANDS[name]), steps = Math.round(ms / FRAME);
      for (let i = 0; i < steps; i++) {
        x += dx * size / steps;
        y += dy * size / steps;
        reader.update(HANDS[name].map(p => [p[0] + x + shake(), p[1] + y + shake()]), now += FRAME);
      }
      return this;
    },
    gone(ms) { for (let t = 0; t < ms; t += FRAME) reader.update(null, now += FRAME); return this; },
  };
}
const count = (log, name) => log.filter(e => e === name || e[0] === name).length;

test("knows each shape", () => {
  for (const name of ["palm", "fist", "point", "horns", "peace", "pinch"]) assert.equal(poseOf(HANDS[name]), name);
  assert.equal(poseOf(HANDS.thumbsUp), "other");
});

test("a swipe changes the song once, and bringing the hand back doesn't undo it", () => {
  const s = stage().show("palm", 300).show("palm", 280, 3).show("palm", 400, -3).show("palm", 500);
  assert.deepEqual(s.log, ["next"]);
  s.show("palm", 280, -3);
  assert.deepEqual(s.log, ["next", "previous"]);
});

test("a swipe survives the tracker losing the hand for a moment", () => {
  assert.deepEqual(stage().show("palm", 200).show("palm", 120, 1.2).gone(80).show("palm", 120, 1.2).log, ["next"]);
});

test("drifting slowly or moving up and down isn't a swipe", () => {
  assert.equal(count(stage().show("palm", 2000, 3).log, "next"), 0);
  assert.equal(count(stage().show("palm", 300, 0.5, 3).log, "next"), 0);
});

test("an open hand held still stops or starts, once", () => {
  assert.deepEqual(stage().show("palm", 600).log, []);
  assert.deepEqual(stage().show("palm", 4000).log, ["toggle"]);
  assert.deepEqual(stage().show("palm", 1500).show("fist", 300).show("palm", 1500).log.filter(e => e === "toggle").length, 2);
});

test("peace and horns", () => {
  assert.deepEqual(stage().show("peace", 3000).log, ["surprise"]);
  assert.deepEqual(stage().show("horns", 3000).log, ["encore"]);
});

test("a fist muffles until it opens or leaves", () => {
  assert.deepEqual(stage().show("fist", 1000).show("palm", 300).log, [["muffle", true], ["muffle", false]]);
  assert.deepEqual(stage().show("fist", 1000).gone(500).log, [["muffle", true], ["muffle", false]]);
});

test("pointing and raising the hand turns the volume up", () => {
  const change = s => s.log.filter(e => e[0] === "volume").reduce((sum, e) => sum + e[1], 0);
  const up = change(stage().show("point", 200).show("point", 800, 0, -2));
  assert.ok(up > 0.45 && up < 0.8, `went up by ${up}`);
  assert.ok(change(stage().show("point", 200).show("point", 800, 0, 2)) < -0.45);
  assert.ok(Math.abs(change(stage().show("point", 3000))) < 0.05);
});

test("a pinch holds the record, moves it both ways and lets go", () => {
  const s = stage().show("pinch", 400);
  assert.deepEqual([...new Set(s.log.map(e => e[1]))], [0]);
  s.show("pinch", 400, 2.4);
  assert.ok(s.log.at(-1)[1] > 1, `speed ${s.log.at(-1)[1]}`);
  s.show("pinch", 400, -2.4);
  assert.ok(s.log.at(-1)[1] < -1, `speed ${s.log.at(-1)[1]}`);
  s.show("palm", 200);
  assert.deepEqual(s.log.at(-1), ["scratch", null]);
});
