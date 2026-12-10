// The 3D build step (Node): bundles a scene's scene.ts into scene.bundle.js
// next to its index.html. Loaded only for scenes that have a scene.ts, so 2D
// scenes and app recordings never load esbuild.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { build, type BuildFailure } from "esbuild";
import { sceneBase, sceneWorld } from "./scene-contract.ts";

// The runtime: the kit folder that holds node_modules (three, esbuild).
const runtime = path.resolve(import.meta.dirname, "..");

/** Every file under `dir`, as paths relative to it with forward slashes. */
function filesUnder(dir: string): Array<string> {
  if (!existsSync(dir)) return [];
  const walk = (folder: string, prefix: string): Array<string> =>
    readdirSync(folder)
      .sort()
      .flatMap((name) => {
        const file = path.join(folder, name);
        const relative = prefix ? `${prefix}/${name}` : name;
        return statSync(file).isDirectory() ? walk(file, relative) : [relative];
      });
  return walk(dir, "");
}

/**
 * Builds `scenes/<name>/scene.ts` into `scenes/<name>/scene.bundle.js` and
 * returns its path; null when the scene has no scene.ts (a 2D scene).
 *
 * One classic script (an IIFE: a module script does not load from file://).
 * The scene's `assets/`, `screens/` and `fonts/` and its world's `assets/`
 * are inlined as base64 in `__runcastFiles`, which the runtime decodes on
 * demand: no http and no fetch of file:// at run time.
 */
export async function buildScene(projectDir: string, name: string): Promise<string | null> {
  const base = sceneBase(name);
  const dir = path.join(projectDir, "scenes", base);
  const entry = path.join(dir, "scene.ts");
  if (!existsSync(entry)) return null;

  const world = sceneWorld(readFileSync(entry, "utf-8"));
  const worldDir = world === null ? null : path.join(projectDir, "worlds", world);
  if (world !== null && !existsSync(worldDir!)) {
    throw new Error(`scenes/${base}/scene.ts names world "${world}", but worlds/${world}/ does not exist.`);
  }

  const files: Record<string, string> = {};
  for (const folder of ["assets", "screens", "fonts"]) {
    for (const file of filesUnder(path.join(dir, folder))) {
      files[`scene/${folder}/${file}`] = readFileSync(path.join(dir, folder, ...file.split("/"))).toString("base64");
    }
  }
  if (worldDir !== null) {
    for (const file of filesUnder(path.join(worldDir, "assets"))) {
      files[`world/assets/${file}`] = readFileSync(path.join(worldDir, "assets", ...file.split("/"))).toString("base64");
    }
  }

  const outfile = path.join(dir, "scene.bundle.js");
  try {
    await build({
      entryPoints: [entry],
      outfile,
      bundle: true,
      format: "iife",
      target: "es2022",
      logLevel: "silent",
      absWorkingDir: projectDir,
      write: true,
      nodePaths: [path.join(runtime, "node_modules")],
      banner: { js: `var __runcastFiles = ${JSON.stringify(files)};\nvar __runcastWorld = ${JSON.stringify(world)};` },
    });
  } catch (error) {
    const messages = (error as Partial<BuildFailure>).errors;
    if (!messages) throw error;
    const text = messages
      .map((message) => {
        const where = message.location
          ? `${path.relative(projectDir, path.resolve(projectDir, message.location.file)).split(path.sep).join("/")}:${message.location.line}:${message.location.column}: `
          : "";
        return `${where}${message.text}`;
      })
      .join("\n");
    throw new Error(`scenes/${base}/scene.ts does not build:\n${text}`);
  }
  return outfile;
}
