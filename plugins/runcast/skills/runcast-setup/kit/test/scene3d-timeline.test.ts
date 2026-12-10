// The 3D scene runtime's camera timeline and seeded random (pure: no three.js).
import assert from "node:assert/strict";
import { test } from "node:test";
import { beatProblems, cameraAt, span, worldProblem, type CameraKey, type Vec3 } from "../core/scene3d/timeline.ts";
import { mulberry32 } from "../core/scene3d/rng.ts";

const KEYS: Array<CameraKey> = [
  { t: 0, pos: [6, 3, 10], look: [0, 1, 0], fov: 40, hold: true },
  { t: 2500, pos: [3, 2.2, 6], look: [0, 1, 0], fov: 38 },
  { t: 5000, pos: [0, 1.8, 4], look: [0, 1.2, 0], fov: 36, hold: true },
  { t: 8000, pos: [-2, 2, 4.5], look: [0, 1.2, -1], fov: 40, hold: true },
];
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test("the camera path is continuous at 30 fps", () => {
  let worst = 0;
  for (let f = 1; f <= 240; f++) worst = Math.max(worst, dist(cameraAt(KEYS, (f * 1000) / 30).pos, cameraAt(KEYS, ((f - 1) * 1000) / 30).pos));
  assert.ok(worst < 0.5, `largest step ${worst.toFixed(3)} m per frame`);
});

test("the camera stands still at a hold and passes through every key", () => {
  for (const key of KEYS) {
    assert.ok(dist(cameraAt(KEYS, key.t).pos, key.pos) < 1e-9);
    if (key.hold) assert.ok(dist(cameraAt(KEYS, key.t).pos, cameraAt(KEYS, key.t + 1).pos) < 1e-3);
  }
});

test("cameraAt is a pure function of t", () => {
  assert.deepEqual(cameraAt(KEYS, 3210), cameraAt(KEYS, 3210));
  assert.equal(cameraAt(KEYS, 0).focus, dist(KEYS[0]!.pos, KEYS[0]!.look));
  assert.deepEqual(cameraAt(KEYS, -50), cameraAt(KEYS, 0));
  assert.deepEqual(cameraAt(KEYS, 9000), cameraAt(KEYS, 8000));
});

test("beatProblems names a beat that does not end on a hold", () => {
  const beats = [{ id: "counter", at: 0 }, { id: "travel", at: 2500 }, { id: "shelf", at: 5000 }];
  assert.deepEqual(beatProblems([{ id: "counter", at: 0 }, { id: "shelf", at: 5000 }], KEYS, 8000), []);
  assert.match(beatProblems(beats, KEYS, 8000).join(" "), /beat "counter" does not end on a camera hold \(at 2500 ms\)/);
  assert.match(beatProblems(beats, KEYS.slice(0, 3), 8000).join(" "), /reach the scene's end/);
});

test("mulberry32 repeats for a seed and differs between seeds", () => {
  const a = mulberry32(7), b = mulberry32(7), c = mulberry32(8);
  const seq = Array.from({ length: 5 }, () => a());
  assert.deepEqual(Array.from({ length: 5 }, () => b()), seq);
  assert.notDeepEqual(Array.from({ length: 5 }, () => c()), seq);
  assert.ok(seq.every((v) => v >= 0 && v < 1));
});

test("span settles a zero-length range instead of returning NaN", () => {
  assert.equal(span(99, 100, 100), 0);
  assert.equal(span(100, 100, 100), 1);
  assert.equal(span(101, 100, 100), 1);
  assert.equal(span(150, 100, 200), 0.5);
});

test("worldProblem names a world the build did not read", () => {
  assert.equal(worldProblem(undefined, null), null);
  assert.equal(worldProblem("office", "office"), null);
  assert.match(worldProblem("office", null)!, /string literal like world: "office" \(scene.ts names "office", the build found "none"\)/);
  assert.match(worldProblem("shop", "office")!, /the build found "office"/);
});
