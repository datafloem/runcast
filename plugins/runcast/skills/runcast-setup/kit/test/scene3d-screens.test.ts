// Screens on monitors in a 3D scene: a supplied still, a clip that follows
// scene time and a drawn screen, the same frame every time; a missing
// screen names the file to add. The clip is made here with ffmpeg.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { chromium, type Browser, type Page } from "@playwright/test";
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

before(() => {
  process.env.REC_ALLOW_SOFTWARE = "1";
  process.env.REC_FRAME_SCALE = "1";
  process.env.REC_FRAME_SS = "1";
  const dir = mkdtempSync(path.join(tmpdir(), "runcast-screens-"));
  writeFileSync(
    path.join(dir, "recording.config.ts"),
    `export default { dir: import.meta.dirname, name: "Demo", baseURL: "http://localhost" };\n`,
  );
  symlinkSync(kitDir, path.join(dir, ".kit"), process.platform === "win32" ? "junction" : "dir");
  mkdirSync(path.join(dir, "scenes"));
  cpSync(path.join(fixtures, "screens-fixture"), path.join(dir, "scenes", "screens"), { recursive: true });
  cpSync(path.join(fixtures, "screens-missing"), path.join(dir, "scenes", "screens-missing"), { recursive: true });
  cpSync(path.join(fixtures, "screens-defocus"), path.join(dir, "scenes", "screens-defocus"), { recursive: true });
  // Red for 0.5 s, then blue for 0.5 s: 30 fps VP9, the format `scene screens` writes.
  execFileSync("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y",
    "-f", "lavfi", "-i", "color=c=red:s=160x90:r=30:d=0.5",
    "-f", "lavfi", "-i", "color=c=blue:s=160x90:r=30:d=0.5",
    "-filter_complex", "[0:v][1:v]concat=n=2:v=1[v]", "-map", "[v]",
    "-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p", "-b:v", "0", "-crf", "30",
    path.join(dir, "scenes", "screens", "screens", "clip.webm"),
  ]);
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

/** A page of the built "screens" scene, as the capture opens it (software WebGL allowed). */
async function screensPage(): Promise<Page> {
  await buildScene(cfg.dir, "screens");
  browser ??= await chromium.launch({ channel: captureChannel(), headless: true, args: gpuArgs(process.platform, true) });
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.route(/^(https?|wss?):/i, (route) => route.abort());
  await page.goto(`${pathToFileURL(path.join(cfg.dir, "scenes", "screens", "index.html")).href}?record&ss=1`);
  return page;
}

/** Seeks to `ms`; returns a screenshot and the drawn colour at a point given as fractions of the page. */
async function frameAt(page: Page, ms: number, point: [number, number] = [0.5, 0.5]) {
  await page.evaluate((t) => (window as any).runcastScene.seek(t), ms);
  const rgb = await page.evaluate(([fx, fy]) => {
    const source = document.querySelector("canvas")!;
    const copy = document.createElement("canvas");
    copy.width = source.width;
    copy.height = source.height;
    const ctx = copy.getContext("2d")!;
    ctx.drawImage(source, 0, 0);
    const [r, g, b] = ctx.getImageData(Math.floor(fx! * source.width), Math.floor(fy! * source.height), 1, 1).data;
    return { r: r!, g: g!, b: b! };
  }, point);
  return { png: await page.screenshot({ type: "png" }), rgb };
}

test("a scene with a still, a clip and a drawn screen draws the same frame three times", async () => {
  const result = await checkDeterminism(cfg, "screens", { viewport, allowSoftware: true });
  assert.ok(result.identical, `frame ${result.at} differs`);
});

test("a missing screen names the file to add", async () => {
  await assert.rejects(
    checkDeterminism(cfg, "screens-missing", { viewport, allowSoftware: true }),
    /Missing screen "orders": put screens\/orders\.png/,
  );
});

test("the clip's picture follows scene time", async () => {
  const page = await screensPage();
  let blueShot: Buffer;
  try {
    // The clip's monitor fills the centre of the frame: red for 0.5 s, then blue.
    const red = await frameAt(page, 200);
    const blue = await frameAt(page, 800);
    assert.ok(!red.png.equals(blue.png), "the frames at 200 ms and 800 ms are the same");
    assert.ok(red.rgb.r > 2 * red.rgb.b, `not red at 200 ms: ${JSON.stringify(red.rgb)}`);
    assert.ok(blue.rgb.b > 2 * blue.rgb.r, `not blue at 800 ms: ${JSON.stringify(blue.rgb)}`);
    assert.ok((await frameAt(page, 800)).png.equals(blue.png), "800 ms drawn twice differs");
    assert.ok((await frameAt(page, 200)).png.equals(red.png), "200 ms after seeking back differs");
    // Past the clip's end it shows its last frame: clamped, never wrapped.
    assert.ok((await frameAt(page, 1000)).rgb.b > 2 * blue.rgb.r);
    blueShot = blue.png;
  } finally {
    await page.close();
  }
  const fresh = await screensPage();
  try {
    assert.ok((await frameAt(fresh, 800)).png.equals(blueShot), "800 ms on a fresh page differs");
  } finally {
    await fresh.close();
  }
});

/** Whether `rgb` is within `levels` of `hex` on every channel. */
function near(rgb: { r: number; g: number; b: number }, hex: string, levels = 4): boolean {
  const n = Number.parseInt(hex.slice(1), 16);
  return Math.abs(rgb.r - (n >> 16)) <= levels && Math.abs(rgb.g - ((n >> 8) & 255)) <= levels && Math.abs(rgb.b - (n & 255)) <= levels;
}

test("a screen keeps its own colours: no grade, grain or tone mapping", async () => {
  const page = await screensPage();
  try {
    // The drawn monitor's centre (x 0.825 of the frame): its dark background at 0 ms, the yellow bar at 1000 ms.
    // Several frames, so the grain (seeded by the frame) would show if it reached the face.
    for (const ms of [0, 33, 66]) {
      const { rgb } = await frameAt(page, ms, [0.825, 0.5]);
      assert.ok(near(rgb, "#0f172a"), `the dark background is not #0f172a at ${ms} ms: ${JSON.stringify(rgb)}`);
    }
    const { rgb: bar } = await frameAt(page, 1000, [0.825, 0.5]);
    assert.ok(near(bar, "#f0c040"), `the bar is not #f0c040: ${JSON.stringify(bar)}`);
  } finally {
    await page.close();
  }
});

test("a solid and a tag over a screen are tone-mapped as they are off it", async () => {
  const page = await screensPage();
  try {
    // At 0 ms the right screen is all #0f172a. Its left edge is at x 0.28 m; the bar and the tag
    // stand 0.1 m in front, centred on the gap (x 0.26 m, frame x 0.677), over the screen at x 0.31 m (0.711).
    const off = 0.677;
    const on = 0.711;
    const { rgb: barOff } = await frameAt(page, 0, [off, 0.597]);
    const { rgb: barOn } = await frameAt(page, 0, [on, 0.597]);
    assert.ok(near(barOn, `#${[barOff.r, barOff.g, barOff.b].map((v) => v.toString(16).padStart(2, "0")).join("")}`, 2),
      `the bar over the screen ${JSON.stringify(barOn)} is not the bar off it ${JSON.stringify(barOff)}`);
    assert.ok(Math.abs(barOn.g - 128) > 6, `the bar over the screen is not tone-mapped: ${JSON.stringify(barOn)}`);
    // The tag's panel, above its text. Off the screen it is over black; it is 86% opaque, so over the
    // screen it is the same panel plus 14% of the screen's own #0f172a (in linear light), nothing more.
    const { rgb: tagOff } = await frameAt(page, 0, [off, 0.361]);
    const { rgb: tagOn } = await frameAt(page, 0, [on, 0.361]);
    const linear = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const encoded = (l: number) => 255 * (l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055);
    const screenColour = { r: 0x0f, g: 0x17, b: 0x2a };
    for (const key of ["r", "g", "b"] as const) {
      const expected = encoded(linear(tagOff[key]) + 0.14 * linear(screenColour[key]));
      assert.ok(Math.abs(tagOn[key] - expected) <= 3,
        `the tag over the screen ${JSON.stringify(tagOn)} is not the tag off it ${JSON.stringify(tagOff)} plus 14% of the screen`);
    }
  } finally {
    await page.close();
  }
});

test("a defocused screen's edge fades without a step", async () => {
  await buildScene(cfg.dir, "screens-defocus");
  browser ??= await chromium.launch({ channel: captureChannel(), headless: true, args: gpuArgs(process.platform, true) });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await page.route(/^(https?|wss?):/i, (route) => route.abort());
  try {
    await page.goto(`${pathToFileURL(path.join(cfg.dir, "scenes", "screens-defocus", "index.html")).href}?record&ss=1`);
    await page.evaluate(() => (window as any).runcastScene.seek(0));
    // The dark grey face's left edge is at x 561 of 1920; the row through its centre, from black to #404040.
    const row = await page.evaluate(() => {
      const source = document.querySelector("canvas")!;
      const copy = document.createElement("canvas");
      copy.width = source.width;
      copy.height = source.height;
      const ctx = copy.getContext("2d")!;
      ctx.drawImage(source, 0, 0);
      return Array.from(ctx.getImageData(530, 540, 70, 1).data.filter((_, i) => i % 4 === 1));
    });
    assert.ok(row[0]! < 8 && Math.abs(row.at(-1)! - 64) <= 3, `not black to #404040: ${row.join(" ")}`);
    assert.ok(row.filter((g) => g > 8 && g < 56).length >= 4, `the edge is not blurred: ${row.join(" ")}`);
    // A sharp mask over the blurred picture jumps about 34 levels in one pixel (tone-mapped outside,
    // the screen's own colour inside); blurred with it, the ramp rises in steps of about 13 at most.
    for (let i = 1; i < row.length; i++) {
      assert.ok(Math.abs(row[i]! - row[i - 1]!) <= 18, `a step at x ${530 + i}: ${row.join(" ")}`);
    }
  } finally {
    await page.close();
  }
});

test("a still's top-left corner shows on the monitor's top left", async () => {
  const page = await screensPage();
  try {
    // The still's monitor spans x 12..156 and y 94..176 of the 480 x 270 frame; the picture's top-left quarter is green.
    const { rgb: topLeft } = await frameAt(page, 500, [40 / 480, 110 / 270]);
    const { rgb: bottomRight } = await frameAt(page, 500, [130 / 480, 160 / 270]);
    // Green stays clearly greener than red and blue, white stays white (sampled near texel edges, so loosely).
    assert.ok(topLeft.g > topLeft.r + 50 && topLeft.g > topLeft.b + 50, `not green at the top left: ${JSON.stringify(topLeft)}`);
    const spread = Math.max(bottomRight.r, bottomRight.g, bottomRight.b) - Math.min(bottomRight.r, bottomRight.g, bottomRight.b);
    assert.ok(spread < 30 && bottomRight.g > 150, `not white at the bottom right: ${JSON.stringify(bottomRight)}`);
  } finally {
    await page.close();
  }
});
