// The renderer in a project with no app (no baseURL): a film of scenes and
// cards fills the frame, with no background or rounded frame around it. Its
// own process: render.ts reads the project when it is imported.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

let project: string;
let render: (dir: string, options?: Record<string, unknown>) => Promise<string>;

/** A capture folder of `name`: a two-second lime clip of `size`, with one step. */
function makeCapture(name: string, size: { width: number; height: number }, extra = {}): string {
  const root = path.join(project, ".captures", name);
  const dir = path.join(root, "capture");
  mkdirSync(dir, { recursive: true });
  execFileSync("ffmpeg", [
    "-v", "error", "-y", "-f", "lavfi", "-i", `color=c=lime:s=${size.width}x${size.height}:d=2:r=30`,
    "-pix_fmt", "yuv420p", path.join(dir, "screen.mp4"),
  ]);
  writeFileSync(
    path.join(dir, "events.json"),
    JSON.stringify({
      scenario: name,
      viewport: size,
      scale: 1,
      durationMs: 2000,
      video: { file: "screen.mp4", startMs: 0, ...size },
      pointer: [],
      focus: [],
      navigations: [],
      spans: [],
    }),
  );
  writeFileSync(
    path.join(root, "steps.json"),
    JSON.stringify({ scenario: name, steps: [{ id: "a", seconds: 0, startMs: 0, title: "A" }], ...extra }),
  );
  return dir;
}

/** Colour (r, g, b) of the 2x2 pixels at (x, y) of the frame at `seconds`; x and y may use iw and ih. */
function pixel(video: string, seconds: number, x: string, y: string): [number, number, number] {
  const px = execFileSync("ffmpeg", [
    "-v", "error", "-ss", String(seconds), "-i", video, "-frames:v", "1",
    "-vf", `crop=2:2:${x}:${y}`, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1",
  ]);
  return [px[0]!, px[1]!, px[2]!];
}

const isLime = ([r, g, b]: [number, number, number]) => g > 180 && r < 80 && b < 80;

before(async () => {
  project = mkdtempSync(path.join(tmpdir(), "runcast-render-no-app-"));
  writeFileSync(
    path.join(project, "recording.config.ts"),
    `export default { dir: import.meta.dirname, name: "Orders Film" };\n`,
  );
  process.env.REC_PROJECT = project;
  ({ render } = (await import("../scripts/video/render.ts")) as unknown as { render: typeof render });
});
after(() => rmSync(project, { recursive: true, force: true }));

test("a project with no app renders full-bleed: the frame's corner is the picture", async () => {
  const video = await render(makeCapture("film", { width: 960, height: 540 }), { draft: true });
  for (const [x, y] of [["4", "4"], ["iw-6", "ih-6"]] as const) {
    const px = pixel(video, 1, x, y);
    assert.ok(isLime(px), `${x},${y}: ${px.join(",")}`);
  }
});

test("a vertical film with no app fills the frame too", async () => {
  const video = await render(makeCapture("short", { width: 540, height: 960 }, { format: "vertical" }), { draft: true });
  const px = pixel(video, 1, "4", "4");
  assert.ok(isLime(px), `corner ${px.join(",")}`);
});

test("bare: false still frames it", async () => {
  const video = await render(makeCapture("framed", { width: 960, height: 540 }), { draft: true, bare: false });
  const px = pixel(video, 1, "4", "4");
  assert.ok(!isLime(px), `corner ${px.join(",")}`);
});
