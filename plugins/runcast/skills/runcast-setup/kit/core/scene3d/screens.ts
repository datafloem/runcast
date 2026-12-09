// Screens: pictures for monitors and walls (screen({ texture })). A screen
// is a file in the scene's screens/ (an image, or a clip seeked to scene
// time, never played) or a canvas drawn from t. Before each frame the
// runtime calls syncScreens(t): every clip shows the frame at t and every
// drawn screen is drawn again, so a frame depends on its time alone.
import * as THREE from "three";
import { blobUrl, hasFile, sceneName } from "./files.ts";
import { bitmapTexture } from "./images.ts";

const IMAGES: Array<[string, string]> = [
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["webp", "image/webp"],
];
const VIDEOS: Array<[string, string]> = [
  ["webm", "video/webm"],
  ["mp4", "video/mp4"],
];
// A clip that never loads, or a frame that never shows, is an error, not a hung capture. Well
// under the capture's own bound on a frame (FRAME_TIMEOUTS in frame-capture.ts), so this message wins.
const CLIP_TIMEOUT_MS = 30_000;

interface Clip {
  video: HTMLVideoElement;
  texture: THREE.VideoTexture;
  file: string;
  fps: number;
  /** The time (s) the video was last seeked to. */
  shown: number;
}

interface Drawn {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  draw(ctx: CanvasRenderingContext2D, t: number): void;
}

const clips: Array<Clip> = [];
const drawn: Array<Drawn> = [];

/**
 * Resolves on the video's `event`; rejects on its `error`, or with `late`
 * after CLIP_TIMEOUT_MS. Either way its listeners are removed.
 */
function once(video: HTMLVideoElement, event: string, file: string, late: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      video.removeEventListener(event, done);
      video.removeEventListener("error", failed);
    };
    const done = () => {
      stop();
      resolve();
    };
    const failed = () => {
      stop();
      reject(clipError(video, file));
    };
    const timer = setTimeout(() => {
      stop();
      reject(new Error(late));
    }, CLIP_TIMEOUT_MS);
    video.addEventListener(event, done);
    video.addEventListener("error", failed);
  });
}

function clipError(video: HTMLVideoElement, file: string): Error {
  const reason = video.error?.message || `media error ${video.error?.code ?? "unknown"}`;
  const hint = file.endsWith(".mp4")
    ? " An .mp4 (H.264) plays only in Google Chrome, not in Playwright's Chromium: use a .webm (VP9) clip."
    : " Use a .webm (VP9) clip.";
  return new Error(`The screen clip ${file} does not play in this browser (${reason}).${hint}`);
}

async function seekClip(clip: Clip, t: number): Promise<void> {
  const frame = 1 / clip.fps;
  // Clamped to the last frame, never wrapped; then the centre of that frame.
  const seconds = Math.max(0, Math.min(t / 1000, clip.video.duration - frame));
  const target = (Math.floor(seconds * clip.fps + 1e-6) + 0.5) / clip.fps;
  if (target === clip.shown) return;
  const { video } = clip;
  const late = `The screen clip ${clip.file} did not show its frame at ${target.toFixed(3)} s within ${CLIP_TIMEOUT_MS / 1000} s.`;
  // The video has presented the new frame (requestVideoFrameCallback), or after `seeked` where it cannot tell.
  let callback: number | undefined;
  const presented =
    "requestVideoFrameCallback" in video
      ? new Promise<void>((resolve) => {
          callback = video.requestVideoFrameCallback(() => resolve());
        })
      : Promise.resolve();
  const seeked = once(video, "seeked", clip.file, late);
  video.currentTime = target;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(late)), CLIP_TIMEOUT_MS);
  });
  try {
    await Promise.race([Promise.all([presented, seeked]), timedOut]);
  } finally {
    clearTimeout(timer);
    if (callback !== undefined) video.cancelVideoFrameCallback(callback);
  }
  clip.shown = target;
  clip.texture.needsUpdate = true;
}

async function clipTexture(file: string, type: string, fps: number): Promise<THREE.VideoTexture> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  // In the page, behind the scene's opaque canvas: the browser presents the frames of a video it shows.
  video.style.cssText = "position:fixed;left:0;top:0;width:2px;height:2px;z-index:-1;pointer-events:none;";
  document.body.append(video);
  const loaded = once(video, "loadeddata", file, `The screen clip ${file} did not load within ${CLIP_TIMEOUT_MS / 1000} s.`);
  video.src = blobUrl(file, type);
  await loaded;
  if (!Number.isFinite(video.duration)) {
    // A clip recorded without a duration (MediaRecorder): seeking past its end makes the browser find it.
    const found = once(video, "seeked", file, `The screen clip ${file} did not give its length within ${CLIP_TIMEOUT_MS / 1000} s.`);
    video.currentTime = 1e9;
    await found;
  }
  const texture = new THREE.VideoTexture(video);
  texture.colorSpace = THREE.SRGBColorSpace;
  clips.push({ video, texture, file, fps, shown: Number.NaN });
  return texture;
}

/**
 * The picture for a screen, from the scene's `screens/<id>.png`, `.jpg` or
 * `.webp` (a still) or `screens/<id>.webm` or `.mp4` (a clip). Call it in
 * build() and pass the texture to screen({ texture }).
 *
 * A clip never plays: before each frame it is seeked to the centre of its
 * frame at scene time t (`fps` is the clip's frame rate, default 30, which
 * the browser cannot read from the file). Past its end it holds its last
 * frame. Use `.webm` (VP9): an `.mp4` (H.264) plays only in Google Chrome,
 * not in Playwright's Chromium.
 */
export async function screenTexture(id: string, opts: { fps?: number } = {}): Promise<THREE.Texture> {
  const fps = opts.fps ?? 30;
  if (!Number.isFinite(fps) || fps <= 0) throw new Error(`screenTexture("${id}"): fps must be a number above 0 (got ${fps}).`);
  for (const [ext] of IMAGES) {
    const file = `screens/${id}.${ext}`;
    if (!hasFile(file)) continue;
    return bitmapTexture(file);
  }
  for (const [ext, type] of VIDEOS) {
    const file = `screens/${id}.${ext}`;
    if (hasFile(file)) return clipTexture(file, type, fps);
  }
  throw new Error(
    `Missing screen "${id}": put screens/${id}.png (or .webm) in the scene's folder, or run scene screens ${sceneName()}.`,
  );
}

/**
 * A screen drawn on a canvas of `width` x `height` pixels: `draw(ctx, t)`
 * paints it for scene time t (ms) on every frame, from t alone (no state
 * kept between calls; the canvas is cleared first). Pass the texture to
 * screen({ texture }).
 */
export function drawnScreen(opts: {
  width: number;
  height: number;
  draw(ctx: CanvasRenderingContext2D, t: number): void;
}): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(opts.width));
  canvas.height = Math.max(1, Math.round(opts.height));
  const ctx = canvas.getContext("2d")!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  drawn.push({ canvas, ctx, texture, draw: opts.draw });
  return texture;
}

/** Shows every screen at scene time t (ms): clips seeked, drawn screens drawn. The runtime awaits it before each frame. */
export async function syncScreens(t: number): Promise<void> {
  for (const screen of drawn) {
    const { canvas, ctx } = screen;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    try {
      screen.draw(ctx, t);
    } finally {
      ctx.restore();
    }
    screen.texture.needsUpdate = true;
  }
  if (clips.length > 0) await Promise.all(clips.map((clip) => seekClip(clip, t)));
}
