import assert from "node:assert/strict";
import test from "node:test";
import { createCanvas } from "@napi-rs/canvas";
import { describeDiff, frameDiff } from "../scripts/video/frame-diff.ts";

/** A 40x20 PNG filled with grey, with optional rectangles of other colours. */
function png(rects: Array<{ x: number; y: number; w: number; h: number; colour: string }> = []): Buffer {
  const canvas = createCanvas(40, 20);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "rgb(100, 100, 100)";
  ctx.fillRect(0, 0, 40, 20);
  for (const r of rects) {
    ctx.fillStyle = r.colour;
    ctx.fillRect(r.x, r.y, r.w, r.h);
  }
  return canvas.toBuffer("image/png");
}

test("frameDiff finds no difference between equal frames", async () => {
  const diff = await frameDiff(png(), png());
  assert.deepEqual(diff, { pixels: 0, total: 800, max: 0, box: null });
});

test("frameDiff counts the pixels that differ, the largest channel difference and where", async () => {
  const diff = await frameDiff(png(), png([{ x: 5, y: 2, w: 3, h: 4, colour: "rgb(103, 100, 100)" }]));
  assert.deepEqual(diff, { pixels: 12, total: 800, max: 3, box: { x: 5, y: 2, width: 3, height: 4 } });
});

test("frameDiff refuses frames of different sizes", async () => {
  const canvas = createCanvas(10, 10);
  await assert.rejects(frameDiff(png(), canvas.toBuffer("image/png")), /different sizes/);
});

test("describeDiff names the draws, the share of pixels and the largest difference", () => {
  assert.equal(
    describeDiff("1st", "3rd", { pixels: 12, total: 800, max: 3, box: { x: 5, y: 2, width: 3, height: 4 } }),
    "the 1st and 3rd draws differ in 12 of 800 pixels (1.5 %), by at most 3/255, within x 5–7, y 2–5",
  );
  assert.equal(describeDiff("3rd", "5th", { pixels: 0, total: 800, max: 0, box: null }), "the 3rd and 5th draws are identical");
});
