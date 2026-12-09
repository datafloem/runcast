// A scene's own capture: .captures/scene-<name>/ (capture/, steps.json with a
// step per beat, scene.json). Written by `scene preview` / `scene render`,
// and by the renderer when a take shows a scene added at render time and its
// capture is missing or out of date. A 2D scene is recorded in a tab
// capture; a scene with seek (3D) frame by frame (frame-capture.ts).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import type { ProjectConfig } from "../../core/project.ts";
import { brandStyle, sceneFile, sceneHash, sceneInputsHash, sceneProblems } from "../../core/scene-contract.ts";
import {
  blockNetwork,
  captureChannel,
  sizeWindow,
  TabCapture,
  TAB_CAPTURE_ARGS,
  TAB_CAPTURE_IGNORED_ARGS,
} from "../../core/tab-capture.ts";
import {
  frameSettings,
  kitId,
  LEAD_MS,
  recordFrameCapture,
  sceneCaptureRoot,
  videoFps,
  type FrameInfo,
} from "./frame-capture.ts";

export { sceneCaptureRoot };

/** scene.json: what the renderer needs to put the scene into a video. */
export interface SceneCaptureInfo {
  /** The scene folder's content it was recorded from. */
  hash: string;
  /** Where the scene starts on the capture's clock (ms). */
  startMs: number;
  duration: number;
  beats: Array<{ id: string; at: number }>;
  viewport: { width: number; height: number };
  scale: number;
  /** How the frames were made, for a 3D scene captured frame by frame. */
  frames?: FrameInfo;
}

/** The scene's capture info, or null when it is missing. */
export function readSceneCapture(projectDir: string, name: string): SceneCaptureInfo | null {
  const file = path.join(sceneCaptureRoot(projectDir, name), "scene.json");
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf-8")) as SceneCaptureInfo;
  } catch {
    return null;
  }
}

/**
 * Whether the scene's capture can be used for a video of this page size and
 * scale: recorded from the scene folder (and its world) as they are now, at
 * the same size. A capture made frame by frame (a 3D scene) is also keyed on
 * the frame settings for `format` (scale, supersampling), the frame rate,
 * the headline setting and the kit's runtime: the take's `scale` does not
 * apply to it.
 */
export function sceneCaptureFresh(
  projectDir: string,
  name: string,
  viewport: { width: number; height: number },
  scale: number,
  format?: string,
): boolean {
  const info = readSceneCapture(projectDir, name);
  if (!info) return false;
  let hash: string;
  try {
    hash = sceneInputsHash(projectDir, name);
  } catch {
    // The scene folder or its world is gone (or names none properly): record again, and the build says why.
    return false;
  }
  const sameSize =
    info.hash === hash &&
    Math.round(info.viewport.width) === Math.round(viewport.width) &&
    Math.round(info.viewport.height) === Math.round(viewport.height);
  if (!sameSize) return false;
  if (!info.frames) return Math.abs(info.scale - scale) < 1e-6;
  const wanted = frameSettings(format, viewport);
  return (
    Math.abs(info.scale - wanted.scale) < 1e-6 &&
    info.frames.ss === wanted.ss &&
    info.frames.fps === videoFps() &&
    !info.frames.draft &&
    info.frames.headlines === name.endsWith("@headlines") &&
    info.frames.kit === kitId()
  );
}

/** Whether the scene's page has seek(ms) (a quick look in a headless page). */
async function hasSeek(file: string): Promise<boolean> {
  const browser = await chromium.launch({ channel: captureChannel(), headless: true });
  try {
    const page = await browser.newPage();
    await blockNetwork(page);
    await page.goto(`${pathToFileURL(file).href}?record`);
    return await page.evaluate(
      () => typeof (window as unknown as { runcastScene?: { seek?: unknown } }).runcastScene?.seek === "function",
    );
  } finally {
    await browser.close();
  }
}

/** Whether a scene is a 3D scene, captured frame by frame: it has a scene.ts, or its page has seek(ms). */
export async function isFrameScene(file: string): Promise<boolean> {
  return existsSync(path.join(path.dirname(file), "scene.ts")) || (await hasSeek(file));
}

/**
 * Records the scene alone at this page size and scale: a scene with seek (a
 * 3D scene) frame by frame (frame-capture.ts), any other in a headless
 * Chrome tab capture.
 */
export async function recordSceneCapture(
  project: ProjectConfig,
  name: string,
  options: { viewport: { width: number; height: number }; scale: number; format?: string },
): Promise<SceneCaptureInfo> {
  const file = sceneFile(project.dir, name);
  if (!existsSync(file)) throw new Error(`No scene ${path.relative(process.cwd(), file)}.`);
  if (await isFrameScene(file)) {
    return recordFrameCapture(project, name, {
      viewport: options.viewport,
      format: options.format,
      fps: videoFps(),
      allowSoftware: process.env.REC_ALLOW_SOFTWARE === "1",
    });
  }
  const root = sceneCaptureRoot(project.dir, name);
  const captureDir = path.join(root, "capture");
  const browser = await chromium.launch({
    channel: captureChannel(),
    headless: true,
    args: [...TAB_CAPTURE_ARGS, `--force-device-scale-factor=${options.scale}`],
    ignoreDefaultArgs: [...TAB_CAPTURE_IGNORED_ARGS],
  });
  try {
    const context = await browser.newContext({
      viewport: null,
      colorScheme: project.colorScheme,
      locale: project.locale ?? "en-US",
    });
    const page = await context.newPage();
    await blockNetwork(page);
    await sizeWindow(page, {
      width: Math.round(options.viewport.width),
      height: Math.round(options.viewport.height),
    });
    await page.goto(`${pathToFileURL(file).href}?record`);
    const problems = await page.evaluate(
      sceneProblems,
      await page.evaluateHandle(() => (window as unknown as { runcastScene?: unknown }).runcastScene),
    );
    if (problems.length > 0) {
      throw new Error(`${path.relative(process.cwd(), file)} does not keep the scene contract:\n- ${problems.join("\n- ")}`);
    }
    await page.addStyleTag({ content: brandStyle(project.brand, project.dir) });
    const { duration, beats } = await page.evaluate(() => {
      const s = (window as unknown as {
        runcastScene: { duration: number; beats: Array<{ id: string; at: number }> };
      }).runcastScene;
      return { duration: s.duration, beats: s.beats.map((b) => ({ id: b.id, at: b.at })) };
    });

    rmSync(root, { recursive: true, force: true });
    const capture = new TabCapture(page, captureDir, `scene-${name}`, {
      scale: options.scale,
      stage: false,
    });
    await capture.start();
    await sleep(LEAD_MS);
    const from = capture.now();
    await page.evaluate(() => (window as unknown as { runcastScene: { start(): void } }).runcastScene.start());
    const marks: Array<{ id: string; title: string; seconds: number; startMs: number }> = [];
    for (const beat of beats) {
      await sleep(Math.max(0, from + beat.at - capture.now()));
      const ms = from + beat.at;
      marks.push({ id: beat.id, title: beat.id, seconds: Math.round(ms / 100) / 10, startMs: Math.round(ms) });
    }
    await sleep(Math.max(0, from + duration - capture.now()));
    // The scene plays as recorded: never shortened.
    capture.span("hold", from, capture.now(), capture.now() - from);
    await sleep(LEAD_MS);
    await capture.stop();
    mkdirSync(root, { recursive: true });
    writeFileSync(
      path.join(root, "steps.json"),
      JSON.stringify(
        { scenario: `scene-${name}`, captions: false, compressWaits: false, format: options.format, steps: marks },
        null,
        2,
      ),
    );
    const info: SceneCaptureInfo = {
      hash: sceneHash(path.dirname(file)),
      startMs: Math.round(from),
      duration,
      beats,
      viewport: options.viewport,
      scale: options.scale,
    };
    writeFileSync(path.join(root, "scene.json"), JSON.stringify(info, null, 2));
    return info;
  } finally {
    await browser.close();
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}
