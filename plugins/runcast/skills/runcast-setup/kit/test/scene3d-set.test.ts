// Baked sets in a 3D scene: a glb (made in the page with three's
// GLTFExporter) lit by its lightmaps on UV1, the right way up and as bright
// as the bake, with its anchors; a lightmap for a node the set lacks, a glb
// that needs an outside file and a missing set.glb are named. loadSet reads
// the world's assets when the scene names a world, else the scene's own.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { createCanvas } from "@napi-rs/canvas";
import type { Browser, Page } from "@playwright/test";
import type { ProjectConfig } from "../core/project.ts";
import { buildScene } from "../core/scene3d-build.ts";
import { launchWebGL } from "../scripts/video/frame-capture.ts";

const kitDir = path.resolve(import.meta.dirname, "..");
const fixtures = path.join(import.meta.dirname, "scene3d");
const SETTINGS = ["REC_ALLOW_SOFTWARE", "REC_FRAME_SCALE", "REC_FRAME_SS"] as const;
const saved = Object.fromEntries(SETTINGS.map((key) => [key, process.env[key]]));
const viewport = { width: 320, height: 180 };
let cfg: ProjectConfig;
let browser: Browser | undefined;
let page: Page;
let worldPage: Page;

/** A page of the built scene, after its first frame (build() has run and set window.__set). */
async function open(name: string): Promise<Page> {
  await buildScene(cfg.dir, name);
  browser ??= (await launchWebGL(true)).browser;
  const opened = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await opened.route(/^(https?|wss?):/i, (route) => route.abort());
  await opened.goto(`${pathToFileURL(path.join(cfg.dir, "scenes", name, "index.html")).href}?record&ss=1`);
  await opened.evaluate(() => (window as any).runcastScene.seek(0));
  return opened;
}

before(async () => {
  process.env.REC_ALLOW_SOFTWARE = "1";
  process.env.REC_FRAME_SCALE = "1";
  process.env.REC_FRAME_SS = "1";
  const dir = mkdtempSync(path.join(tmpdir(), "runcast-set-"));
  writeFileSync(
    path.join(dir, "recording.config.ts"),
    `export default { dir: import.meta.dirname, name: "Demo", baseURL: "http://localhost" };\n`,
  );
  symlinkSync(kitDir, path.join(dir, ".kit"), process.platform === "win32" ? "junction" : "dir");
  mkdirSync(path.join(dir, "scenes"));
  cpSync(path.join(fixtures, "set-fixture"), path.join(dir, "scenes", "set"), { recursive: true });
  cpSync(path.join(fixtures, "set-world"), path.join(dir, "scenes", "set-world"), { recursive: true });
  cfg = { dir, name: "Demo", baseURL: "http://localhost" };
  page = await open("set");

  // The world "depot" gets the set as `scene assets` writes it: set.glb, lightmaps.json and
  // lightmaps/floor.png (top left quarter lit, stored as sRGB 137 = irradiance 1 / 4). The
  // scene set-world also gets a set.glb of its own, without lightmaps.
  const glb = Buffer.from(await page.evaluate(async () => (window as any).__set.base64(await (window as any).__set.makeGlb())), "base64");
  const assets = path.join(dir, "worlds", "depot", "assets");
  mkdirSync(path.join(assets, "lightmaps"), { recursive: true });
  writeFileSync(path.join(assets, "set.glb"), glb);
  writeFileSync(path.join(assets, "lightmaps.json"), `${JSON.stringify({ floor: "floor.png" })}\n`);
  const canvas = createCanvas(4, 4);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, 4, 4);
  ctx.fillStyle = "rgb(137, 137, 137)";
  ctx.fillRect(0, 0, 2, 2);
  writeFileSync(path.join(assets, "lightmaps", "floor.png"), canvas.toBuffer("image/png"));
  mkdirSync(path.join(dir, "scenes", "set-world", "assets"));
  writeFileSync(path.join(dir, "scenes", "set-world", "assets", "set.glb"), glb);
  worldPage = await open("set-world");
});
after(async () => {
  await browser?.close();
  for (const key of SETTINGS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  if (cfg) rmSync(cfg.dir, { recursive: true, force: true });
});

/** In the page: parses the fixture's glb with a lightmap on `floor`, and reports what the loader made of it. */
async function runParseSetFixture() {
  const probe = (window as any).__set;
  const set = await probe.parseSet(await probe.makeGlb(), { floor: await probe.lightmap() });
  const floor = set.nodes.floor;
  const meshes: Array<any> = [];
  floor.traverse((o: any) => o.isMesh && meshes.push(o));
  const material = floor.material;
  return {
    channel: material.lightMap.channel,
    intensity: material.lightMapIntensity,
    anchor: set.anchors.counter.toArray(),
    anchors: Object.keys(set.anchors),
    flipY: material.lightMap.flipY,
    colorSpace: material.lightMap.colorSpace,
    envMapIntensity: material.envMapIntensity,
    meshes: meshes.map((mesh) => mesh.material.lightMap === material.lightMap),
    boxLightMap: set.nodes.box.material.lightMap,
    boxEnvMapIntensity: set.nodes.box.material.envMapIntensity,
    rootIsGroup: set.root.isGroup === true,
    quadrants: probe.quadrants(set.root),
  };
}

test("a baked set is lit by its lightmaps and gives its anchors", async () => {
  const result = await page.evaluate(runParseSetFixture);
  assert.equal(result.channel, 1);
  assert.ok(Math.abs(result.intensity - 4 * Math.PI) < 1e-9);
  assert.deepEqual(result.anchor, [1, 0, -2]);
  assert.deepEqual(result.anchors, ["counter"]);
  assert.equal(result.flipY, false);
  assert.equal(result.colorSpace, "srgb");
  assert.equal(result.envMapIntensity, 0.05);
  assert.equal(result.rootIsGroup, true);
  // Every mesh under the node (floor and its child floor_edge) takes the lightmap; box, which
  // shared floor's material in the glb, keeps its own unlit material.
  assert.deepEqual(result.meshes, [true, true]);
  assert.equal(result.boxLightMap, null);
  assert.equal(result.boxEnvMapIntensity, 1);
});

test("a lightmap lights its texels' place on the surface, as bright as the bake", async () => {
  const { quadrants: q } = await page.evaluate(runParseSetFixture);
  // The top left quarter of the lightmap lights the top left quarter of the floor, with the
  // light it stores (irradiance 1 = an ambient light of pi); the other quarters stay dark.
  assert.ok(q.lit > 60, `the reference is too dark to compare: ${JSON.stringify(q)}`);
  assert.ok(Math.abs(q.tl - q.lit) <= 3, `the lit quarter is not as bright as the bake: ${JSON.stringify(q)}`);
  assert.ok(q.tr < 4 && q.bl < 4 && q.br < 4, `the lightmap is flipped or mirrored: ${JSON.stringify(q)}`);
});

test("a lightmap for a missing node is named", async () => {
  const message = await page.evaluate(async () => {
    const probe = (window as any).__set;
    try {
      await probe.parseSet(await probe.makeGlb(), { floor: await probe.lightmap(), wall: await probe.lightmap() });
      return "";
    } catch (error) {
      return (error as Error).message;
    }
  });
  assert.equal(message, "lightmaps.json names wall, which set.glb does not have.");
});

test("a glb that needs an outside file is refused, and nothing is fetched", async () => {
  const requests: Array<string> = [];
  page.on("request", (request) => requests.push(request.url()));
  const message = await page.evaluate(async () => {
    const probe = (window as any).__set;
    try {
      await probe.parseSet(probe.externalGlb(), {});
      return "";
    } catch (error) {
      return (error as Error).message;
    }
  });
  assert.match(message, /^set\.glb needs an outside file, set\.bin:/);
  assert.deepEqual(requests, []);
});

test("a compressed glb is refused with how to export it", async () => {
  const message = await page.evaluate(async () => {
    const probe = (window as any).__set;
    try {
      await probe.parseSet(probe.compressedGlb(), {});
      return "";
    } catch (error) {
      return (error as Error).message;
    }
  });
  assert.match(message, /^set\.glb is compressed \(KHR_draco_mesh_compression\): export it without compression/);
});

test("loadSet reads the world's set, decoding its lightmaps the right way up", async () => {
  const result = await worldPage.evaluate(async () => {
    const probe = (window as any).__set;
    const set = await probe.loadSet();
    return { lightMap: set.nodes.floor.material.lightMap !== null, anchor: set.anchors.counter.toArray(), quadrants: probe.quadrants(set.root) };
  });
  const q = result.quadrants;
  assert.equal(result.lightMap, true);
  assert.deepEqual(result.anchor, [1, 0, -2]);
  assert.ok(Math.abs(q.tl - q.lit) <= 3, `the lit quarter is not as bright as the bake: ${JSON.stringify(q)}`);
  assert.ok(q.tr < 4 && q.bl < 4 && q.br < 4, `the lightmap PNG is decoded flipped or mirrored: ${JSON.stringify(q)}`);
});

test("loadSet reads the scene's own set when asked, without lightmaps when it has none", async () => {
  const lightMap = await worldPage.evaluate(async () => {
    const set = await (window as any).__set.loadSet("scene");
    return set.nodes.floor.material.lightMap;
  });
  assert.equal(lightMap, null);
});

test("a missing set.glb says how to make it", async () => {
  const messages = await page.evaluate(async () => {
    const probe = (window as any).__set;
    const failure = async (from?: string) => {
      try {
        await probe.loadSet(from);
        return "";
      } catch (error) {
        return (error as Error).message;
      }
    };
    return [await failure(), await failure("world")];
  });
  assert.equal(
    messages[0],
    "Missing file: scenes/set/assets/set.glb. Run scene assets set (needs Blender), or build the set in code.",
  );
  assert.match(messages[1]!, /names no world/);
});
