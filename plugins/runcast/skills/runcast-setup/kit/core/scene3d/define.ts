// defineScene3d: wires a scene's camera, set and effects to the scene
// contract. window.runcastScene is set at once (the take's contract check
// reads it right after load, with no GPU work); the renderer, the brand,
// fonts and build() come on the first seek or start. Each seek draws the
// frame from its time alone: the runtime keeps no state between frames.
//
// Query parameters: ?record (the kit drives it; otherwise it plays in a
// loop), ?headlines (show the headlines), ?ss=<n> (WebGL supersampling,
// default 2), ?t=<ms> (seek there on load: a still in a browser).
import * as THREE from "three";
import { faceTags } from "./labels.ts";
import { filesUnder, fileBytes, setWorldName } from "./files.ts";
import { updateEffects } from "./fx.ts";
import { mountHeadlines, type Headline } from "./headlines.ts";
import type { ScreenShot } from "../scene-contract.ts";
import { useRenderer } from "./parts.ts";
import { syncScreens } from "./screens.ts";
import { createPost, DEFAULT_LOOK, LAYER_FX, LAYER_GLASS, LAYER_LABEL, type Look } from "./post.ts";
import { mulberry32 } from "./rng.ts";
import { beatProblems, cameraAt, worldProblem, type CameraKey } from "./timeline.ts";

export interface Scene3d {
  /** Length in ms. */
  duration: number;
  /** Where the picture settles: each beat ends on a camera hold. */
  beats: Array<{ id: string; at: number }>;
  camera: Array<CameraKey>;
  /** The shared set in worlds/<world>/ (a string literal: the build reads it). */
  world?: string;
  /** CSS colour the picture is cleared to; default "#0b0d12". */
  background?: string;
  /** Builds the set, once, before the first frame. */
  build(ctx: Scene3dContext): void | Promise<void>;
  /** A beat's effects at `t` ms: a pure function of t. */
  update?(t: number, ctx: Scene3dContext): void;
  headlines?: Array<Headline>;
  /** App screens the scene shows: the CLI records each one and hands it to the scene as a video. */
  screens?: Array<ScreenShot>;
  look?: Partial<Look>;
}

export interface Scene3dContext {
  THREE: typeof THREE;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  /** From --runcast-brand and --runcast-logo. The logo is for HTML only: a file:// image would taint WebGL. */
  brand: { color: THREE.Color; logoUrl: string | null };
  /** The page in CSS pixels. */
  size: { width: number; height: number };
  /** A seeded random generator: numbers in [0, 1). */
  rng(seed: number): () => number;
}

interface Contract {
  duration: number;
  beats: Array<{ id: string; at: number }>;
  start(): void;
  seek(ms: number): Promise<void>;
  problems: Array<string>;
  screens?: Array<ScreenShot>;
}

declare global {
  interface Window {
    runcastScene?: unknown;
  }
}

const DEFAULT_BRAND = "#f97316";
const FONT_TYPES = /\.(woff2?|ttf|otf)$/i;

/** Two animation frames: the drawn frame is then on screen. */
const nextPaint = () => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

function brandOf(): Scene3dContext["brand"] {
  const style = getComputedStyle(document.documentElement);
  const value = style.getPropertyValue("--runcast-brand").trim() || DEFAULT_BRAND;
  const color = new THREE.Color(DEFAULT_BRAND);
  try {
    color.setStyle(value);
  } catch {
    // A colour three.js cannot read keeps the default.
  }
  const logo = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(style.getPropertyValue("--runcast-logo"));
  return { color, logoUrl: logo ? logo[1]! : null };
}

/** The scene's fonts/ files as font faces, named by file ("fonts/Display-Bold.woff2" is "Display-Bold"). */
async function loadFonts(): Promise<void> {
  for (const file of filesUnder("fonts").filter((name) => FONT_TYPES.test(name))) {
    const face = new FontFace(file.split("/").pop()!.replace(FONT_TYPES, ""), fileBytes(file));
    try {
      document.fonts.add(await face.load());
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`The font ${file} does not load (${reason}). Use a .woff2, .woff, .ttf or .otf file.`);
    }
  }
  await document.fonts.ready;
}

function pageStyle(background: string): void {
  const style = document.createElement("style");
  style.textContent =
    `html, body { margin: 0; height: 100%; overflow: hidden; background: ${background}; }\n` +
    `canvas.runcast-scene { position: fixed; inset: 0; width: 100%; height: 100%; display: block; }`;
  document.head.prepend(style);
}

function showError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  let box = document.querySelector<HTMLElement>(".runcast-error");
  if (!box) {
    box = document.createElement("pre");
    box.className = "runcast-error";
    box.setAttribute("role", "alert");
    box.style.cssText =
      "position:fixed;inset:0;margin:0;padding:24px;z-index:2147483647;background:#1d0f10;color:#fff;" +
      "font:14px/1.5 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;overflow:auto;";
    document.body.append(box);
  }
  box.textContent = `The scene could not be drawn.\n\n${message}`;
}

interface Runtime {
  /** Draws the frame at t. */
  draw(t: number): void;
  /** Throws when WebGL lost its context: what is on the canvas is not the frame. */
  check(): void;
}

async function createRuntime(def: Scene3d, params: URLSearchParams): Promise<Runtime> {
  const background = def.background ?? "#0b0d12";
  const look: Look = { ...DEFAULT_LOOK, ...def.look };
  if (document.readyState === "loading") {
    await new Promise((resolve) => document.addEventListener("DOMContentLoaded", resolve, { once: true }));
  }
  const brand = brandOf();
  // Read before build(), which may change brand.color.
  const headlineBrand = { color: brand.color.clone() };
  await loadFonts();
  pageStyle(background);

  const width = innerWidth;
  const height = innerHeight;
  const dpr = devicePixelRatio || 1;
  const canvas = document.createElement("canvas");
  canvas.className = "runcast-scene";
  document.body.prepend(canvas);
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  renderer.setClearColor(new THREE.Color(background), 1);
  // After a GPU reset (the computer slept, a driver restarted) three.js draws nothing and the
  // canvas shows only the background: a frame then fails instead of being captured blank.
  let contextLost = false;
  canvas.addEventListener("webglcontextlost", () => {
    contextLost = true;
  });
  const gl = renderer.getContext();
  const checkContext = () => {
    if (contextLost || gl.isContextLost()) {
      throw new Error(
        "The GPU reset while drawing (WebGL context lost), so the frame would be blank. Did the computer sleep, or did the GPU driver restart? Run it again.",
      );
    }
  };
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const camera = new THREE.PerspectiveCamera(40, width / height, 0.05, 900);
  camera.layers.enable(LAYER_GLASS);
  camera.layers.enable(LAYER_FX);
  camera.layers.enable(LAYER_LABEL);
  const scene = new THREE.Scene();
  const ctx: Scene3dContext = { THREE, scene, camera, renderer, brand, size: { width, height }, rng: mulberry32 };
  useRenderer(renderer);
  try {
    await def.build(ctx);
  } finally {
    useRenderer(null);
  }
  // Glass and effects are drawn in a pass of their own layers: lights must reach them too.
  scene.traverse((object) => {
    if ((object as THREE.Light).isLight) object.layers.enableAll();
  });

  const max = renderer.capabilities.maxTextureSize;
  const wanted = Number(params.get("ss") ?? 2);
  const ss = Math.min(Number.isFinite(wanted) && wanted > 0 ? Math.min(wanted, 4) : 2, max / (width * dpr), max / (height * dpr));
  const post = createPost(renderer, scene, camera, { width: width * dpr, height: height * dpr, ss, look });
  const headlines = params.has("headlines") && def.headlines?.length ? mountHeadlines(def.headlines, headlineBrand) : null;

  checkContext();
  const draw = (t: number) => {
    checkContext();
    const pose = cameraAt(def.camera, t);
    camera.position.set(...pose.pos);
    camera.fov = pose.fov;
    camera.updateProjectionMatrix();
    camera.lookAt(...pose.look);
    camera.updateMatrixWorld();
    updateEffects(t);
    def.update?.(t, ctx);
    faceTags(camera);
    headlines?.update(t);
    // The grain changes 60 times a second of scene time, whatever the capture's frame rate.
    post.render(pose, Math.round((t * 60) / 1000));
    checkContext();
  };
  return { draw, check: checkContext };
}

/** Declares a 3D scene: sets window.runcastScene now, draws on the first seek or start. */
export function defineScene3d(def: Scene3d): void {
  const params = new URLSearchParams(location.search);
  const duration = def.duration;
  // Guarded so a scene missing a list still sets the contract, and the check names what is wrong.
  const beats = (Array.isArray(def.beats) ? def.beats : []).map((beat) => ({ id: beat.id, at: beat.at }));
  const keys = Array.isArray(def.camera) ? def.camera : [];
  setWorldName(def.world);

  let loading: Promise<Runtime> | null = null;
  const load = () =>
    (loading ??= createRuntime({ ...def, camera: keys }, params).catch((error: unknown) => {
      showError(error);
      throw error;
    }));

  // Draws the frame at ms: every screen shows t (clips seeked, drawn screens drawn) before the frame renders.
  const render = async (ms: number) => {
    const { draw } = await load();
    const t = Math.min(duration, Math.max(0, Number.isFinite(ms) ? ms : 0));
    try {
      await syncScreens(t);
      draw(t);
    } catch (error) {
      showError(error);
      throw error;
    }
  };
  // The kit's frame capture bounds each seek (FRAME_TIMEOUTS in frame-capture.ts): a GPU that stops
  // answering fails the frame there. A context lost while the frame reached the screen fails it here.
  const seek = async (ms: number) => {
    await render(ms);
    await nextPaint();
    try {
      (await load()).check();
    } catch (error) {
      showError(error);
      throw error;
    }
  };

  // Live playback for a person: rAF timestamps drive the frames; nothing reads the clock otherwise.
  // A frame still waiting on a clip's seek is not overtaken: that tick is skipped.
  let playing = 0;
  let busy = false;
  const start = () => {
    const token = ++playing;
    const loop = !params.has("record");
    let origin: number | null = null;
    const tick = (now: number) => {
      if (token !== playing) return;
      origin ??= now;
      let t = now - origin;
      if (t > duration) {
        if (!loop) {
          seek(duration).catch(() => {});
          return;
        }
        origin = now;
        t = 0;
      }
      if (!busy) {
        busy = true;
        render(t).then(
          () => {
            busy = false;
          },
          () => {
            busy = false;
            playing++;
          },
        );
      }
      requestAnimationFrame(tick);
    };
    load().then(
      () => requestAnimationFrame(tick),
      () => {},
    );
  };

  const problems = beatProblems(beats, keys, duration);
  const world = worldProblem(def.world, globalThis.__runcastWorld);
  if (world) problems.push(world);
  const contract: Contract = { duration, beats, start, seek, problems };
  if (def.screens !== undefined) contract.screens = def.screens;
  window.runcastScene = contract;

  if (params.has("t")) seek(Number(params.get("t"))).catch(() => {});
  else if (!params.has("record")) start();
}
