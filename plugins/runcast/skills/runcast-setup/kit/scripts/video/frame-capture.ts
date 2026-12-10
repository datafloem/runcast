// The frame-stepped capture of a 3D scene (one with seek): GPU flags, frame
// times, the page that draws each frame, the capture itself and the files the
// renderer reads. Imported by scene-capture.ts, which scripts/ load after
// .env.local: nothing here may import core/mode.ts. esbuild (scene3d-build.ts)
// is imported only when a frame scene opens, so 2D scenes never load it.
import { spawn, type ChildProcessByStdio } from "node:child_process";
import { once } from "node:events";
import type { Readable, Writable } from "node:stream";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "@playwright/test";
import type { CaptureFile } from "../../core/capture-log.ts";
import { frameScale, resolveFormat } from "../../core/format.ts";
import { captureRootFor, type ProjectConfig } from "../../core/project.ts";
import { brandStyle, sceneFile, sceneInputsHash, sceneProblems } from "../../core/scene-contract.ts";
import { blockNetwork, captureChannel } from "../../core/tab-capture.ts";
import type { SceneCaptureInfo } from "./scene-capture.ts";

/** A progress line every this many frames. */
const PROGRESS_EVERY = 30;

/**
 * How long one frame may take (the scene drawn, then screenshotted) before
 * the capture fails instead of waiting forever: the first frame also loads
 * fonts, builds the set, compiles shaders and decodes the lightmaps.
 * Generous on purpose: a slow GPU at 2x supersampling, or software WebGL,
 * takes seconds a frame. Only a GPU that stopped answering (the computer
 * slept, the GPU reset) or a texture or clip that never loaded gets here.
 */
export const FRAME_TIMEOUTS = { first: 300_000, frame: 120_000 } as const;

/** A scene's own capture folder: .captures/scene-<name>/ (name with its variant, e.g. "orders@headlines"). */
export function sceneCaptureRoot(projectDir: string, name: string): string {
  return captureRootFor(projectDir, `scene-${name}`);
}

/** Still frame before the scene starts and after it ends, as in the tab capture of a scene. */
export const LEAD_MS = 400;

/**
 * The still lead of a frame capture on whole frames: LEAD_MS rounded to a
 * frame count at `fps`, and that count's length in ms (416.67 at 24 fps), so
 * the scene starts exactly where the capture files say.
 */
export function frameLead(fps: number): { frames: number; ms: number } {
  const frames = Math.round((LEAD_MS * fps) / 1000);
  return { frames, ms: (frames * 1000) / fps };
}

/** Chromium flags that put WebGL on the GPU; software rendering only when allowed. */
export function gpuArgs(platform: NodeJS.Platform, allowSoftware: boolean): Array<string> {
  const args = ["--ignore-gpu-blocklist", "--enable-gpu-rasterization"];
  if (platform === "darwin") args.push("--use-angle=metal");
  else if (platform === "win32") args.push("--use-angle=d3d11");
  else if (platform === "linux") args.push("--use-angle=vulkan", "--enable-features=Vulkan");
  if (allowSoftware) args.push("--enable-unsafe-swiftshader");
  return args;
}

/**
 * Chromium flags for WebGL in SwiftShader (software): tried when software is
 * allowed and the GPU flags give no WebGL 2 (a computer without a GPU or its
 * driver: a VM, WSL, CI).
 */
export const SOFTWARE_GPU_ARGS: ReadonlyArray<string> = [
  "--ignore-gpu-blocklist",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
];

/**
 * Headless Chrome for drawing WebGL, and its renderer's name ("none" without
 * WebGL 2): started with gpuArgs; when software is allowed and that gives no
 * WebGL 2, started once more with SOFTWARE_GPU_ARGS. The callers still
 * refuse a software renderer unless it is allowed.
 */
export async function launchWebGL(allowSoftware: boolean): Promise<{ browser: Browser; renderer: string }> {
  const attempts = [gpuArgs(process.platform, allowSoftware)];
  if (allowSoftware) attempts.push([...SOFTWARE_GPU_ARGS]);
  for (const [index, args] of attempts.entries()) {
    const browser = await chromium.launch({ channel: captureChannel(), headless: true, args });
    let renderer: string;
    try {
      const probe = await browser.newPage();
      renderer = await webglRenderer(probe);
      await probe.close();
    } catch (error) {
      await browser.close();
      throw error;
    }
    if (renderer !== "none" || index === attempts.length - 1) return { browser, renderer };
    await browser.close();
  }
  throw new Error("No way to start Chrome was tried.");
}

/** Whether a WebGL renderer name is a software renderer. */
export function isSoftwareRenderer(name: string): boolean {
  return /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name);
}

/** The instants (ms) a scene is drawn at: every frame, and its last instant. */
export function frameTimes(duration: number, fps: number): Array<number> {
  const last = Math.floor((duration * fps) / 1000);
  const times: Array<number> = [];
  for (let i = 0; i <= last; i++) times.push((i * 1000) / fps);
  if (times[times.length - 1] < duration) times.push(duration);
  return times;
}

/** How a scene's frames were made (part of scene.json). */
export interface FrameInfo {
  fps: number;
  /** WebGL supersampling. */
  ss: number;
  draft: boolean;
  headlines: boolean;
  /** The kit's runtime id. */
  kit: string;
  /** The WebGL renderer's name. */
  renderer: string;
}

/** events.json, steps.json and scene.json of a frame capture, as the tab capture of a scene writes them. */
export function frameCaptureFiles(input: {
  name: string;
  duration: number;
  beats: Array<{ id: string; at: number }>;
  viewport: { width: number; height: number };
  scale: number;
  format?: string;
  hash: string;
  frames: FrameInfo;
  /** The still lead before and after the scene (frameLead(fps).ms); default LEAD_MS. */
  leadMs?: number;
}): {
  events: CaptureFile;
  steps: {
    scenario: string;
    captions: false;
    compressWaits: false;
    format?: string;
    steps: Array<{ id: string; title: string; seconds: number; startMs: number }>;
  };
  info: SceneCaptureInfo;
} {
  const scenario = `scene-${input.name}`;
  // Not rounded: on the capture's clock the scene starts on a whole frame (spans are fractional ms anyway).
  const lead = input.leadMs ?? LEAD_MS;
  const events: CaptureFile = {
    scenario,
    viewport: input.viewport,
    scale: input.scale,
    durationMs: input.duration + 2 * lead,
    video: {
      file: "screen.mp4",
      startMs: 0,
      width: Math.round(input.viewport.width * input.scale),
      height: Math.round(input.viewport.height * input.scale),
    },
    pointer: [],
    focus: [],
    navigations: [],
    spans: [{ kind: "hold", from: lead, to: lead + input.duration, outMs: input.duration }],
  };
  const steps = {
    scenario,
    captions: false as const,
    compressWaits: false as const,
    format: input.format,
    steps: input.beats.map((beat) => {
      const ms = lead + beat.at;
      return { id: beat.id, title: beat.id, seconds: Math.round(ms / 100) / 10, startMs: Math.round(ms) };
    }),
  };
  const info: SceneCaptureInfo = {
    hash: input.hash,
    startMs: lead,
    duration: input.duration,
    beats: input.beats,
    viewport: input.viewport,
    scale: input.scale,
    frames: input.frames,
  };
  return { events, steps, info };
}

/** The kit's runtime id (.runtime.json), else the kit's version. */
export function kitId(): string {
  const kit = path.resolve(import.meta.dirname, "../..");
  const marker = path.join(kit, ".runtime.json");
  if (existsSync(marker)) {
    const id = (JSON.parse(readFileSync(marker, "utf-8")) as { id?: string }).id;
    if (id) return id;
  }
  return (JSON.parse(readFileSync(path.join(kit, "package.json"), "utf-8")) as { version: string }).version;
}

/** The frame rate of a frame capture: the video's (REC_VIDEO_FPS, default 30). */
export function videoFps(): number {
  return positiveSetting("REC_VIDEO_FPS") ?? 30;
}

/** A number setting above 0, or undefined when it is not set. */
function positiveSetting(key: string): number | undefined {
  const value = process.env[key];
  if (value === undefined || value === "") return undefined;
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error(`${key} must be a number above 0 (got "${value}").`);
  return number;
}

/**
 * The device scale and WebGL supersampling a 3D scene's frames are made
 * with: REC_FRAME_SCALE, else the scale that makes the frames the output
 * size (halved for a draft); REC_FRAME_SS, else 2 (1 for a draft).
 */
export function frameSettings(
  format: string | undefined,
  viewport: { width: number; height: number },
  draft = false,
): { scale: number; ss: number } {
  const scale = positiveSetting("REC_FRAME_SCALE") ?? frameScale(resolveFormat(format), viewport) / (draft ? 2 : 1);
  const ss = positiveSetting("REC_FRAME_SS") ?? (draft ? 1 : 2);
  return { scale, ss };
}

/** The WebGL renderer's name in this page ("none" without WebGL 2). */
export function webglRenderer(page: Page): Promise<string> {
  return page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    if (!gl) return "none";
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return name;
  });
}

/** A 3D scene open in a headless page, ready to draw any instant. */
export interface FrameScene {
  /** The WebGL renderer's name. */
  renderer: string;
  duration: number;
  beats: Array<{ id: string; at: number }>;
  /**
   * Draws the scene at `ms` and returns the page as a PNG; `frame` (index
   * from 0) names the frame in errors. Fails when the frame does not draw
   * within FRAME_TIMEOUTS, when the page crashes, or when WebGL loses its
   * context (the runtime throws then), instead of waiting or writing blank frames.
   */
  shot(ms: number, frame?: { index: number; count: number }): Promise<Buffer>;
  close(): Promise<void>;
}

/**
 * Opens a scene with seek for frame-by-frame drawing: builds its scene.ts,
 * opens it in headless Chrome with WebGL on the GPU (launchWebGL), checks
 * the renderer (software only when allowed) and prints its name, then
 * checks the contract. `timeouts` replaces FRAME_TIMEOUTS (tests).
 */
export async function openFrameScene(
  project: ProjectConfig,
  name: string,
  opts: {
    viewport: { width: number; height: number };
    scale: number;
    ss: number;
    headlines: boolean;
    allowSoftware: boolean;
    timeouts?: { first: number; frame: number };
  },
): Promise<FrameScene> {
  const file = sceneFile(project.dir, name);
  if (!existsSync(file)) throw new Error(`No scene ${path.relative(process.cwd(), file)}.`);
  // Only a scene.ts needs building: a seek scene without one never loads esbuild.
  if (existsSync(path.join(path.dirname(file), "scene.ts"))) {
    const { buildScene } = await import("../../core/scene3d-build.ts");
    await buildScene(project.dir, name);
  }
  const { browser, renderer } = await launchWebGL(opts.allowSoftware);
  try {
    console.log(`WebGL: ${renderer}`);
    if (/^none$/i.test(renderer)) {
      throw new Error(
        opts.allowSoftware
          ? "WebGL 2 is not available in this Chrome, not even in software (SwiftShader), so a 3D scene cannot be drawn. Check that Chrome can start with GPU access here."
          : "WebGL 2 is not available in this Chrome, so a 3D scene cannot be drawn. Check that Chrome runs with GPU access (or SwiftShader with --allow-software).",
      );
    }
    if (isSoftwareRenderer(renderer) && !opts.allowSoftware) {
      throw new Error(
        `WebGL runs in software here (${renderer}). Use a computer with a GPU, or pass --allow-software (REC_ALLOW_SOFTWARE=1) to render anyway, slowly.`,
      );
    }
    const context = await browser.newContext({
      viewport: { width: Math.round(opts.viewport.width), height: Math.round(opts.viewport.height) },
      deviceScaleFactor: opts.scale,
      colorScheme: project.colorScheme,
      locale: project.locale ?? "en-US",
    });
    const page = await context.newPage();
    // A crashed page (out of memory, a GPU reset) answers nothing: the frame being drawn fails at once.
    let crashed = false;
    const crash = new Promise<never>((_, reject) =>
      page.once("crash", () => {
        crashed = true;
        reject(new Error("The scene page crashed."));
      }),
    );
    crash.catch(() => {});
    await blockNetwork(page);
    await page.goto(`${pathToFileURL(file).href}?record&ss=${opts.ss}${opts.headlines ? "&headlines" : ""}`);
    const declared = await page.evaluateHandle(() => (window as unknown as { runcastScene?: unknown }).runcastScene);
    const problems = await page.evaluate(sceneProblems, declared);
    if (problems.length === 0 && !(await page.evaluate((scene) => typeof (scene as { seek?: unknown }).seek === "function", declared))) {
      problems.push("seek(ms) is missing: the kit calls it to draw each frame.");
    }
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
    const timeouts = opts.timeouts ?? FRAME_TIMEOUTS;
    let drawn = 0;
    return {
      renderer,
      duration,
      beats,
      async shot(ms, frame) {
        const at = `${Math.round(ms * 100) / 100} ms`;
        const label = frame ? `Frame ${frame.index + 1} of ${frame.count} (${at})` : `The frame at ${at}`;
        const limit = drawn++ === 0 ? timeouts.first : timeouts.frame;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new Error(
                  `${label} did not draw within ${Math.round(limit / 100) / 10} s: the GPU stopped answering ` +
                    "(did the computer sleep, or the GPU reset?), or a texture or clip in the scene never loaded. Run it again.",
                ),
              ),
            limit,
          );
        });
        // A seek cannot be cancelled: after a timeout or a crash it settles when the browser closes.
        const work = (async () => {
          await page.evaluate(
            (t) => (window as unknown as { runcastScene: { seek(ms: number): Promise<void> } }).runcastScene.seek(t),
            ms,
          );
          return page.screenshot({ type: "png", timeout: limit });
        })();
        work.catch(() => {});
        try {
          return await Promise.race([work, late, crash]);
        } catch (error) {
          if (crashed) {
            throw new Error(
              `${label} was not drawn: Chrome's scene page crashed (out of memory or GPU memory, or the GPU reset). ` +
                "Run it again; if it crashes again, try REC_FRAME_SS=1.",
            );
          }
          throw error;
        } finally {
          clearTimeout(timer);
        }
      },
      close: () => browser.close(),
    };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

/**
 * Captures a scene with seek frame by frame into .captures/scene-<name>/:
 * every frame drawn, screenshotted and piped to ffmpeg (capture/screen.mp4,
 * near-lossless), the first and last frames held for LEAD_MS on whole frames (frameLead), then the files
 * a tab capture of a scene writes. scene.json is written last: a capture that
 * fails leaves none. `name` may carry "@headlines".
 */
export async function recordFrameCapture(
  project: ProjectConfig,
  name: string,
  opts: {
    viewport: { width: number; height: number };
    format?: string;
    fps: number;
    draft?: boolean;
    allowSoftware?: boolean;
  },
): Promise<SceneCaptureInfo> {
  const draft = opts.draft ?? false;
  const fps = draft ? opts.fps / 2 : opts.fps;
  const { scale, ss } = frameSettings(opts.format, opts.viewport, draft);
  const headlines = name.endsWith("@headlines");
  const root = sceneCaptureRoot(project.dir, name);
  const captureDir = path.join(root, "capture");
  rmSync(root, { recursive: true, force: true });
  const scene = await openFrameScene(project, name, {
    viewport: opts.viewport,
    scale,
    ss,
    headlines,
    allowSoftware: opts.allowSoftware ?? false,
  });
  let encoder: ChildProcessByStdio<Writable, null, Readable> | undefined;
  try {
    mkdirSync(captureDir, { recursive: true });
    const ffmpeg = spawn(
      "ffmpeg",
      [
        "-v", "error", "-y",
        "-f", "image2pipe", "-framerate", String(fps), "-i", "-",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "6", "-pix_fmt", "yuv444p",
        path.join(captureDir, "screen.mp4"),
      ],
      { stdio: ["pipe", "ignore", "pipe"] },
    );
    encoder = ffmpeg;
    let stderr = "";
    ffmpeg.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    // A write after ffmpeg has gone fails here, and the exit below says why.
    ffmpeg.stdin.on("error", () => {});
    const finished = new Promise<void>((resolve, reject) => {
      ffmpeg.on("error", (error) => reject(new Error(`ffmpeg could not start (is it installed?): ${error.message}`)));
      ffmpeg.on("close", (code) =>
        code === 0 ? resolve() : reject(new Error(`ffmpeg could not encode the scene's frames:\n${stderr.trim()}`)),
      );
    });
    finished.catch(() => {});
    const write = async (png: Buffer) => {
      if (ffmpeg.exitCode !== null) await finished;
      if (!ffmpeg.stdin.write(png)) await Promise.race([once(ffmpeg.stdin, "drain"), finished]);
    };

    const times = frameTimes(scene.duration, fps);
    const lead = frameLead(fps);
    const started = performance.now();
    for (let i = 0; i < times.length; i++) {
      const png = await scene.shot(times[i]!, { index: i, count: times.length });
      const copies = 1 + (i === 0 ? lead.frames : 0) + (i === times.length - 1 ? lead.frames : 0);
      for (let copy = 0; copy < copies; copy++) await write(png);
      const done = i + 1;
      if (done % PROGRESS_EVERY === 0 && done < times.length) {
        const elapsed = (performance.now() - started) / 1000;
        const remaining = (elapsed / done) * (times.length - done);
        console.log(`  ${done}/${times.length} frames, ${Math.round(elapsed)} s, about ${Math.round(remaining)} s left`);
      }
    }
    ffmpeg.stdin.end();
    await finished;

    const { events, steps, info } = frameCaptureFiles({
      name,
      duration: scene.duration,
      beats: scene.beats,
      viewport: opts.viewport,
      scale,
      format: opts.format,
      hash: sceneInputsHash(project.dir, name),
      frames: { fps, ss, draft, headlines, kit: kitId(), renderer: scene.renderer },
      leadMs: lead.ms,
    });
    writeFileSync(path.join(captureDir, "events.json"), JSON.stringify(events));
    writeFileSync(path.join(root, "steps.json"), JSON.stringify(steps, null, 2));
    writeFileSync(path.join(root, "scene.json"), JSON.stringify(info, null, 2));
    return info;
  } catch (error) {
    encoder?.kill("SIGKILL");
    throw error;
  } finally {
    await scene.close();
  }
}

/**
 * Draws one frame three times with others in between and compares them:
 * shots at the middle of the longest beat, 0, the middle, the end, the
 * middle. Identical when the three middle frames are byte-equal; msPerFrame
 * is the mean time of the last four shots (the first also sets the scene
 * up); duration is the scene's length (ms).
 */
export async function checkDeterminism(
  project: ProjectConfig,
  name: string,
  opts: { viewport: { width: number; height: number }; format?: string; allowSoftware?: boolean },
): Promise<{
  at: number;
  identical: boolean;
  /** How the middle frames differ, one line per pair (empty when identical). */
  differences: Array<string>;
  renderer: string;
  msPerFrame: number;
  duration: number;
}> {
  const { scale, ss } = frameSettings(opts.format, opts.viewport);
  const scene = await openFrameScene(project, name, {
    viewport: opts.viewport,
    scale,
    ss,
    headlines: name.endsWith("@headlines"),
    allowSoftware: opts.allowSoftware ?? false,
  });
  try {
    let at = scene.duration / 2;
    let longest = -1;
    scene.beats.forEach((beat, i) => {
      const end = scene.beats[i + 1]?.at ?? scene.duration;
      if (end - beat.at > longest) {
        longest = end - beat.at;
        at = beat.at + (end - beat.at) / 2;
      }
    });
    // The first shot also sets the scene up (renderer, fonts, build(), shaders): only the four after it are timed.
    const times = [at, 0, at, scene.duration, at];
    const shots: Array<Buffer> = [await scene.shot(at, { index: 0, count: times.length })];
    const started = performance.now();
    for (let i = 1; i < times.length; i++) shots.push(await scene.shot(times[i]!, { index: i, count: times.length }));
    const msPerFrame = (performance.now() - started) / (shots.length - 1);
    const identical = shots[0].equals(shots[2]) && shots[0].equals(shots[4]);
    const differences: Array<string> = [];
    if (!identical) {
      const { frameDiff, describeDiff } = await import("./frame-diff.ts");
      differences.push(describeDiff("1st", "3rd", await frameDiff(shots[0], shots[2])));
      differences.push(describeDiff("3rd", "5th", await frameDiff(shots[2], shots[4])));
    }
    return { at, identical, differences, renderer: scene.renderer, msPerFrame, duration: scene.duration };
  } finally {
    await scene.close();
  }
}
