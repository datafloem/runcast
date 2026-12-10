// scene assets: where Blender is looked for, which set a name means, and
// (where Blender is installed) a real build of a tiny set without the bake.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import type { ProjectConfig } from "../core/project.ts";
import { blenderCandidates, findBlender, sceneAssets } from "../scripts/scene-assets.ts";

const blender = findBlender();

let dir: string;
before(() => {
  dir = mkdtempSync(path.join(tmpdir(), "runcast-scene-assets-"));
});
after(() => rmSync(dir, { recursive: true, force: true }));

/** A recording folder with these files (path → content) and optional .env.local. */
function project(name: string, files: Record<string, string>): ProjectConfig {
  const root = path.join(dir, name);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return { dir: root, name: "Demo", baseURL: "http://localhost" };
}

/** Runs `fn` with these environment variables set (undefined: removed), then restores them. */
async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const saved = Object.fromEntries(Object.keys(vars).map((key) => [key, process.env[key]]));
  const apply = (values: Record<string, string | undefined>) => {
    for (const [key, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  apply(vars);
  try {
    return await fn();
  } finally {
    apply(saved);
  }
}

const BUILD = `from bake import add_sky, add_sun
from common import box, empty, join, mat, plane


def build(layout):
    add_sky("afternoon")
    add_sun((1, -2, -1), 3.0)
    floor = plane("floor", 6, 4, (0, 0, 0), mat("floor", "#9a9a94"), facing="+Y")
    counter = box("counter", (2, 1, 0.6), layout["counter"], mat("counter", "#c0603a"))
    empty("anchor_counter", layout["counter"])
    return [join("static_shop", [floor, counter])]
`;

test("Blender is looked for in the setting, on PATH, then where it installs", () => {
  assert.deepEqual(blenderCandidates("darwin", { BLENDER: "/x/blender" }).slice(0, 3), [
    "/x/blender",
    "blender",
    "/Applications/Blender.app/Contents/MacOS/Blender",
  ]);
  assert.ok(blenderCandidates("linux", {}).includes("/snap/bin/blender"));
  assert.deepEqual(blenderCandidates("linux", {}), ["blender", "/snap/bin/blender", "/usr/bin/blender", "/opt/blender/blender"]);
});

test("on Windows, the newest Blender Foundation folder comes first", () => {
  const root = path.join(dir, "Program Files");
  for (const version of ["Blender 4.2", "Blender 4.10", "Blender 3.6", "Other"]) {
    mkdirSync(path.join(root, "Blender Foundation", version), { recursive: true });
  }
  const installed = (version: string) => path.join(root, "Blender Foundation", version, "blender.exe");
  assert.deepEqual(blenderCandidates("win32", { ProgramFiles: root }), [
    "blender",
    installed("Blender 4.10"),
    installed("Blender 4.2"),
    installed("Blender 3.6"),
  ]);
  assert.deepEqual(blenderCandidates("win32", { ProgramFiles: path.join(dir, "nowhere") }), ["blender"]);
});

test("findBlender returns null when nothing runs", () => {
  assert.equal(findBlender({ BLENDER: "/nonexistent/blender", PATH: "" }), null);
});

test("without Blender, scene assets says what to do and downloads nothing", async () => {
  const cfgWithoutBlender = project("no-blender", {
    "scenes/shop/set/build.py": BUILD,
    ".env.local": "BLENDER=/nonexistent\n",
  });
  await withEnv({ BLENDER: undefined, PATH: "" }, async () => {
    await assert.rejects(sceneAssets(cfgWithoutBlender, "shop", { bake: false }), /never downloads Blender/);
    await assert.rejects(sceneAssets(cfgWithoutBlender, "shop", { bake: false }), /BLENDER \(\/nonexistent\) does not run Blender/);
  });
});

test("a name that is both a scene and a world needs --world; a missing set names both folders", async () => {
  const both = project("both", { "scenes/shop/set/build.py": BUILD, "worlds/shop/set/build.py": BUILD });
  await assert.rejects(
    sceneAssets(both, "shop", { bake: false }),
    { message: '"shop" is both a scene and a world: pass --world to build the world.' },
  );
  const none = project("none", { "recording.config.ts": "" });
  await assert.rejects(sceneAssets(none, "shop", { bake: false }), (error: Error) => {
    assert.match(error.message, /scenes\/shop\/set\/build\.py/);
    assert.match(error.message, /worlds\/shop\/set\/build\.py/);
    return true;
  });
  const sceneOnly = project("scene-only", { "scenes/shop/set/build.py": BUILD });
  await assert.rejects(sceneAssets(sceneOnly, "shop", { bake: false, world: true }), /worlds\/shop\/set\/build\.py/);
});

test("BLENDER set but empty counts as unset: .env.local is read", async () => {
  const cfg = project("empty-setting", {
    "scenes/shop/set/build.py": BUILD,
    ".env.local": "BLENDER=/from-env-local\n",
  });
  await withEnv({ BLENDER: "", PATH: "" }, async () => {
    await assert.rejects(sceneAssets(cfg, "shop", { bake: false }), /BLENDER \(\/from-env-local\) does not run Blender/);
  });
});

const KIT = path.resolve(import.meta.dirname, "..");
const CONFIG = `export default { dir: import.meta.dirname, name: "Demo", baseURL: "http://localhost" };\n`;

/** A recording folder whose .kit links a runtime made of the kit's scripts (cli.ts runs them from there). */
function linkedProject(name: string, files: Record<string, string>): ProjectConfig {
  const cfg = project(name, { "recording.config.ts": CONFIG, ...files });
  const runtime = path.join(dir, `${name}-runtime`);
  mkdirSync(runtime, { recursive: true });
  writeFileSync(path.join(runtime, ".runtime.json"), "{}\n");
  symlinkSync(path.join(KIT, "scripts"), path.join(runtime, "scripts"), "dir");
  symlinkSync(path.join(KIT, "cli.ts"), path.join(runtime, "cli.ts"));
  symlinkSync(runtime, path.join(cfg.dir, ".kit"), "dir");
  return cfg;
}

/**
 * Stops `scene assets` (run as `argv`) with `signal` while a Blender stand-in
 * builds; the stand-in must go too, and node exits with `code`. `traps`: shell
 * traps the stand-in sets (it then waits in a loop instead of exec sleep).
 */
async function stopsBlender(
  name: string,
  argv: (cfg: ProjectConfig) => Array<string>,
  opts: { signal?: NodeJS.Signals; code?: number; traps?: string } = {},
): Promise<void> {
  const { signal = "SIGTERM", code = 143, traps } = opts;
  // A Blender stand-in: answers --version, then sleeps on the build (its pid in a file).
  const pidFile = path.join(dir, `${name}.pid`);
  const fake = path.join(dir, `${name}-blender.sh`);
  const wait = traps ? `${traps}\nwhile :; do sleep 0.1; done\n` : "exec sleep 60\n";
  writeFileSync(
    fake,
    `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "Blender 9.9"; exit 0; fi\necho $$ > "${pidFile}"\n${wait}`,
    { mode: 0o755 },
  );
  const cfg = linkedProject(name, { "scenes/shop/set/build.py": BUILD });
  const child = spawn(process.execPath, argv(cfg), {
    env: { ...process.env, REC_PROJECT: cfg.dir, BLENDER: fake },
    stdio: "ignore",
  });
  const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  const until = async (ok: () => boolean, ms: number) => {
    for (const end = Date.now() + ms; Date.now() < end; ) {
      if (ok()) return true;
      await new Promise((r) => setTimeout(r, 50));
    }
    return ok();
  };
  let pid = 0;
  try {
    assert.ok(await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf-8").trim() !== "", 20_000), "the stand-in started");
    pid = Number(readFileSync(pidFile, "utf-8").trim());
    child.kill(signal);
    assert.equal(await exited, code);
    const alive = () => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    assert.ok(await until(() => !alive(), 5_000), `Blender (pid ${pid}) still runs after scene assets was stopped`);
  } finally {
    child.kill("SIGKILL");
    if (pid) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Gone, as it should be.
      }
    }
  }
}

test("stopping scene assets stops Blender", { skip: process.platform === "win32" }, async () => {
  await stopsBlender("stopped", () => [path.join(KIT, "scripts", "scene.ts"), "assets", "shop"]);
});

test("stopping the kit's command line stops scene assets and Blender", { skip: process.platform === "win32" }, async () => {
  await stopsBlender("stopped-cli", (cfg) => [path.join(cfg.dir, ".kit", "cli.ts"), "scene", "assets", "shop"]);
});

// Background Blender only sets a break flag on the first SIGINT ("press ^C again").
const BLENDER_LIKE_CTRL_C = `trap 'if [ -n "$seen" ]; then exit 130; fi; seen=1' INT`;

test("a SIGINT to the command line stops a Blender that ignores the first Ctrl-C", { skip: process.platform === "win32" }, async () => {
  await stopsBlender("sigint-cli", (cfg) => [path.join(cfg.dir, ".kit", "cli.ts"), "scene", "assets", "shop"], {
    signal: "SIGINT",
    code: 130,
    traps: BLENDER_LIKE_CTRL_C,
  });
});

test("a Blender that ignores SIGTERM is killed after a short grace", { skip: process.platform === "win32" }, async () => {
  await stopsBlender("sigterm-ignored", (cfg) => [path.join(cfg.dir, ".kit", "cli.ts"), "scene", "assets", "shop"], {
    traps: `${BLENDER_LIKE_CTRL_C}\ntrap '' TERM`,
  });
});

test("the command line passes a command's exit code through", { skip: process.platform === "win32" }, () => {
  const cfg = linkedProject("exit-code", {});
  const run = spawnSync(process.execPath, [path.join(cfg.dir, ".kit", "cli.ts"), "scene", "assets", "nope"], {
    encoding: "utf-8",
  });
  assert.equal(run.status, 1, `${run.stdout}${run.stderr}`);
  assert.match(run.stderr, /No set to build: .*scenes\/nope\/set\/build\.py/);
});

test("scene assets builds a world's set into worlds/<name>/assets/", { skip: !blender }, async () => {
  const cfg = project("world", {
    "worlds/shop/set/build.py": BUILD,
    "worlds/shop/set/layout.json": JSON.stringify({ counter: [-1, 0, 0.5] }),
  });
  const lines: Array<string> = [];
  const log = console.log;
  console.log = (...args: Array<unknown>) => lines.push(args.join(" "));
  let assets: string;
  try {
    assets = await withEnv({ BLENDER: blender! }, () => sceneAssets(cfg, "shop", { bake: false }));
  } finally {
    console.log = log;
  }
  assert.equal(assets, path.join(cfg.dir, "worlds", "shop", "assets"));
  assert.ok(statSync(path.join(assets, "set.glb")).size > 0);
  assert.ok(lines.some((line) => /^BUILD OK/.test(line)), lines.join("\n"));
  assert.ok(lines.every((line) => /^(BAKE|BUILD|Error|Traceback)/.test(line)), `only the kit's lines:\n${lines.join("\n")}`);
});

test("scene assets fails when Blender writes no set.glb", { skip: !blender }, async () => {
  // The glTF exporter can return CANCELLED without raising: run.py checks the file.
  const cfg = project("no-glb", {
    "scenes/shop/set/build.py": `${BUILD}

import export
export.export_glb = lambda path: path
`,
    "scenes/shop/set/layout.json": JSON.stringify({ counter: [-1, 0, 0.5], label: "Café" }),
  });
  const log = console.log;
  const error = console.error;
  const lines: Array<string> = [];
  console.log = console.error = (...args: Array<unknown>) => lines.push(args.join(" "));
  try {
    await withEnv({ BLENDER: blender! }, async () => {
      await assert.rejects(sceneAssets(cfg, "shop", { bake: false }), /Blender stopped before the set was built/);
    });
  } finally {
    console.log = log;
    console.error = error;
  }
  assert.ok(lines.some((line) => /Error: .*set\.glb/.test(line)), lines.join("\n"));
  assert.ok(!existsSync(path.join(cfg.dir, "scenes", "shop", "assets", "set.glb")));
});
