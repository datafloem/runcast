// Output size, frame scale and the pure helpers of a frame-stepped capture.
import assert from "node:assert/strict";
import { test } from "node:test";
import { frameScale, outputSize } from "../core/format.ts";
import { frameCaptureFiles, frameTimes, gpuArgs, isSoftwareRenderer } from "../scripts/video/frame-capture.ts";

test("frames are made at the output size, never below the page", () => {
  assert.deepEqual(outputSize("vertical"), { width: 1080, height: 1920 });
  assert.deepEqual(outputSize("landscape"), { width: 1920, height: 1080 });
  assert.equal(frameScale("vertical", { width: 540, height: 960 }), 2);
  assert.equal(frameScale("landscape", { width: 1920, height: 1080 }), 1);
  assert.equal(frameScale("landscape", { width: 1280, height: 720 }), 1.5);
  assert.equal(frameScale("vertical-crop", { width: 1920, height: 1080 }), 1);
  assert.equal(frameScale("vertical-fit", { width: 1920, height: 1080 }), 1);
});

test("software WebGL is recognised and allowed only on request", () => {
  assert.ok(isSoftwareRenderer("ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)"));
  assert.ok(isSoftwareRenderer("llvmpipe (LLVM 17.0.6, 256 bits)"));
  assert.ok(!isSoftwareRenderer("ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)"));
  assert.ok(gpuArgs("darwin", false).includes("--use-angle=metal"));
  assert.ok(!gpuArgs("linux", false).includes("--enable-unsafe-swiftshader"));
  assert.ok(gpuArgs("linux", true).includes("--enable-unsafe-swiftshader"));
});

test("frame times cover the scene and end on its last instant", () => {
  assert.deepEqual(frameTimes(100, 30), [0, 1000 / 30, 2000 / 30, 100]);
  assert.equal(frameTimes(8000, 60).length, 481);
});

test("a frame capture writes what the renderer reads for a scene", () => {
  const { events, steps, info } = frameCaptureFiles({
    name: "journey", duration: 8000, beats: [{ id: "counter", at: 0 }, { id: "shelf", at: 5000 }],
    viewport: { width: 540, height: 960 }, scale: 2, format: "vertical", hash: "abc",
    frames: { fps: 60, ss: 2, draft: false, headlines: false, kit: "0.4.0-x", renderer: "gpu" },
  });
  assert.deepEqual(events.video, { file: "screen.mp4", startMs: 0, width: 1080, height: 1920 });
  assert.equal(events.durationMs, 8800);
  assert.deepEqual(events.spans, [{ kind: "hold", from: 400, to: 8400, outMs: 8000 }]);
  assert.deepEqual(steps.steps.map((s) => [s.id, s.startMs]), [["counter", 400], ["shelf", 5400]]);
  assert.equal(info.startMs, 400);
  assert.equal(info.frames?.fps, 60);
});
