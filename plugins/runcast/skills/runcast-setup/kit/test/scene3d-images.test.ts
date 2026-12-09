// Supplied images in a 3D scene: a transparent PNG as a poster and a tile as
// a material, the same frame every time; a missing image names where to put
// it; a poster keeps its image's proportions; an SVG is refused. The PNGs
// are drawn here with @napi-rs/canvas.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { createCanvas } from "@napi-rs/canvas";
import { chromium, type Browser } from "@playwright/test";
import type { ProjectConfig } from "../core/project.ts";
import { buildScene } from "../core/scene3d-build.ts";
import { captureChannel } from "../core/tab-capture.ts";
import { checkDeterminism, gpuArgs } from "../scripts/video/frame-capture.ts";

const kitDir = path.resolve(import.meta.dirname, "..");
const fixtures = path.join(import.meta.dirname, "scene3d");
const SETTINGS = ["REC_ALLOW_SOFTWARE", "REC_FRAME_SCALE", "REC_FRAME_SS"] as const;
const saved = Object.fromEntries(SETTINGS.map((key) => [key, process.env[key]]));
const viewport = { width: 480, height: 270 };
let cfg: ProjectConfig;
let browser: Browser | undefined;

function png(file: string, width: number, height: number, draw: (ctx: ReturnType<ReturnType<typeof createCanvas>["getContext"]>) => void) {
  const canvas = createCanvas(width, height);
  draw(canvas.getContext("2d"));
  writeFileSync(file, canvas.toBuffer("image/png"));
}

before(() => {
  process.env.REC_ALLOW_SOFTWARE = "1";
  process.env.REC_FRAME_SCALE = "1";
  process.env.REC_FRAME_SS = "1";
  const dir = mkdtempSync(path.join(tmpdir(), "runcast-images-"));
  writeFileSync(
    path.join(dir, "recording.config.ts"),
    `export default { dir: import.meta.dirname, name: "Demo", baseURL: "http://localhost" };\n`,
  );
  symlinkSync(kitDir, path.join(dir, ".kit"), process.platform === "win32" ? "junction" : "dir");
  mkdirSync(path.join(dir, "scenes"));
  cpSync(path.join(fixtures, "images-fixture"), path.join(dir, "scenes", "images"), { recursive: true });
  cpSync(path.join(fixtures, "images-missing"), path.join(dir, "scenes", "images-missing"), { recursive: true });
  const images = path.join(dir, "scenes", "images", "assets", "images");
  mkdirSync(images, { recursive: true });
  // A logo with a transparent left half and an opaque, soft-edged right half.
  png(path.join(images, "logo.png"), 128, 64, (ctx) => {
    ctx.clearRect(0, 0, 128, 64);
    ctx.fillStyle = "rgba(220, 40, 40, 0.85)";
    ctx.fillRect(64, 0, 64, 64);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(70, 8, 20, 20);
  });
  png(path.join(images, "wide.png"), 400, 100, (ctx) => {
    ctx.fillStyle = "#2060c0";
    ctx.fillRect(0, 0, 400, 100);
  });
  png(path.join(images, "tile.png"), 16, 16, (ctx) => {
    ctx.fillStyle = "#e0c040";
    ctx.fillRect(0, 0, 16, 16);
    ctx.fillStyle = "#304060";
    ctx.fillRect(0, 0, 8, 8);
  });
  writeFileSync(path.join(images, "logo.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"/>\n`);
  cfg = { dir, name: "Demo", baseURL: "http://localhost" };
});
after(async () => {
  await browser?.close();
  for (const key of SETTINGS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  if (cfg) rmSync(cfg.dir, { recursive: true, force: true });
});

type Probe = {
  imageTexture(file: string, opts?: object): Promise<{ image: { width: number; height: number }; colorSpace: string; anisotropy: number }>;
  picture(opts: object): { userData: { plane: { geometry: { parameters: { width: number; height: number } } } } };
};

/** Runs `body` in the built "images" scene's page, after its first frame (build() has run). */
async function inPage<T>(body: (probe: Probe) => Promise<T>): Promise<T> {
  await buildScene(cfg.dir, "images");
  browser ??= await chromium.launch({ channel: captureChannel(), headless: true, args: gpuArgs(process.platform, true) });
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.route(/^(https?|wss?):/i, (route) => route.abort());
  try {
    await page.goto(`${pathToFileURL(path.join(cfg.dir, "scenes", "images", "index.html")).href}?record&ss=1`);
    await page.evaluate(() => (window as any).runcastScene.seek(0));
    return await page.evaluate(`(${body.toString()})(window.__images)`) as T;
  } finally {
    await page.close();
  }
}

test("a supplied image is drawn on a poster and as a material, the same frame three times", async () => {
  const result = await checkDeterminism(cfg, "images", { viewport, allowSoftware: true });
  assert.ok(result.identical, `frame ${result.at} differs`);
});

test("a missing image names where to put it", async () => {
  await assert.rejects(
    checkDeterminism(cfg, "images-missing", { viewport, allowSoftware: true }),
    /Missing image: assets\/images\/logo\.png\. Put it in scenes\/images-missing\/assets\/images\/logo\.png/,
  );
});

test("the poster keeps the image's aspect ratio", async () => {
  const size = await inPage(async (probe) => {
    const texture = await probe.imageTexture("assets/images/wide.png");
    const { width, height } = probe.picture({ texture, width: 2 }).userData.plane.geometry.parameters;
    return { width, height };
  });
  assert.ok(Math.abs(size.width - 2) < 1e-9, `width ${size.width}`);
  assert.ok(Math.abs(size.height - 0.5) < 1e-9, `height ${size.height}`);
});

test("an image is colour, mipmapped and anisotropic unless it is data", async () => {
  const [colour, data] = await inPage(async (probe) => [
    await probe.imageTexture("assets/images/tile.png"),
    await probe.imageTexture("assets/images/tile.png", { color: false }),
  ]);
  assert.equal(colour!.colorSpace, "srgb");
  assert.equal(colour!.anisotropy, 8);
  assert.notEqual(data!.colorSpace, "srgb");
});

test("a poster keeps its transparency and its orientation", async () => {
  await buildScene(cfg.dir, "images");
  browser ??= await chromium.launch({ channel: captureChannel(), headless: true, args: gpuArgs(process.platform, true) });
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.route(/^(https?|wss?):/i, (route) => route.abort());
  try {
    await page.goto(`${pathToFileURL(path.join(cfg.dir, "scenes", "images", "index.html")).href}?record&ss=1`);
    await page.evaluate(() => (window as any).runcastScene.seek(0));
    const at = (fx: number, fy: number) =>
      page.evaluate(([x, y]) => {
        const source = document.querySelector("canvas")!;
        const copy = document.createElement("canvas");
        copy.width = source.width;
        copy.height = source.height;
        const ctx = copy.getContext("2d")!;
        ctx.drawImage(source, 0, 0);
        const [r, g, b] = ctx.getImageData(Math.floor(x! * source.width), Math.floor(y! * source.height), 1, 1).data;
        return { r: r!, g: g!, b: b! };
      }, [fx, fy]);
    // The poster spans x -1.0..-0.2 and y 0.8..1.2 m; the logo's left half is clear, its right half red,
    // with a white square near the top left of that half.
    const clear = await at(0.242, 0.5);
    const red = await at(0.371, 0.5);
    const white = await at(0.335, 0.443);
    const below = await at(0.335, 0.557);
    assert.ok(Math.abs(clear.r - clear.b) < 40 && clear.r > 60, `the clear half is not the background: ${JSON.stringify(clear)}`);
    assert.ok(red.r > red.b + 60, `the opaque half is not red: ${JSON.stringify(red)}`);
    assert.ok(white.b > 150, `the white square is not at the top: ${JSON.stringify(white)}`);
    assert.ok(below.b < 120, `the picture is upside down: ${JSON.stringify(below)}`);
    // Pictures keep their own colours (unlit, no grade, grain or tone mapping): the opaque
    // white square is white, and the opaque picture top right (centre x 0.693, y 0.357) is #2060c0.
    const near = (rgb: { r: number; g: number; b: number }, [r, g, b]: [number, number, number]) =>
      Math.abs(rgb.r - r) <= 4 && Math.abs(rgb.g - g) <= 4 && Math.abs(rgb.b - b) <= 4;
    assert.ok(near(white, [255, 255, 255]), `the white square is not white: ${JSON.stringify(white)}`);
    const blue = await at(0.693, 0.357);
    assert.ok(near(blue, [0x20, 0x60, 0xc0]), `the opaque picture is not #2060c0: ${JSON.stringify(blue)}`);
  } finally {
    await page.close();
  }
});

test("an SVG is refused with what to do instead", async () => {
  const message = await inPage(async (probe) => {
    try {
      await probe.imageTexture("assets/images/logo.svg");
      return "";
    } catch (error) {
      return (error as Error).message;
    }
  });
  assert.match(message, /export it as a PNG/);
});
