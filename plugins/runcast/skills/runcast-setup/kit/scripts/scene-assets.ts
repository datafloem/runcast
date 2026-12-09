// scene assets: builds a 3D set in the user's own Blender, headless.
//
//   node <recording folder>/.kit/cli.ts scene assets <name> [--world] [--no-bake]
//
// The set is scenes/<name>/set/ (or worlds/<name>/set/ for a shared world):
// build.py and layout.json, built and baked by the kit's blender/run.py into
// the folder's assets/ (set.glb, lightmaps.json, lightmaps/*.png).
// Blender is found through BLENDER (environment or .env.local), PATH, then
// where it installs; Runcast never downloads or installs it.
//
// cli.ts imports findBlender for doctor before the runtime exists: node
// built-ins and type-only imports here, nothing else.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { parseEnv } from "node:util";
import type { ProjectConfig } from "../core/project.ts";

const RUN_PY = path.resolve(import.meta.dirname, "..", "blender", "run.py");
/** Lines of Blender's output a person sees: the kit's own, and errors. */
const SHOWN = /^(BAKE|BUILD|Error|Traceback)/;
/** Lines kept to show when Blender fails without saying why. */
const TAIL = 20;
/** How long a stopped Blender gets to quit on SIGTERM before SIGKILL (ms). */
const KILL_GRACE_MS = 2_000;

/**
 * Where Blender may be, in order: the BLENDER setting, `blender` on PATH,
 * then the usual install locations of this platform (on Windows every
 * "Blender Foundation\Blender <version>" folder, newest first).
 */
export function blenderCandidates(platform: NodeJS.Platform, env: Record<string, string | undefined>): Array<string> {
  const list: Array<string> = [];
  if (env.BLENDER) list.push(env.BLENDER);
  list.push("blender");
  if (platform === "darwin") {
    list.push("/Applications/Blender.app/Contents/MacOS/Blender");
  } else if (platform === "win32") {
    const foundation = path.join(env.ProgramFiles || "C:\\Program Files", "Blender Foundation");
    let folders: Array<string> = [];
    try {
      folders = readdirSync(foundation).filter((name) => /^Blender \d+(\.\d+)*$/.test(name));
    } catch {
      // Not installed there.
    }
    const version = (name: string) => name.slice("Blender ".length).split(".").map(Number);
    folders.sort((a, b) => {
      const [x, y] = [version(a), version(b)];
      for (let i = 0; i < Math.max(x.length, y.length); i++) {
        const d = (y[i] ?? 0) - (x[i] ?? 0);
        if (d !== 0) return d;
      }
      return 0;
    });
    for (const name of folders) list.push(path.join(foundation, name, "blender.exe"));
  } else if (platform === "linux") {
    list.push("/snap/bin/blender", "/usr/bin/blender", "/opt/blender/blender");
  }
  return list;
}

/**
 * The first candidate that runs `--version` (a name on PATH as its full
 * path), or null. A BLENDER setting is the only one tried: a person who set
 * it means that Blender, not another one found elsewhere.
 */
export function findBlender(env: Record<string, string | undefined> = process.env): string | null {
  const candidates = env.BLENDER ? [env.BLENDER] : blenderCandidates(process.platform, env);
  for (const candidate of candidates) {
    const result = spawnSync(candidate, ["--version"], { env, stdio: "ignore", timeout: 10_000, killSignal: "SIGKILL" });
    if (result.status === 0) return onPath(candidate, env) ?? candidate;
  }
  return null;
}

/** A bare command's full path from PATH (with PATHEXT on Windows), or undefined. */
function onPath(command: string, env: Record<string, string | undefined>): string | undefined {
  if (command.includes("/") || command.includes("\\")) return undefined;
  const extensions = process.platform === "win32" ? (env.PATHEXT ?? ".EXE").split(";") : [""];
  for (const folder of (env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean)) {
    for (const ext of extensions) {
      const file = path.join(folder, command + ext.toLowerCase());
      if (existsSync(file) && statSync(file).isFile()) return file;
    }
  }
  return undefined;
}

/**
 * Builds the set of a scene (scenes/<target>/set/) or a world
 * (worlds/<target>/set/, or with `world`) in headless Blender and returns its
 * assets/ folder. Streams Blender's BAKE / BUILD lines and errors; fails
 * unless run.py ends with BUILD OK.
 */
export async function sceneAssets(
  project: ProjectConfig,
  target: string,
  opts: { bake: boolean; world?: boolean },
): Promise<string> {
  const scene = path.join(project.dir, "scenes", target);
  const world = path.join(project.dir, "worlds", target);
  const build = (folder: string) => path.join(folder, "set", "build.py");
  const checked = opts.world ? [world] : [scene, world];
  const found = checked.filter((folder) => existsSync(build(folder)));
  if (found.length > 1) throw new Error(`"${target}" is both a scene and a world: pass --world to build the world.`);
  const folder = found[0];
  if (!folder) {
    // Forward slashes on every platform: the message reads the same everywhere.
    const names = checked.map((f) => path.relative(process.cwd(), build(f)).split(path.sep).join("/"));
    throw new Error(`No set to build: ${names.join(" or ")} is missing.`);
  }

  const env = { ...process.env };
  const file = path.join(project.dir, ".env.local");
  // An empty BLENDER counts as unset.
  if (!env.BLENDER && existsSync(file)) {
    const value = parseEnv(readFileSync(file, "utf-8")).BLENDER;
    if (value) env.BLENDER = value;
  }
  const blender = findBlender(env);
  if (!blender) {
    throw new Error(
      `${env.BLENDER ? `BLENDER (${env.BLENDER}) does not run Blender. ` : ""}` +
        "Blender was not found. Install it from blender.org (or set BLENDER in .env.local), or build the set in code with the runtime's parts. Runcast never downloads Blender.",
    );
  }

  const set = path.join(folder, "set");
  const assets = path.join(folder, "assets");
  const layout = path.join(set, "layout.json");
  const args = [
    "-b", "--factory-startup", "--python-exit-code", "1",
    "-P", RUN_PY, "--",
    "--build", build(folder),
    ...(existsSync(layout) ? ["--layout", layout] : []),
    "--out", assets,
    ...(opts.bake ? [] : ["--no-bake"]),
  ];
  const ok = await runBlender(blender, args, project.dir);
  if (!ok.built) {
    throw new Error(
      `Blender stopped before the set was built (${ok.status === null ? "no exit code" : `exit code ${ok.status}`}): see the lines above.`,
    );
  }
  return assets;
}

/**
 * Runs Blender, showing only the kit's lines and errors (the whole of a
 * traceback). Stopping this process stops Blender too: a SIGINT or SIGTERM
 * sent to node alone (a harness, CI, `kill <pid>`) would otherwise leave it
 * baking for minutes. Either signal sends Blender SIGTERM (background Blender
 * only notes a first SIGINT), SIGKILL after KILL_GRACE_MS or on a second
 * signal; node then exits 130 (SIGINT) or 143 (SIGTERM) once Blender is gone.
 * Should node exit any other way first, Blender gets SIGTERM.
 */
function runBlender(blender: string, args: Array<string>, cwd: string): Promise<{ built: boolean; status: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(blender, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stopping: number | undefined;
    let force: NodeJS.Timeout | undefined;
    const stopOn = (code: number) => () => {
      if (stopping !== undefined) {
        child.kill("SIGKILL");
        return;
      }
      stopping = code;
      child.kill("SIGTERM");
      force = setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS);
    };
    const onInt = stopOn(130);
    const onTerm = stopOn(143);
    const onExit = () => child.kill("SIGTERM");
    process.on("SIGINT", onInt);
    process.on("SIGTERM", onTerm);
    process.once("exit", onExit);
    const release = () => {
      clearTimeout(force);
      process.off("SIGINT", onInt);
      process.off("SIGTERM", onTerm);
      process.off("exit", onExit);
    };
    let built = false;
    let shownError = false;
    const tail: Array<string> = [];
    const watch = (stream: NodeJS.ReadableStream) => {
      let inTraceback = false;
      createInterface({ input: stream }).on("line", (line) => {
        tail.push(line);
        if (tail.length > TAIL) tail.shift();
        if (/^Traceback/.test(line)) inTraceback = true;
        if (inTraceback || /^(Error|Traceback)/.test(line)) {
          shownError = true;
          console.error(line);
          // A traceback ends with its unindented exception line.
          if (inTraceback && !/^(Traceback|\s)/.test(line)) inTraceback = false;
        } else if (SHOWN.test(line)) {
          console.log(line);
          if (/^BUILD OK\b/.test(line)) built = true;
        }
      });
    };
    watch(child.stdout);
    watch(child.stderr);
    child.on("error", (error) => {
      release();
      reject(error);
    });
    child.on("close", (status) => {
      release();
      if (stopping !== undefined) process.exit(stopping);
      if ((!built || status !== 0) && !shownError) for (const line of tail) console.error(line);
      resolve({ built: built && status === 0, status });
    });
  });
}
