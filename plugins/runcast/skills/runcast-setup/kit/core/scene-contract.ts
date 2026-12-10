// The scene contract (runcast-scene skill), kept free of other kit imports:
// the scene command (scripts/scene.ts) loads it with plain Node.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * A scene folder's content as a short hash (file names and bytes): when it
 * changes, the scene's own capture is recorded again when rendering. Built
 * bundles (`*.bundle.js`) are outputs, not inputs, and are left out; so is
 * the folder's top-level `reference/` (images the scene is modelled after,
 * never loaded by it): swapping one must not invalidate a capture. A nested
 * `assets/reference/` still counts.
 */
export function sceneHash(dir: string): string {
  const hash = createHash("sha256");
  const walk = (folder: string): Array<string> =>
    readdirSync(folder)
      .sort()
      .flatMap((name) => {
        const file = path.join(folder, name);
        if (folder === dir && name === "reference") return [];
        if (statSync(file).isDirectory()) return walk(file);
        return name.endsWith(".bundle.js") ? [] : [file];
      });
  for (const file of walk(dir)) {
    hash.update(path.relative(dir, file));
    hash.update("\0");
    hash.update(readFileSync(file));
    hash.update("\0");
  }
  return hash.digest("hex").slice(0, 16);
}

/** One step of a screen: what the app does before it is captured (a clip covers `clip` seconds after the steps). */
export type ScreenAction = { click: string } | { fill: string; value: string } | { press: string } | { wait: number };

/** An app screen shown in a 3D scene: the route it is recorded at, and what happens there. JSON-only data. */
export interface ScreenShot {
  id: string;
  /** A path in the app, starting with "/". */
  route: string;
  /** The page size in CSS pixels the screen is recorded at. */
  size?: { width: number; height: number };
  /** Seconds of video, above 0 and up to 20. */
  clip?: number;
  steps?: Array<ScreenAction>;
}

/**
 * What is wrong with a scene's `window.runcastScene`, as sentences; empty
 * when it keeps the contract: `duration` (ms, above 0), `beats` ([{ id, at }]
 * in time order, unique ids, within the duration) and `start()`. Runs in the
 * page too (page.evaluate), so it is self-contained.
 */
export function sceneProblems(declared: unknown): Array<string> {
  if (typeof declared !== "object" || declared === null) {
    return ["window.runcastScene is missing: set it to { duration, beats, start }."];
  }
  const scene = declared as {
    duration?: unknown;
    beats?: unknown;
    start?: unknown;
    seek?: unknown;
    problems?: unknown;
    screens?: unknown;
  };
  const problems: Array<string> = [];
  const duration = scene.duration;
  const hasDuration = typeof duration === "number" && Number.isFinite(duration) && duration > 0;
  if (!hasDuration) problems.push("duration must be the scene's length in ms (a number above 0).");
  if (typeof scene.start !== "function") problems.push("start() is missing: the kit calls it to play the scene.");
  if (scene.seek !== undefined && typeof scene.seek !== "function") {
    problems.push("seek must be a function: seek(ms) puts the scene at that time.");
  }
  if (scene.problems !== undefined) {
    if (Array.isArray(scene.problems) && scene.problems.every((item) => typeof item === "string")) {
      problems.push(...(scene.problems as Array<string>));
    } else {
      problems.push("problems must be a list of sentences (strings).");
    }
  }
  if (scene.screens !== undefined) {
    if (!Array.isArray(scene.screens)) {
      problems.push("screens must be a list of { id, route }.");
    } else {
      const ids = new Set<string>();
      const positive = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n > 0;
      for (const screen of scene.screens as Array<Record<string, unknown> | null>) {
        const id = screen?.id;
        if (typeof id !== "string" || !/^[A-Za-z0-9_-]+$/.test(id)) {
          problems.push(`screen id ${JSON.stringify(id)} must be a word (letters, digits, - or _).`);
          continue;
        }
        if (ids.has(id)) problems.push(`screen id "${id}" is used twice.`);
        ids.add(id);
        // A typo (clips: 4) would otherwise make a still without a word.
        const unknown = Object.keys(screen!).filter((key) => !["id", "route", "clip", "size", "steps"].includes(key));
        if (unknown.length > 0) {
          problems.push(
            `screen "${id}": unknown ${unknown.length === 1 ? "key" : "keys"} ${unknown.map((key) => `"${key}"`).join(", ")}: a screen takes id, route, clip, size and steps.`,
          );
        }
        const route = screen?.route;
        if (typeof route !== "string" || !route.startsWith("/")) {
          problems.push(`screen "${id}": route must start with / (a path in the app, like "/orders").`);
        }
        const clip = screen?.clip;
        if (clip !== undefined && !(typeof clip === "number" && Number.isFinite(clip) && clip > 0 && clip <= 20)) {
          problems.push(`screen "${id}": clip must be seconds of video, above 0 and up to 20.`);
        }
        const size = screen?.size as { width?: unknown; height?: unknown } | null | undefined;
        if (size !== undefined && !(typeof size === "object" && size !== null && positive(size.width) && positive(size.height))) {
          problems.push(`screen "${id}": size must be { width, height } in whole pixels above 0.`);
        }
        const steps = screen?.steps;
        if (steps !== undefined) {
          if (!Array.isArray(steps)) {
            problems.push(`screen "${id}": steps must be a list of actions.`);
          } else {
            steps.forEach((step: Record<string, unknown> | null, index: number) => {
              const isText = (key: string) => typeof step?.[key] === "string";
              const keys = step && typeof step === "object" ? Object.keys(step).sort().join(",") : "";
              const valid =
                (keys === "click" && isText("click")) ||
                (keys === "fill,value" && isText("fill") && isText("value")) ||
                (keys === "press" && isText("press")) ||
                (keys === "wait" && typeof step?.wait === "number" && Number.isFinite(step.wait) && step.wait >= 0);
              if (!valid) {
                problems.push(
                  `screen "${id}": step ${index + 1} must be one of { click }, { fill, value }, { press } or { wait } (ms).`,
                );
              }
            });
          }
        }
      }
    }
  }
  if (!Array.isArray(scene.beats)) {
    problems.push("beats must be a list of { id, at } (at: ms from start).");
    return problems;
  }
  const seen = new Set<string>();
  let last = -Infinity;
  let lastId = "";
  for (const beat of scene.beats as Array<{ id?: unknown; at?: unknown }>) {
    const id = beat?.id;
    const at = beat?.at;
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]+$/.test(id)) {
      problems.push(`beat id ${JSON.stringify(id)} must be a word (letters, digits, - or _).`);
      continue;
    }
    if (seen.has(id)) problems.push(`beat id "${id}" is used twice.`);
    seen.add(id);
    if (typeof at !== "number" || !Number.isFinite(at) || at < 0) {
      problems.push(`beat "${id}" needs at: its time in ms from start (0 or more).`);
      continue;
    }
    if (at < last) problems.push(`beats must be in time order: "${id}" (${at} ms) comes after "${lastId}" (${last} ms).`);
    if (hasDuration && at > (duration as number)) {
      problems.push(`beat "${id}" at ${at} ms is after the scene's end (${duration as number} ms).`);
    }
    last = at;
    lastId = id;
  }
  return problems;
}

/** The scene a name belongs to: "orders@headlines" is the scene "orders". */
export function sceneBase(name: string): string {
  const at = name.indexOf("@");
  return at < 0 ? name : name.slice(0, at);
}

/** The scene's file: <recording folder>/scenes/<name>/index.html. */
export function sceneFile(projectDir: string, name: string): string {
  return path.join(projectDir, "scenes", sceneBase(name), "index.html");
}

/**
 * The world a `scene.ts` names (`world: "office"`), or null when it names
 * none. Only `world:` followed by a quoted name counts, so a headline like
 * "around the world: live" is not read as a world. A world given another way
 * (a variable) is not seen here: the scene's own contract check reports it.
 * Throws for a name that is not a folder name.
 */
export function sceneWorld(source: string): string | null {
  const match = /\bworld\s*:\s*(["'])([^"'\n]*)\1/.exec(source);
  if (!match) return null;
  const name = match[2];
  if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
    throw new Error(`world "${name}" is not a valid name: use lowercase letters, digits and hyphens, like world: "office".`);
  }
  return name;
}

/**
 * What a scene's capture depends on: the scene folder, and for a 3D scene
 * (a `scene.ts` that names a world) the world's folder too. `name` may carry
 * a variant ("orders@headlines"). A scene without a world hashes as
 * `sceneHash` of its folder, so 2D scenes keep their cache keys.
 */
export function sceneInputsHash(projectDir: string, name: string): string {
  const dir = path.join(projectDir, "scenes", sceneBase(name));
  const own = sceneHash(dir);
  const source = path.join(dir, "scene.ts");
  if (!existsSync(source)) return own;
  const world = sceneWorld(readFileSync(source, "utf8"));
  if (world === null) return own;
  const worldHash = sceneHash(path.join(projectDir, "worlds", world));
  return createHash("sha256").update(own).update("\0").update(worldHash).digest("hex").slice(0, 16);
}

/** The brand as the CSS variables a scene reads. */
export function brandStyle(
  brand: { color?: string; logo?: string } | undefined,
  projectDir: string,
): string {
  const color = brand?.color ?? "#f97316";
  const logo = brand?.logo
    ? `url("${pathToFileURL(path.resolve(projectDir, brand.logo)).href}")`
    : "none";
  return `:root { --runcast-brand: ${color}; --runcast-logo: ${logo}; }`;
}
