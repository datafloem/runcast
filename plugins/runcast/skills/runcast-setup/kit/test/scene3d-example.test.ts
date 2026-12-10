// The code-only 3D example (examples/scene-3d/order-journey) in a made-up
// project: it typechecks there, keeps the scene contract, draws the same
// frame three times and renders into a take between two stretches of app.
// Small frames (480 x 270, 1x, 10 fps), so software WebGL is fast enough.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ProjectConfig } from "../core/project.ts";
import { checkDeterminism } from "../scripts/video/frame-capture.ts";

const kitDir = path.resolve(import.meta.dirname, "..");
const EXAMPLE = path.join(kitDir, "examples", "scene-3d", "order-journey");
const TSC = path.join(kitDir, "node_modules", "typescript", "bin", "tsc");
const VIEWPORT = { width: 480, height: 270 };
const SETTINGS = ["REC_ALLOW_SOFTWARE", "REC_VIDEO_FPS", "REC_FRAME_SCALE", "REC_FRAME_SS", "REC_PROJECT"] as const;
const saved = Object.fromEntries(SETTINGS.map((key) => [key, process.env[key]]));

let project: string;
let cfg: ProjectConfig;

before(() => {
  process.env.REC_ALLOW_SOFTWARE = "1";
  process.env.REC_VIDEO_FPS = "10";
  process.env.REC_FRAME_SCALE = "1";
  process.env.REC_FRAME_SS = "1";
  project = mkdtempSync(path.join(tmpdir(), "runcast-example-"));
  writeFileSync(
    path.join(project, "recording.config.ts"),
    `export default { dir: import.meta.dirname, name: "Demo", baseURL: "http://localhost" };\n`,
  );
  // As setup writes it: the template has no placeholders.
  cpSync(path.join(kitDir, "templates", "project", "tsconfig.json.tmpl"), path.join(project, "tsconfig.json"));
  symlinkSync(kitDir, path.join(project, ".kit"), process.platform === "win32" ? "junction" : "dir");
  mkdirSync(path.join(project, "scenes"));
  cpSync(EXAMPLE, path.join(project, "scenes", "order-journey"), { recursive: true });
  cfg = { dir: project, name: "Demo", baseURL: "http://localhost" };
  process.env.REC_PROJECT = project;
});
after(() => {
  for (const key of SETTINGS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  if (project) rmSync(project, { recursive: true, force: true });
});

test("the example typechecks in a project", () => {
  const result = spawnSync(process.execPath, [TSC, "-p", project, "--noEmit"], { encoding: "utf-8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("the example keeps the contract and draws the same frame three times", async () => {
  const result = await checkDeterminism(cfg, "order-journey", { viewport: VIEWPORT, allowSoftware: true });
  assert.equal(result.duration, 8000);
  assert.ok(result.identical, `frame ${result.at} differs (${result.renderer}): ${result.differences.join("; ")}`);
});

/** A take of 10 s: app (red) for 1 s, the scene's placeholder for 8 s, app again for 1 s. */
function takeWithExample(): string {
  const root = path.join(project, ".captures", "opening");
  const dir = path.join(root, "capture");
  mkdirSync(dir, { recursive: true });
  execFileSync("ffmpeg", [
    "-v", "error", "-y", "-f", "lavfi", "-i", `color=c=red:s=${VIEWPORT.width}x${VIEWPORT.height}:d=10:r=30`,
    "-pix_fmt", "yuv420p", path.join(dir, "screen.mp4"),
  ]);
  const beats = [
    { id: "counter", at: 0 },
    { id: "travel", at: 2500 },
    { id: "shelf", at: 6000 },
  ];
  writeFileSync(
    path.join(dir, "events.json"),
    JSON.stringify({
      scenario: "opening",
      viewport: VIEWPORT,
      scale: 1,
      durationMs: 10000,
      video: { file: "screen.mp4", startMs: 0, ...VIEWPORT },
      pointer: [],
      focus: [],
      navigations: [],
      spans: [{ from: 1000, to: 9000, kind: "scene", outMs: 8000, scene: "order-journey", in: "cut", out: "cut" }],
      scenes: [
        { t: 1000, name: "order-journey", duration: 8000, beats, in: "cut", out: "cut", hash: "recorded", step: "s", title: "Order journey" },
      ],
    }),
  );
  writeFileSync(
    path.join(root, "steps.json"),
    JSON.stringify({
      scenario: "opening",
      steps: [
        { id: "login", seconds: 0, startMs: 0, title: "1. Login" },
        { id: "s", seconds: 1, startMs: 995, title: "2. Order journey" },
        ...beats.map((b) => ({ id: `s.${b.id}`, seconds: 1 + b.at / 1000, startMs: 1000 + b.at, title: `Order journey › ${b.id}` })),
        { id: "home", seconds: 9, startMs: 9000, title: "3. Home" },
      ],
    }),
  );
  return dir;
}

const lengthOf = (video: string) =>
  Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", video], { encoding: "utf-8" }));

test("the example renders into a video between two app frames", async () => {
  const { render } = (await import("../scripts/video/render.ts")) as unknown as {
    render: (dir: string, options?: Record<string, unknown>) => Promise<string>;
  };
  const video = await render(takeWithExample(), { draft: true });
  assert.ok(existsSync(video));
  assert.ok(lengthOf(video) > 8, `length ${lengthOf(video)}`);
  const info = JSON.parse(readFileSync(path.join(project, ".captures", "scene-order-journey", "scene.json"), "utf-8")) as {
    duration: number;
    beats: Array<{ id: string }>;
  };
  assert.equal(info.duration, 8000);
  assert.deepEqual(info.beats.map((b) => b.id), ["counter", "travel", "shelf"]);
});
