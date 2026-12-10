// The Blender-built 3D example (examples/scene-3d/shop-floor) in a made-up
// project: it typechecks there everywhere; where Blender is installed,
// `scene assets` builds its set (without the bake, which takes minutes) and
// the scene loads it, finds its anchors, keeps the contract and draws the
// same frame three times. Without Blender those two tests are skipped.
// Small frames (480 x 270, 1x), so software WebGL is fast enough.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ProjectConfig } from "../core/project.ts";
import { findBlender, sceneAssets } from "../scripts/scene-assets.ts";
import { checkDeterminism } from "../scripts/video/frame-capture.ts";

const kitDir = path.resolve(import.meta.dirname, "..");
const EXAMPLE = path.join(kitDir, "examples", "scene-3d", "shop-floor");
const TSC = path.join(kitDir, "node_modules", "typescript", "bin", "tsc");
const VIEWPORT = { width: 480, height: 270 };
const SETTINGS = ["REC_ALLOW_SOFTWARE", "REC_VIDEO_FPS", "REC_FRAME_SCALE", "REC_FRAME_SS", "REC_PROJECT"] as const;
const saved = Object.fromEntries(SETTINGS.map((key) => [key, process.env[key]]));
const blender = findBlender();

let project: string;
let cfg: ProjectConfig;

before(() => {
  process.env.REC_ALLOW_SOFTWARE = "1";
  process.env.REC_VIDEO_FPS = "10";
  process.env.REC_FRAME_SCALE = "1";
  process.env.REC_FRAME_SS = "1";
  project = mkdtempSync(path.join(tmpdir(), "runcast-set-example-"));
  writeFileSync(
    path.join(project, "recording.config.ts"),
    `export default { dir: import.meta.dirname, name: "Demo", baseURL: "http://localhost" };\n`,
  );
  cpSync(path.join(kitDir, "templates", "project", "tsconfig.json.tmpl"), path.join(project, "tsconfig.json"));
  symlinkSync(kitDir, path.join(project, ".kit"), process.platform === "win32" ? "junction" : "dir");
  mkdirSync(path.join(project, "scenes"));
  cpSync(EXAMPLE, path.join(project, "scenes", "shop-floor"), { recursive: true });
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

test("the example ships no built assets", () => {
  assert.equal(existsSync(path.join(EXAMPLE, "assets")), false, "examples/scene-3d/shop-floor/assets/ must not be committed");
});

test("the example typechecks in a project", () => {
  const result = spawnSync(process.execPath, [TSC, "-p", project, "--noEmit"], { encoding: "utf-8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("scene assets builds the example's set with its anchors", { skip: !blender && "Blender is not installed" }, async () => {
  const assets = await sceneAssets(cfg, "shop-floor", { bake: false });
  const glb = readFileSync(path.join(assets, "set.glb"));
  const json = JSON.parse(glb.toString("utf-8", 20, 20 + glb.readUInt32LE(12))) as { nodes: Array<{ name?: string }> };
  const names = json.nodes.map((node) => node.name);
  for (const name of ["anchor_counter", "anchor_shelf", "static_room", "static_fittings"]) assert.ok(names.includes(name), name);
});

test("the example loads its set, keeps the contract and draws the same frame three times", { skip: !blender && "Blender is not installed" }, async () => {
  if (!existsSync(path.join(project, "scenes", "shop-floor", "assets", "set.glb"))) await sceneAssets(cfg, "shop-floor", { bake: false });
  const result = await checkDeterminism(cfg, "shop-floor", { viewport: VIEWPORT, allowSoftware: true });
  assert.equal(result.duration, 8500);
  assert.ok(result.identical, `frame ${result.at} differs (${result.renderer}): ${result.differences.join("; ")}`);
});
