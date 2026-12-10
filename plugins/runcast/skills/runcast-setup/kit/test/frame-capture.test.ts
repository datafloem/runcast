// Output size, frame scale and the pure helpers of a frame-stepped capture;
// then a 3D scene captured frame by frame in a browser (software WebGL allowed).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { chromium } from "@playwright/test";
import { frameScale, outputSize } from "../core/format.ts";
import type { ProjectConfig } from "../core/project.ts";
import { captureChannel } from "../core/tab-capture.ts";
import {
  checkDeterminism,
  frameCaptureFiles,
  frameLead,
  frameTimes,
  gpuArgs,
  isSoftwareRenderer,
  openFrameScene,
  SOFTWARE_GPU_ARGS,
  videoFps,
  webglRenderer,
} from "../scripts/video/frame-capture.ts";
import { recordSceneCapture, sceneCaptureFresh } from "../scripts/video/scene-capture.ts";

const kitDir = path.resolve(import.meta.dirname, "..");
const fixtures = path.join(import.meta.dirname, "scene3d");
const SETTINGS = ["REC_ALLOW_SOFTWARE", "REC_FRAME_SCALE", "REC_FRAME_SS", "REC_VIDEO_FPS"] as const;
const saved = Object.fromEntries(SETTINGS.map((key) => [key, process.env[key]]));
let project: ProjectConfig;
let onSoftwareRenderer = false;

/** Frames in a video file, counted by decoding it. */
function probeFrames(file: string): number {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", file],
    { encoding: "utf-8" },
  );
  return Number(out.trim());
}

before(async () => {
  process.env.REC_ALLOW_SOFTWARE = "1";
  process.env.REC_FRAME_SCALE = "1";
  process.env.REC_FRAME_SS = "1";
  const dir = mkdtempSync(path.join(tmpdir(), "runcast-frames-"));
  writeFileSync(
    path.join(dir, "recording.config.ts"),
    `export default { dir: import.meta.dirname, name: "Demo", baseURL: "http://localhost" };\n`,
  );
  symlinkSync(kitDir, path.join(dir, ".kit"), process.platform === "win32" ? "junction" : "dir");
  mkdirSync(path.join(dir, "scenes"));
  cpSync(path.join(fixtures, "fixture"), path.join(dir, "scenes", "tiny"), { recursive: true });
  cpSync(path.join(fixtures, "fails-midway"), path.join(dir, "scenes", "fails-midway"), { recursive: true });
  for (const name of ["never-settles", "context-lost", "keeps-state"]) cpSync(path.join(fixtures, name), path.join(dir, "scenes", name), { recursive: true });
  project = { dir, name: "Demo", baseURL: "http://localhost" };
  // What WebGL runs on in a headless page with the capture's GPU flags, software not allowed.
  const browser = await chromium.launch({ channel: captureChannel(), headless: true, args: gpuArgs(process.platform, false) });
  try {
    onSoftwareRenderer = isSoftwareRenderer(await webglRenderer(await browser.newPage()));
  } finally {
    await browser.close();
  }
});
after(() => {
  for (const key of SETTINGS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  if (project) rmSync(project.dir, { recursive: true, force: true });
});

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
  assert.ok(!isSoftwareRenderer("none"));
  assert.ok(!isSoftwareRenderer("ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)"));
  assert.ok(gpuArgs("darwin", false).includes("--use-angle=metal"));
  assert.ok(!gpuArgs("linux", false).includes("--enable-unsafe-swiftshader"));
  assert.ok(gpuArgs("linux", true).includes("--enable-unsafe-swiftshader"));
});

test("the software fallback's flags give WebGL 2 in SwiftShader", async () => {
  const browser = await chromium.launch({ channel: captureChannel(), headless: true, args: [...SOFTWARE_GPU_ARGS] });
  try {
    const renderer = await webglRenderer(await browser.newPage());
    assert.match(renderer, /swiftshader/i);
  } finally {
    await browser.close();
  }
});

test("a frame that never draws fails, naming the frame, instead of waiting forever", async () => {
  // never-settles' seek stops answering past 500 ms, like a GPU that stopped.
  const scene = await openFrameScene(project, "never-settles", {
    viewport: { width: 320, height: 180 },
    scale: 1,
    ss: 1,
    headlines: false,
    allowSoftware: true,
    timeouts: { first: 20_000, frame: 1000 },
  });
  try {
    assert.equal((await scene.shot(0, { index: 0, count: 11 })).subarray(1, 4).toString(), "PNG");
    await assert.rejects(scene.shot(600, { index: 6, count: 11 }), {
      message:
        "Frame 7 of 11 (600 ms) did not draw within 1 s: the GPU stopped answering (did the computer sleep, or the GPU reset?), " +
        "or a texture or clip in the scene never loaded. Run it again.",
    });
  } finally {
    await scene.close();
  }
});

test("a lost WebGL context fails the capture instead of writing blank frames", async () => {
  // context-lost's update loses the context past 500 ms (as a GPU reset does).
  await assert.rejects(
    recordSceneCapture(project, "context-lost", { viewport: { width: 320, height: 180 }, scale: 1 }),
    /The GPU reset while drawing \(WebGL context lost\), so the frame would be blank/,
  );
  assert.ok(!existsSync(path.join(project.dir, ".captures", "scene-context-lost", "scene.json")));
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

test("the lead is a whole number of frames, and the files say so", () => {
  assert.deepEqual(frameLead(30), { frames: 12, ms: 400 });
  assert.equal(frameLead(24).frames, 10);
  assert.ok(Math.abs(frameLead(24).ms - 1250 / 3) < 1e-9);
  const lead = frameLead(24).ms;
  const { events, steps, info } = frameCaptureFiles({
    name: "journey", duration: 1000, beats: [{ id: "arrive", at: 0 }, { id: "settle", at: 500 }],
    viewport: { width: 320, height: 180 }, scale: 1, hash: "abc", leadMs: lead,
    frames: { fps: 24, ss: 1, draft: false, headlines: false, kit: "x", renderer: "gpu" },
  });
  assert.equal(info.startMs, lead);
  assert.equal(events.durationMs, 1000 + 2 * lead);
  assert.deepEqual(events.spans, [{ kind: "hold", from: lead, to: lead + 1000, outMs: 1000 }]);
  assert.deepEqual(steps.steps.map((s) => s.startMs), [417, 917]);
});

test("REC_VIDEO_FPS must be a number above 0", () => {
  const saved = process.env.REC_VIDEO_FPS;
  try {
    process.env.REC_VIDEO_FPS = "fast";
    assert.throws(() => videoFps(), /REC_VIDEO_FPS must be a number above 0 \(got "fast"\)/);
    process.env.REC_VIDEO_FPS = "0";
    assert.throws(() => videoFps(), /REC_VIDEO_FPS/);
    delete process.env.REC_VIDEO_FPS;
    assert.equal(videoFps(), 30);
  } finally {
    if (saved === undefined) delete process.env.REC_VIDEO_FPS;
    else process.env.REC_VIDEO_FPS = saved;
  }
});

test("a seek scene is captured frame by frame into the usual files", async () => {
  process.env.REC_VIDEO_FPS = "10";
  const info = await recordSceneCapture(project, "tiny", { viewport: { width: 320, height: 180 }, scale: 1.5, format: "landscape" });
  const root = path.join(project.dir, ".captures", "scene-tiny");
  assert.equal(info.frames?.fps, 10);
  assert.ok(existsSync(path.join(root, "capture", "screen.mp4")));
  assert.equal(probeFrames(path.join(root, "capture", "screen.mp4")), 11 + 2 * 4); // frames + two leads at 10 fps
  assert.ok(sceneCaptureFresh(project.dir, "tiny", { width: 320, height: 180 }, 1.5));
  process.env.REC_VIDEO_FPS = "30";
  assert.ok(!sceneCaptureFresh(project.dir, "tiny", { width: 320, height: 180 }, 1.5)); // another frame rate
});

test("at 24 fps the scene starts on the frame the capture files name", async () => {
  process.env.REC_VIDEO_FPS = "24";
  const info = await recordSceneCapture(project, "tiny", { viewport: { width: 320, height: 180 }, scale: 1 });
  const capture = path.join(project.dir, ".captures", "scene-tiny", "capture");
  const events = JSON.parse(readFileSync(path.join(capture, "events.json"), "utf-8")) as { durationMs: number };
  const frames = probeFrames(path.join(capture, "screen.mp4"));
  assert.equal(frames, 25 + 2 * 10); // 0..1000 ms at 24 fps, and two leads of 10 frames
  assert.ok(Math.abs(info.startMs - (10 * 1000) / 24) < 1e-6); // the 11th frame: 416.67 ms
  assert.ok(Math.abs(events.durationMs - ((frames - 1) * 1000) / 24) < 1e-6); // the last frame's time
});

test("a draft capture is never fresh", () => {
  // Reuses the 24 fps capture of "tiny" above: the same file marked as a draft.
  const view = { width: 320, height: 180 };
  const file = path.join(project.dir, ".captures", "scene-tiny", "scene.json");
  const original = readFileSync(file, "utf-8");
  assert.ok(sceneCaptureFresh(project.dir, "tiny", view, 1), "the full capture is fresh");
  const info = JSON.parse(original) as { frames: { draft: boolean } };
  info.frames.draft = true;
  writeFileSync(file, JSON.stringify(info));
  try {
    assert.ok(!sceneCaptureFresh(project.dir, "tiny", view, 1));
  } finally {
    writeFileSync(file, original);
  }
});

// Read in before(), so the skip is decided in the test (a skip option is read when the file loads).
test("software WebGL fails without the flag and names it", async (t) => {
  if (!onSoftwareRenderer) return t.skip("WebGL runs on the GPU here");
  delete process.env.REC_ALLOW_SOFTWARE;
  try {
    await assert.rejects(recordSceneCapture(project, "tiny", { viewport: { width: 320, height: 180 }, scale: 1 }), /--allow-software/);
  } finally {
    process.env.REC_ALLOW_SOFTWARE = "1";
  }
});

test("a failed capture leaves nothing that looks fresh", async () => {
  // the "fails-midway" fixture's seek throws past half its duration
  await assert.rejects(
    recordSceneCapture(project, "fails-midway", { viewport: { width: 320, height: 180 }, scale: 1 }),
    /This scene fails past half its duration/,
  );
  assert.ok(!existsSync(path.join(project.dir, ".captures", "scene-fails-midway", "scene.json")));
});

test("the same frame is drawn three times identically", async () => {
  const result = await checkDeterminism(project, "tiny", { viewport: { width: 320, height: 180 }, allowSoftware: true });
  assert.ok(result.identical, `frame ${result.at} differs (${result.renderer}): ${result.differences.join("; ")}`);
});

test("a scene that keeps state between seeks is caught, with how its draws differ", async () => {
  // keeps-state turns its block a little further on every draw, whatever t is.
  const result = await checkDeterminism(project, "keeps-state", { viewport: { width: 320, height: 180 }, allowSoftware: true });
  assert.equal(result.identical, false);
  assert.equal(result.differences.length, 2);
  assert.match(
    result.differences[0]!,
    /^the 1st and 3rd draws differ in \d+ of 57600 pixels \([\d.]+ %\), by at most \d+\/255, within x \d+–\d+, y \d+–\d+$/,
  );
  assert.match(result.differences[1]!, /^the 3rd and 5th draws differ in /);
});
