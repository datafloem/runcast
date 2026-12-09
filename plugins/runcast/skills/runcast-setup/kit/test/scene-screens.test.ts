// `scene screens`: the app screens a 3D scene lists, captured from the
// made-up customers app (test/explore/server.ts) into the scene's screens/
// folder: a still at twice its page size, a clip as 30 fps VP9.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ProjectConfig } from "../core/project.ts";
import { writeSession } from "../core/session.ts";
import { checkDeterminism } from "../scripts/video/frame-capture.ts";
import { captureScreens, screenUrl } from "../scripts/scene-screens.ts";
import { startSite, type Site } from "./explore/server.ts";

const kitDir = path.resolve(import.meta.dirname, "..");
const fixture = path.join(import.meta.dirname, "scene3d", "orders-wall");
// The project's page size (a screen without its own size), small to keep the clip quick.
const SETTINGS = ["REC_PAGE_SIZE", "REC_PAGE_WIDTH", "REC_FRAME_SCALE", "REC_FRAME_SS"] as const;
const saved = Object.fromEntries(SETTINGS.map((key) => [key, process.env[key]]));
let site: Site;
const dirs: Array<string> = [];

before(async () => {
  process.env.REC_PAGE_SIZE = "640x400";
  delete process.env.REC_PAGE_WIDTH;
  process.env.REC_FRAME_SCALE = "1";
  process.env.REC_FRAME_SS = "1";
  // Signed in only with the session cookie: the customer list needs the saved session.
  site = await startSite();
});
after(async () => {
  await site.close();
  for (const key of SETTINGS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A project with the orders-wall scene, signed in from a saved session unless `signedIn` is false. */
function project(signedIn = true): ProjectConfig {
  const dir = mkdtempSync(path.join(tmpdir(), "runcast-scene-screens-"));
  dirs.push(dir);
  writeFileSync(
    path.join(dir, "recording.config.ts"),
    `export default { dir: import.meta.dirname, name: "Demo", baseURL: ${JSON.stringify(site.url)} };\n`,
  );
  symlinkSync(kitDir, path.join(dir, ".kit"), process.platform === "win32" ? "junction" : "dir");
  mkdirSync(path.join(dir, "scenes"));
  cpSync(fixture, path.join(dir, "scenes", "orders-wall"), { recursive: true });
  if (signedIn) {
    writeSession(dir, {
      version: 1,
      savedAt: new Date().toISOString(),
      signIn: { origin: site.url, pathPattern: "/login" },
      storageState: {
        cookies: [
          { name: "session", value: "ok", domain: "127.0.0.1", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" },
        ],
        origins: [],
      },
      sessionStorage: [],
    });
  }
  return { dir, name: "Demo", baseURL: site.url };
}

/** A PNG's pixel size, from its header. */
function pngSize(file: string): { width: number; height: number } {
  const bytes = readFileSync(file);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function probe(file: string, entries: string, streams = "v"): string {
  return execFileSync(
    "ffprobe",
    ["-v", "error", "-select_streams", streams, "-show_entries", entries, "-of", "default=nw=1:nk=1", file],
    { encoding: "utf-8" },
  ).trim();
}

function durationOf(file: string): number {
  return Number(probe(file, "format=duration"));
}

test("a route is joined to the base URL, keeping its path, and never leaves its origin", () => {
  assert.equal(screenUrl("http://127.0.0.1:5173", "/orders"), "http://127.0.0.1:5173/orders");
  assert.equal(screenUrl("http://127.0.0.1:5173/", "/orders?page=2"), "http://127.0.0.1:5173/orders?page=2");
  assert.equal(screenUrl("https://example.com/app", "/orders/17"), "https://example.com/app/orders/17");
  assert.equal(screenUrl("https://example.com/app/", "/"), "https://example.com/app/");
  for (const route of ["//example.org/orders", "/\\example.org/orders"]) {
    assert.throws(() => screenUrl("https://example.com/app/", route), /would leave the app/, route);
  }
});

test("a still and a clip are saved into the scene's screens folder", async () => {
  const cfg = project();
  const files = await captureScreens(cfg, "orders-wall");
  assert.deepEqual(files.map((f) => path.basename(f)).sort(), ["list.png", "live.webm"]);
  for (const file of files) assert.equal(path.dirname(file), path.join(cfg.dir, "scenes", "orders-wall", "screens"));
  // The still: its own size at device scale 2, from the signed-in page.
  assert.deepEqual(pngSize(files.find((f) => f.endsWith(".png"))!), { width: 1600, height: 1000 });
  assert.ok(!site.requests.some((r) => r.path === "/login"), "the customer list sent the page to sign in");
  // The clip: the project's page size at scale 2, 1 s at 30 fps, VP9, no sound.
  const clip = files.find((f) => f.endsWith(".webm"))!;
  assert.ok(Math.abs(durationOf(clip) - 1) < 0.2, `clip lasts ${durationOf(clip)} s`);
  assert.equal(probe(clip, "stream=codec_name"), "vp9");
  assert.equal(probe(clip, "stream=r_frame_rate"), "30/1");
  assert.equal(probe(clip, "stream=width,height"), "1280\n800");
  assert.equal(probe(clip, "stream=index", "a"), "");
  // The scene draws with them.
  const result = await checkDeterminism(cfg, "orders-wall", { viewport: { width: 480, height: 270 }, allowSoftware: true });
  assert.ok(result.identical, `frame ${result.at} differs`);
});

test("--only captures just the named screen", async () => {
  const cfg = project();
  const files = await captureScreens(cfg, "orders-wall", { only: ["list"] });
  assert.deepEqual(files.map((f) => path.basename(f)), ["list.png"]);
  const folder = path.join(cfg.dir, "scenes", "orders-wall", "screens");
  assert.deepEqual(readdirSync(folder), ["list.png"]);
  assert.ok(!existsSync(path.join(folder, "live.webm")));
});

test("--only names a screen the scene does not list", async () => {
  await assert.rejects(
    captureScreens(project(), "orders-wall", { only: ["list", "orders"] }),
    /No screen "orders" in scenes\/orders-wall\/scene\.ts: its screens are list, live\./,
  );
});

test("a route that lands on the sign-in page asks for a saved session", async () => {
  const cfg = project(false);
  await assert.rejects(
    captureScreens(cfg, "orders-wall", { only: ["list"] }),
    /\/app\/customers needs a signed-in session: run node \S*\.kit[\\/]cli\.ts session first\./,
  );
  assert.ok(!existsSync(path.join(cfg.dir, "scenes", "orders-wall", "screens", "list.png")));
});

test("a project without an app has nothing to capture", async () => {
  const cfg = { ...project(), baseURL: "" };
  await assert.rejects(
    captureScreens(cfg, "orders-wall"),
    {
      message:
        "This project has no app (no baseURL in recording.config.ts): put images or clips in scenes/orders-wall/screens/, or draw the screen in scene.ts.",
    },
  );
});
