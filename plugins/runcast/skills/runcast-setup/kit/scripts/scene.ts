// A scene on its own (runcast-scene skill): recorded like a scenario (a 2D
// scene in a headless Chrome tab, a 3D scene frame by frame), then checked or
// rendered.
//
//   node <recording folder>/.kit/cli.ts scene preview <name>          draft MP4 + contact sheet of the beats
//   node <recording folder>/.kit/cli.ts scene render <name> [--gif] [--bare]   videos/scene-<name>.mp4 (and .gif)
//   node <recording folder>/.kit/cli.ts scene check <name>            3D: one frame drawn alike three times, time per frame
//   node <recording folder>/.kit/cli.ts scene still <name> --at <ms>  3D: one full-quality frame as a PNG
//   node <recording folder>/.kit/cli.ts scene screens <name> [--only a,b]  3D: capture the app screens it lists
//   node <recording folder>/.kit/cli.ts scene assets <name> [--world] [--no-bake]  3D: build the set in Blender
//
// --bare: the scene alone, filling the frame (for articles and websites),
// without the video's background and rounded frame. --headlines: the 3D
// scene with its headlines (captured as "<name>@headlines"). --allow-software:
// WebGL may run in software (REC_ALLOW_SOFTWARE=1), slowly.
//
// screens opens the running app (signed in from the saved session) and saves
// the screens the scene's contract lists into scenes/<name>/screens/; only
// this command does, so a scene does not change when the app does.
//
// assets runs the Blender you installed, headless, on scenes/<name>/set/ (or
// worlds/<name>/set/, --world when both exist) and writes its assets/
// (scene-assets.ts); --no-bake skips the bake (fast, the light is not final).
//
// The scene is <recording folder>/scenes/<name>/index.html. Its recording
// goes to .captures/scene-<name>/ with each beat as a step, so the renderer's
// --check (one frame per beat: its settled end) and --draft apply as they are.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { captureRootFor, kitCommand, loadProject } from "../core/project.ts";
import { sceneFile } from "../core/scene-contract.ts";
import {
  checkDeterminism,
  frameSettings,
  frameTimes,
  openFrameScene,
  recordFrameCapture,
  sceneCaptureRoot,
  videoFps,
} from "./video/frame-capture.ts";
import { isFrameScene, recordSceneCapture, sceneCaptureFresh } from "./video/scene-capture.ts";
/** GIF: width and frame rate. */
const GIF_WIDTH = 960;
const GIF_FPS = 15;

const project = await loadProject();
// Read after the project's .env.local is loaded (REC_PAGE_SIZE, REC_SCALE, REC_FORMAT).
const { pageSize, settings } = await import("../core/mode.ts");
const { resolveFormat, recordsVertically, VERTICAL_PAGE } = await import("../core/format.ts");
const KIT_CMD = kitCommand(project.dir);

const [command, name, ...flags] = process.argv.slice(2);
const USAGE = [
  `Usage: ${KIT_CMD} scene preview <name> [--headlines] [--allow-software]`,
  `       ${KIT_CMD} scene render <name> [--gif] [--bare] [--headlines] [--allow-software]`,
  `       ${KIT_CMD} scene check <name> [--allow-software]`,
  `       ${KIT_CMD} scene still <name> --at <ms> [--headlines] [--allow-software]`,
  `       ${KIT_CMD} scene screens <name> [--only a,b]`,
  `       ${KIT_CMD} scene assets <name> [--world] [--no-bake]`,
].join("\n");
// The name comes first; it is a folder in scenes/ (or worlds/), never a path.
if (name?.startsWith("-")) {
  console.error(`${JSON.stringify(name)} is not a scene name: the name comes first, like scene ${command ?? "preview"} shop ${name}.\n${USAGE}`);
  process.exit(1);
}
// Any folder name (intro.v2, letters of any script), but no path: no separator, no leading dot (so no ..).
if (name !== undefined && (name === "" || name.startsWith(".") || /[/\\\0]/.test(name))) {
  console.error(
    `${JSON.stringify(name)} is not a scene name: a scene is a folder in scenes/, named without / or \\ and not starting with . or - (like order-journey), not a path.`,
  );
  process.exit(1);
}
const at = atFlag(flags);
const only = onlyFlag(flags);
if (!["preview", "render", "check", "still", "screens", "assets"].includes(command ?? "") || !name || (command === "still" && at === undefined)) {
  console.error(USAGE);
  process.exit(1);
}
// A set needs no scene page (a world has none): built before the scene checks.
if (command === "assets") {
  try {
    const { sceneAssets } = await import("./scene-assets.ts");
    const assets = await sceneAssets(project, name, { bake: !flags.includes("--no-bake"), world: flags.includes("--world") });
    console.log(`Assets: ${path.relative(process.cwd(), assets)}`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  }
  process.exit();
}
// The flag wins over .env.local: frame-capture.ts reads it when a capture starts.
if (flags.includes("--allow-software")) process.env.REC_ALLOW_SOFTWARE = "1";
const allowSoftware = process.env.REC_ALLOW_SOFTWARE === "1";
const headlines = flags.includes("--headlines");
/** The capture's name: the scene, or its headlines variant. */
const target = headlines ? `${name}@headlines` : name;
const file = sceneFile(project.dir, name);
if (!existsSync(file)) {
  console.error(`No scene ${path.relative(process.cwd(), file)}.`);
  process.exit(1);
}
const root = captureRootFor(project.dir, `scene-${target}`);
const captureDir = path.join(root, "capture");
const format = resolveFormat(undefined);
const size = recordsVertically(format) ? VERTICAL_PAGE : pageSize;

/** `--at <ms>` or `--at=<ms>`: undefined when absent; exits when it is not a time. */
function atFlag(list: Array<string>): number | undefined {
  const i = list.findIndex((flag) => flag === "--at" || flag.startsWith("--at="));
  if (i < 0) return undefined;
  const value = list[i]!.startsWith("--at=") ? list[i]!.slice("--at=".length) : list[i + 1];
  const ms = Number(value);
  if (value === undefined || value === "" || !Number.isFinite(ms) || ms < 0) {
    console.error(`--at takes a time in ms from the scene's start (got ${JSON.stringify(value ?? "")}).`);
    process.exit(1);
  }
  return ms;
}

/** `--only a,b` or `--only=a,b`: the screen ids, or undefined when absent; exits when it names none. */
function onlyFlag(list: Array<string>): Array<string> | undefined {
  const i = list.findIndex((flag) => flag === "--only" || flag.startsWith("--only="));
  if (i < 0) return undefined;
  const value = list[i]!.startsWith("--only=") ? list[i]!.slice("--only=".length) : list[i + 1];
  const ids = (value ?? "").split(",").map((id) => id.trim()).filter(Boolean);
  if (ids.length === 0 || value!.startsWith("--")) {
    console.error(`--only takes screen ids separated by commas, like --only orders,customers (got ${JSON.stringify(value ?? "")}).`);
    process.exit(1);
  }
  return ids;
}

/** Minutes for people: one decimal below 10. */
function minutes(ms: number): string {
  const min = ms / 60_000;
  return min < 10 ? String(Math.max(0.1, Math.round(min * 10) / 10)) : String(Math.round(min));
}

/** Records the scene into .captures/scene-<name>/ at the video's page size and scale. */
async function record(): Promise<void> {
  await recordSceneCapture(project, target, { viewport: size, scale: settings.scale, format });
}

/** The recording is there, from the scene as it is now, at this page size and scale. */
function upToDate(): boolean {
  return sceneCaptureFresh(project.dir, target, size, settings.scale, format);
}

/** check: the same frame three times around others, and the time a frame takes. */
async function check(): Promise<void> {
  const result = await checkDeterminism(project, target, { viewport: size, format, allowSoftware });
  const ms = Math.round(result.at);
  if (result.identical) {
    console.log(`frame ${ms} identical x3 (${result.renderer})`);
  } else {
    console.error(
      `frame ${ms} differs between draws (${result.renderer}): state leaks between frames: something in scene.ts reads the clock, Math.random or keeps state between seeks.`,
    );
    // Drawn at: the frame, 0, the frame, the end, the frame.
    for (const line of result.differences) console.error(`  ${line}`);
    process.exitCode = 1;
  }
  const fps = videoFps();
  const frames = frameTimes(result.duration, fps).length;
  console.log(
    `≈ ${Math.round(result.msPerFrame)} ms per frame: this scene at ${fps} fps takes about ${minutes(frames * result.msPerFrame)} min to render`,
  );
}

/** still: one full-quality frame at `ms` to .captures/scene-<name>/still-<ms>.png. */
async function still(ms: number): Promise<void> {
  const { scale, ss } = frameSettings(format, size);
  const scene = await openFrameScene(project, target, { viewport: size, scale, ss, headlines, allowSoftware });
  try {
    if (ms > scene.duration) {
      console.error(`--at ${ms} is past the scene's end (${scene.duration} ms).`);
      process.exitCode = 1;
      return;
    }
    const out = path.join(sceneCaptureRoot(project.dir, target), `still-${ms}.png`);
    mkdirSync(path.dirname(out), { recursive: true });
    writeFileSync(out, await scene.shot(ms));
    console.log(`Still: ${path.relative(process.cwd(), out)}`);
  } finally {
    await scene.close();
  }
}

// Errors set the exit code instead of escaping (see scripts/video/run.ts).
try {
  if (command === "screens") {
    const { captureScreens } = await import("./scene-screens.ts");
    const files = await captureScreens(project, name, { only });
    for (const out of files) console.log(`Screen: ${path.relative(process.cwd(), out)}`);
  } else if (headlines && !(await isFrameScene(file))) {
    console.error(`${name} is a 2D scene: --headlines is for 3D scenes (scene.ts with seek).`);
    process.exitCode = 1;
  } else if (command === "check" || command === "still") {
    if (!(await isFrameScene(file))) {
      console.error(`${name} is a 2D scene: check and still are for 3D scenes (scene.ts with seek).`);
      process.exitCode = 1;
    } else if (command === "check") {
      await check();
    } else {
      await still(at!);
    }
  } else {
    if (command === "preview") {
      console.log(`Recording scene ${target}...`);
      // A 3D scene's preview is a draft capture: half the size and frame rate, 1x supersampling.
      if (await isFrameScene(file)) {
        await recordFrameCapture(project, target, { viewport: size, format, fps: videoFps(), draft: true, allowSoftware });
      } else {
        await record();
      }
    } else if (!upToDate()) {
      console.log(`Recording scene ${target}...`);
      await record();
    }
    const { check: sheet, render } = await import("./video/render.ts");
    if (command === "preview") {
      const beats = await sheet(captureDir);
      const draft = await render(captureDir, { draft: true });
      console.log(`Beats: ${path.relative(process.cwd(), beats)}`);
      console.log(`Draft: ${path.relative(process.cwd(), draft)}`);
    } else {
      // Without --bare, the project's default (full-bleed with no app), as in scene preview.
      const video = await render(captureDir, { bare: flags.includes("--bare") || undefined });
      console.log(`Video: ${path.relative(process.cwd(), video)}`);
      if (flags.includes("--gif")) {
        const gif = video.replace(/\.mp4$/, ".gif");
        const result = spawnSync(
          "ffmpeg",
          [
            "-v", "error", "-y", "-i", video,
            "-vf", `fps=${GIF_FPS},scale=${GIF_WIDTH}:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse`,
            gif,
          ],
          { stdio: "inherit" },
        );
        if (result.status !== 0) throw new Error("ffmpeg could not make the GIF.");
        console.log(`GIF: ${path.relative(process.cwd(), gif)}`);
      }
    }
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
