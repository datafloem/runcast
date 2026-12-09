// `scene screens <name>`: captures the app screens a 3D scene lists in its
// contract (`screens: [{ id, route, size?, clip?, steps? }]`) from the
// running app into scenes/<name>/screens/: a still as <id>.png, a clip as
// <id>.webm (VP9 at 30 fps, the rate screenTexture seeks by default). Only
// when asked: no other command calls it, so a scene does not change when
// the app does.
//
// The app opens in the project's browser (REC_CHANNEL), signed in from the
// saved session when there is one; only URLs under the base URL are opened.
// Loaded after the project's .env.local (scripts/scene.ts): core/mode.ts is
// imported when a capture starts.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type Browser, type Page } from "@playwright/test";
import type { CaptureFile } from "../core/capture-log.ts";
import { kitCommand, type ProjectConfig } from "../core/project.ts";
import { sceneBase, sceneFile, sceneProblems, type ScreenAction, type ScreenShot } from "../core/scene-contract.ts";
import {
  onSignInPath,
  readSession,
  restoreSessionStorage,
  storageStateFor,
  type SessionFile,
} from "../core/session.ts";
import {
  blockNetwork,
  captureChannel,
  sizeWindow,
  TabCapture,
  TAB_CAPTURE_ARGS,
  TAB_CAPTURE_IGNORED_ARGS,
} from "../core/tab-capture.ts";
import { settle, trackRequests } from "./explore/settle.ts";

/** Device pixels per CSS pixel of a captured screen: sharp on a monitor seen up close. */
const SCREEN_SCALE = 2;
/** A clip's frame rate: screenTexture's default. */
const CLIP_FPS = 30;
/** Recorded past a clip's end, so its last frame is in the recording. */
const CLIP_TAIL_MS = 300;
/** Other files a screen's id may have in screens/ (screenTexture's lookup): replaced by the capture. */
const SCREEN_FILES = ["png", "jpg", "webp", "webm", "mp4"];

/**
 * The URL a screen's route opens: the route joined to the base URL, under
 * its path ("/orders" with http://host/app is http://host/app/orders).
 * Refuses a route that would leave the base URL's origin ("//host/…") or
 * climb out of its path (a ".." segment, also written "%2e%2e").
 */
export function screenUrl(baseURL: string, route: string): string {
  const leaves = () =>
    new Error(`The route "${route}" would leave the app: use a path in it, like "/orders".`);
  if (/^[/\\]{2}/.test(route)) throw leaves();
  const segments = route.split(/[?#]/, 1)[0]!.split(/[/\\]/);
  if (segments.some((segment) => segment.replace(/%2e/gi, ".") === "..")) {
    throw new Error(`The route "${route}" climbs out of the app's path (".."): use a path under it, like "/orders".`);
  }
  const base = new URL(baseURL);
  if (!base.pathname.endsWith("/")) base.pathname = `${base.pathname}/`;
  base.search = "";
  base.hash = "";
  const url = new URL(route.replace(/^\/+/, ""), base);
  if (url.origin !== base.origin) throw leaves();
  return url.href;
}

/** The screens a 3D scene lists, read from its page as the kit reads its beats. */
async function sceneScreens(browser: Browser, project: ProjectConfig, name: string): Promise<Array<ScreenShot>> {
  const base = sceneBase(name);
  const file = sceneFile(project.dir, base);
  const { buildScene } = await import("../core/scene3d-build.ts");
  await buildScene(project.dir, base);
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await blockNetwork(page);
    await page.goto(`${pathToFileURL(file).href}?record`);
    const declared = await page.evaluateHandle(() => (window as unknown as { runcastScene?: unknown }).runcastScene);
    const problems = await page.evaluate(sceneProblems, declared);
    if (problems.length > 0) {
      throw new Error(`${path.relative(process.cwd(), file)} does not keep the scene contract:\n- ${problems.join("\n- ")}`);
    }
    const screens = await page.evaluate(
      () => (window as unknown as { runcastScene: { screens?: Array<ScreenShot> } }).runcastScene.screens ?? [],
    );
    if (screens.length === 0) {
      throw new Error(`scenes/${base}/scene.ts lists no screens: add screens: [{ id, route }] to defineScene3d.`);
    }
    return screens;
  } finally {
    await context.close();
  }
}

/** Runs one step of a screen in the page. */
async function runStep(page: Page, step: ScreenAction): Promise<void> {
  if ("click" in step) await page.locator(step.click).first().click();
  else if ("fill" in step) await page.locator(step.fill).first().fill(step.value);
  else if ("press" in step) await page.keyboard.press(step.press);
  else await page.waitForTimeout(step.wait);
}

/** Throws when the page has left the base URL's origin (a step followed a link out of the app). */
function assertInApp(page: Page, screen: ScreenShot, baseURL: string): void {
  if (new URL(page.url()).origin !== new URL(baseURL).origin) {
    throw new Error(`screen "${screen.id}": the page left the app (${page.url()}).`);
  }
}

/** A path without its trailing slashes, for comparing where a page landed with where it was sent. */
function samePath(a: URL, b: URL): boolean {
  return a.pathname.replace(/\/+$/, "") === b.pathname.replace(/\/+$/, "");
}

/**
 * Why the page a route opened is not the screen, judged by where it landed:
 * another origin (an identity provider, or a redirect out of the app); the
 * sign-in page learnt when the session was saved, when the route did not ask
 * for it; or, without that sign-in page, a password field on a page the app
 * redirected to. A password field at the requested route itself (a sign-up
 * or change-password screen) is the screen. Null when it is the screen.
 */
async function landingProblem(
  page: Page,
  requested: URL,
  route: string,
  project: ProjectConfig,
  session: SessionFile | null,
): Promise<string | null> {
  const landed = new URL(page.url());
  if (landed.origin !== requested.origin) return `${route} sent the browser to ${landed.origin}, outside the app.`;
  const signInNeeded = `${route} needs a signed-in session: run ${kitCommand(project.dir)} session first.`;
  const signIn = session?.signIn ?? null;
  if (signIn) return onSignInPath(landed, signIn) && !onSignInPath(requested, signIn) ? signInNeeded : null;
  if (samePath(landed, requested)) return null;
  const password = await page
    .locator('input[type="password"]')
    .first()
    .isVisible()
    .catch(() => false);
  return password ? signInNeeded : null;
}

/** Removes the other files of a screen's id, which screenTexture could pick instead of the capture. */
function replaceOthers(folder: string, id: string, keep: string): void {
  for (const extension of SCREEN_FILES) {
    const file = path.join(folder, `${id}.${extension}`);
    if (file !== keep && existsSync(file)) {
      rmSync(file);
      console.log(`  removed ${path.relative(process.cwd(), file)} (replaced by the capture)`);
    }
  }
}

/**
 * Cuts `seconds` from recording time `fromMs` out of a tab capture and
 * encodes them as VP9 at 30 fps without sound: exactly round(seconds * 30)
 * frames, the last one held if the page sent no newer frame.
 */
async function encodeClip(captureDir: string, fromMs: number, seconds: number, out: string): Promise<void> {
  const events = JSON.parse(readFileSync(path.join(captureDir, "events.json"), "utf-8")) as CaptureFile;
  // Recording time r is at r - startMs in the file.
  const offset = (fromMs - events.video.startMs) / 1000;
  const filters: Array<string> = [];
  if (offset < 0) filters.push(`tpad=start_duration=${(-offset).toFixed(3)}:start_mode=clone`);
  filters.push(`fps=${CLIP_FPS}:round=up`);
  if (offset > 0) filters.push(`trim=start=${offset.toFixed(3)}`, "setpts=PTS-STARTPTS");
  filters.push(`tpad=stop_mode=clone:stop_duration=${seconds}`);
  const partial = `${out}.part`;
  const args = [
    "-v", "error", "-y",
    "-i", path.join(captureDir, events.video.file),
    "-an", "-vf", filters.join(","),
    "-frames:v", String(Math.round(seconds * CLIP_FPS)), "-r", String(CLIP_FPS),
    "-c:v", "libvpx-vp9", "-crf", "30", "-b:v", "0", "-pix_fmt", "yuv420p",
    "-deadline", "good", "-cpu-used", "4", "-row-mt", "1",
    "-f", "webm", partial,
  ];
  await new Promise<void>((resolve, reject) => {
    const ffmpeg = spawn("ffmpeg", args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    ffmpeg.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    ffmpeg.on("error", (error) => reject(new Error(`ffmpeg could not start (is it installed?): ${error.message}`)));
    ffmpeg.on("close", (code) =>
      code === 0 ? resolve() : reject(new Error(`ffmpeg could not encode the screen clip:\n${stderr.trim()}`)),
    );
  }).catch((error: unknown) => {
    rmSync(partial, { force: true });
    throw error;
  });
  renameSync(partial, out);
}

/** Captures one screen into `folder`; returns the file written. */
async function captureScreen(
  browser: Browser,
  project: ProjectConfig,
  session: SessionFile | null,
  screen: ScreenShot,
  size: { width: number; height: number },
  folder: string,
): Promise<string> {
  // captureScreens stops first in a project with no app.
  const baseURL = project.baseURL!;
  const url = screenUrl(baseURL, screen.route);
  const origin = new URL(baseURL).origin;
  const seed = project.localStorage ?? {};
  const context = await browser.newContext({
    viewport: null,
    locale: project.locale ?? "en-US",
    colorScheme: project.colorScheme,
    storageState: session
      ? storageStateFor(session, baseURL, seed)
      : { cookies: [], origins: [{ origin, localStorage: Object.entries(seed).map(([name, value]) => ({ name, value })) }] },
  });
  try {
    if (session) await restoreSessionStorage(context, session);
    const page = await context.newPage();
    // A window the app's page opens (a target=_blank link, window.open) is closed at once:
    // the screen is captured from one page, and no other page goes unchecked. (Not every new
    // page in the context: a clip's tab capture opens its own recorder page.)
    page.on("popup", (opened) => {
      console.log(`  screen "${screen.id}": closed a window a step opened`);
      opened.close().catch(() => {});
    });
    trackRequests(page);
    await sizeWindow(page, size);
    try {
      await page.goto(url, { waitUntil: "domcontentloaded" });
    } catch (error) {
      const reason = (error instanceof Error ? error.message : String(error)).split("\n")[0];
      throw new Error(`Could not open ${url} (${reason}): is the app running?`);
    }
    await settle(page);
    const problem = await landingProblem(page, new URL(url), screen.route, project, session);
    if (problem) throw new Error(problem);
    for (const [index, step] of (screen.steps ?? []).entries()) {
      try {
        await runStep(page, step);
      } catch (error) {
        const reason = (error instanceof Error ? error.message : String(error)).split("\n")[0];
        throw new Error(`screen "${screen.id}": step ${index + 1} (${JSON.stringify(step)}) failed: ${reason}`);
      }
      // Checked after every step: a later step never types into a page outside the app.
      assertInApp(page, screen, baseURL);
    }

    if (screen.clip === undefined) {
      if (screen.steps?.length) await settle(page);
      assertInApp(page, screen, baseURL);
      const out = path.join(folder, `${screen.id}.png`);
      writeFileSync(out, await page.screenshot({ type: "png", animations: "disabled" }));
      replaceOthers(folder, screen.id, out);
      return out;
    }

    const captureDir = mkdtempSync(path.join(tmpdir(), "runcast-screen-"));
    try {
      const capture = new TabCapture(page, captureDir, `screen-${screen.id}`, { scale: SCREEN_SCALE, stage: false });
      await capture.start();
      const from = capture.now();
      await new Promise((done) => setTimeout(done, screen.clip! * 1000 + CLIP_TAIL_MS));
      await capture.stop();
      assertInApp(page, screen, baseURL);
      const out = path.join(folder, `${screen.id}.webm`);
      await encodeClip(captureDir, from, screen.clip, out);
      replaceOthers(folder, screen.id, out);
      return out;
    } finally {
      rmSync(captureDir, { recursive: true, force: true });
    }
  } finally {
    await context.close();
  }
}

/**
 * Captures the app screens scenes/<name>/scene.ts lists (or only those named
 * in `only`) into scenes/<name>/screens/ and returns the files written. A
 * still is the page at its `size` (default the project's page size) at
 * device scale 2, settled, after its steps; a clip is `clip` seconds of the
 * same page after its steps, in a tab capture.
 */
export async function captureScreens(
  project: ProjectConfig,
  name: string,
  opts: { only?: Array<string> } = {},
): Promise<Array<string>> {
  const base = sceneBase(name);
  if (!project.baseURL) {
    throw new Error(
      `This project has no app (recording.config.ts has no baseURL): put images or clips in scenes/${base}/screens/, or draw the screen in scene.ts.`,
    );
  }
  const file = sceneFile(project.dir, base);
  if (!existsSync(file)) throw new Error(`No scene ${path.relative(process.cwd(), file)}.`);
  if (!existsSync(path.join(path.dirname(file), "scene.ts"))) {
    throw new Error(`${base} is a 2D scene: screens are for 3D scenes (scene.ts with screens).`);
  }
  // After the project's .env.local is loaded (REC_PAGE_SIZE, REC_PAGE_WIDTH).
  const { pageSize } = await import("../core/mode.ts");
  const browser = await chromium.launch({
    channel: captureChannel(),
    headless: true,
    args: [...TAB_CAPTURE_ARGS, `--force-device-scale-factor=${SCREEN_SCALE}`],
    ignoreDefaultArgs: [...TAB_CAPTURE_IGNORED_ARGS],
  });
  try {
    const listed = await sceneScreens(browser, project, base);
    let screens = listed;
    if (opts.only) {
      const ids = listed.map((screen) => screen.id);
      const unknown = opts.only.find((id) => !ids.includes(id));
      if (unknown !== undefined) {
        throw new Error(`No screen "${unknown}" in scenes/${base}/scene.ts: its screens are ${ids.join(", ")}.`);
      }
      screens = listed.filter((screen) => opts.only!.includes(screen.id));
    }
    // Every route is checked before the app opens.
    for (const screen of screens) screenUrl(project.baseURL, screen.route);
    const session = readSession(project.dir);
    const folder = path.join(project.dir, "scenes", base, "screens");
    mkdirSync(folder, { recursive: true });
    const files: Array<string> = [];
    for (const screen of screens) {
      console.log(`Screen ${screen.id}: ${screen.route}${screen.clip === undefined ? "" : ` (${screen.clip} s clip)`}`);
      files.push(await captureScreen(browser, project, session, screen, screen.size ?? pageSize, folder));
    }
    return files;
  } finally {
    await browser.close();
  }
}
