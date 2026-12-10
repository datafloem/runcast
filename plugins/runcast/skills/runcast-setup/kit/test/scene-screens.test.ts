// `scene screens`: the app screens a 3D scene lists, captured from the
// made-up customers app (test/explore/server.ts) into the scene's screens/
// folder: a still at twice its page size, a clip as 30 fps VP9.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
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
  // A screen that is a form with a password field (not a sign-in page).
  site.set(
    "/account/password",
    "Change password",
    `<h1>Change password</h1><label>New password <input name="password" type="password"></label>`,
  );
});
beforeEach(() => {
  site.requests.length = 0;
});
after(async () => {
  await site.close();
  for (const key of SETTINGS) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/**
 * A project with the orders-wall scene and `extra` screens added to its
 * contract; signed in from a saved session unless `session` is "none"
 * ("expired": a saved session the app no longer accepts).
 */
function project(session: "valid" | "expired" | "none" = "valid", extra: Array<Record<string, unknown>> = []): ProjectConfig {
  const dir = mkdtempSync(path.join(tmpdir(), "runcast-scene-screens-"));
  dirs.push(dir);
  writeFileSync(
    path.join(dir, "recording.config.ts"),
    `export default { dir: import.meta.dirname, name: "Demo", baseURL: ${JSON.stringify(site.url)} };\n`,
  );
  symlinkSync(kitDir, path.join(dir, ".kit"), process.platform === "win32" ? "junction" : "dir");
  mkdirSync(path.join(dir, "scenes"));
  cpSync(fixture, path.join(dir, "scenes", "orders-wall"), { recursive: true });
  if (extra.length > 0) {
    const scene = path.join(dir, "scenes", "orders-wall", "scene.ts");
    const source = readFileSync(scene, "utf-8");
    writeFileSync(scene, source.replace("screens: [", `screens: [\n    ${extra.map((screen) => JSON.stringify(screen)).join(",\n    ")},`));
  }
  if (session !== "none") {
    writeSession(dir, {
      version: 1,
      savedAt: new Date().toISOString(),
      signIn: { origin: site.url, pathPattern: "/login" },
      storageState: {
        cookies: [
          { name: "session", value: session === "valid" ? "ok" : "old", domain: "127.0.0.1", path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" },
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
  for (const route of ["/../admin", "/orders/../../admin", "/%2e%2e/admin", "/.%2E/admin", "/orders\\..\\..\\admin"]) {
    assert.throws(() => screenUrl("https://example.com/app/", route), /climbs out of the app's path/, route);
  }
  assert.equal(screenUrl("https://example.com/app/", "/orders/..x?q=../"), "https://example.com/app/orders/..x?q=../");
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
  assert.equal(
    execFileSync("ffprobe", ["-v", "error", "-count_frames", "-select_streams", "v", "-show_entries", "stream=nb_read_frames", "-of", "default=nw=1:nk=1", clip], { encoding: "utf-8" }).trim(),
    "30",
  );
  assert.equal(probe(clip, "stream=width,height"), "1280\n800");
  assert.equal(probe(clip, "stream=index", "a"), "");
  // The scene draws with them.
  const result = await checkDeterminism(cfg, "orders-wall", { viewport: { width: 480, height: 270 }, allowSoftware: true });
  assert.ok(result.identical, `frame ${result.at} differs (${result.renderer}): ${result.differences.join("; ")}`);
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
  const cfg = project("none");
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
        "This project has no app (recording.config.ts has no baseURL): put images or clips in scenes/orders-wall/screens/, or draw the screen in scene.ts.",
    },
  );
});

test("an expired session that lands on its sign-in page asks for the session again", async () => {
  await assert.rejects(
    captureScreens(project("expired"), "orders-wall", { only: ["list"] }),
    /\/app\/customers needs a signed-in session: run node \S*\.kit[\\/]cli\.ts session first\./,
  );
});

test("a screen with a password field at its own route is captured, with or without a session", async () => {
  const screen = { id: "password", route: "/account/password", size: { width: 600, height: 400 } };
  for (const session of ["valid", "none"] as const) {
    const files = await captureScreens(project(session, [screen]), "orders-wall", { only: ["password"] });
    assert.deepEqual(files.map((f) => path.basename(f)), ["password.png"], session);
    assert.deepEqual(pngSize(files[0]!), { width: 1200, height: 800 });
  }
});

test("a route the app sends to another origin is refused as outside the app", async () => {
  await assert.rejects(
    captureScreens(project("valid", [{ id: "sso", route: "/sso" }]), "orders-wall", { only: ["sso"] }),
    { message: `/sso sent the browser to ${site.idpUrl}, outside the app.` },
  );
});

test("a step that follows a link out of the app stops the capture", async () => {
  site.set("/leave", "Leave", `<h1>Orders</h1><a id="out" href="${site.idpUrl}/elsewhere">Elsewhere</a>`);
  const cfg = project("valid", [{ id: "leave", route: "/leave", size: { width: 600, height: 400 }, steps: [{ click: "#out" }] }]);
  await assert.rejects(captureScreens(cfg, "orders-wall", { only: ["leave"] }), {
    message: `screen "leave": the page left the app (${site.idpUrl}/elsewhere).`,
  });
  assert.ok(!existsSync(path.join(cfg.dir, "scenes", "orders-wall", "screens", "leave.png")));
});

test("a window a step opens is closed, and the screen is captured from the app's page", async () => {
  site.set("/popup", "Popup", `<h1>Orders</h1><a id="pop" href="${site.idpUrl}/elsewhere" target="_blank">Open</a>`);
  const screen = { id: "popup", route: "/popup", size: { width: 600, height: 400 }, steps: [{ click: "#pop" }] };
  const lines: Array<string> = [];
  const log = console.log;
  console.log = (...args: Array<unknown>) => lines.push(args.join(" "));
  try {
    const files = await captureScreens(project("valid", [screen]), "orders-wall", { only: ["popup"] });
    assert.deepEqual(files.map((f) => path.basename(f)), ["popup.png"]);
  } finally {
    console.log = log;
  }
  assert.ok(lines.includes(`  screen "popup": closed a window a step opened`), lines.join("\n"));
});
