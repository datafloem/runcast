// Helpers of a frame-stepped capture of a 3D scene: GPU flags, frame times and
// the files the renderer reads. Imported by scene-capture.ts, which scripts/
// load after .env.local: nothing here may import core/mode.ts.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { CaptureFile } from "../../core/capture-log.ts";
import type { SceneCaptureInfo } from "./scene-capture.ts";

/** Still frame before the scene starts and after it ends, as in the tab capture of a scene. */
export const LEAD_MS = 400;

/** Chromium flags that put WebGL on the GPU; software rendering only when allowed. */
export function gpuArgs(platform: NodeJS.Platform, allowSoftware: boolean): Array<string> {
  const args = ["--ignore-gpu-blocklist", "--enable-gpu-rasterization"];
  if (platform === "darwin") args.push("--use-angle=metal");
  else if (platform === "win32") args.push("--use-angle=d3d11");
  else if (platform === "linux") args.push("--use-angle=vulkan", "--enable-features=Vulkan");
  if (allowSoftware) args.push("--enable-unsafe-swiftshader");
  return args;
}

/** Whether a WebGL renderer name is a software renderer. */
export function isSoftwareRenderer(name: string): boolean {
  return /swiftshader|llvmpipe|softpipe|software|basic render|^none$/i.test(name);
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
  const events: CaptureFile = {
    scenario,
    viewport: input.viewport,
    scale: input.scale,
    durationMs: input.duration + 2 * LEAD_MS,
    video: {
      file: "screen.mp4",
      startMs: 0,
      width: Math.round(input.viewport.width * input.scale),
      height: Math.round(input.viewport.height * input.scale),
    },
    pointer: [],
    focus: [],
    navigations: [],
    spans: [{ kind: "hold", from: LEAD_MS, to: LEAD_MS + input.duration, outMs: input.duration }],
  };
  const steps = {
    scenario,
    captions: false as const,
    compressWaits: false as const,
    format: input.format,
    steps: input.beats.map((beat) => {
      const ms = LEAD_MS + beat.at;
      return { id: beat.id, title: beat.id, seconds: Math.round(ms / 100) / 10, startMs: Math.round(ms) };
    }),
  };
  const info: SceneCaptureInfo = {
    hash: input.hash,
    startMs: LEAD_MS,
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
