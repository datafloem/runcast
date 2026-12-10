// Runcast's command line. One entry point for every AI tool (Claude
// Code, Codex and Antigravity plugins, or a copied folder) and for people:
//
//   node <kit>/cli.ts setup [--dir tests/recording] [--name "My App"] [--base-url URL | --no-app] [--skills a,b] [--force]
//   node <recording folder>/.kit/cli.ts <command> [args]
//
// Commands (after setup, run them through the project's .kit link):
//   setup                    prepare the runtime, create the recording folder, link .kit;
//                            --no-app: a film of scenes and cards (a product with no
//                            web app to record: no baseURL, no login)
//   doctor                   what is installed, what is missing
//   test [args]              headless end-to-end run (Playwright args, e.g. a scenario name)
//   rehearsal [args]         the video's pace, headless, not recorded (measures step lengths)
//   video [args]             record, then check each take (--render: also the MP4)
//   render [scenario]        render the last capture again; --check (a picture per step),
//                            --draft (half size, quick), --steps a-b (only those steps)
//   scene <cmd> <name>       a scene alone: scene preview (draft + beats sheet),
//                            scene render [--gif] [--bare]; for 3D scenes also
//                            scene check (same frame three times, time per frame) and
//                            scene still --at <ms> (one frame as a PNG); 3D options:
//                            --headlines, --allow-software (WebGL in software, slow);
//                            scene screens [--only a,b] opens the app and saves the
//                            screens a 3D scene lists into scenes/<name>/screens/;
//                            scene assets <name> [--world] [--no-bake] builds a 3D set
//                            in your installed Blender (headless) into assets/
//   explore [paths]          look at the app's pages (read-only) and write .explore/
//                            (--crawl[=depth], --mobile, --headed, --diff, --accept)
//   session                  save the sign-in session (runs the login scenario);
//                            --manual: a person signs in; --clear: remove it
//   narration <cmd> <name>   voice-over tools (plan, generate, measure, script, split)
//   youtube <cmd> [name]     YouTube upload (check, auth, upload)
//
// The runtime is the kit plus its npm dependencies, in a versioned cache
// (REC_KIT_HOME, default ~/.cache/runcast). Projects keep only their own
// recording folder; its .kit link (gitignored) points at the runtime.
//
// Plain Node 22.18+, no dependencies.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { constants, homedir } from "node:os";
import path from "node:path";
import { isatty } from "node:tty";
import { parseEnv } from "node:util";
import { NO_APP_MESSAGE } from "./core/project.ts";
import { pruneRuntimes, registerLink } from "./core/runtimes.ts";
import { findBlender } from "./scripts/scene-assets.ts";

// The kit lives inside the runcast-setup skill (skills/runcast-setup/kit/),
// so tools that install only a plugin's skills (Antigravity) still ship it.
const KIT = import.meta.dirname;
const SKILLS = path.resolve(KIT, "..", "..");
const HAS_SKILLS = existsSync(path.join(SKILLS, "runcast-setup", "SKILL.md"));
const RUNTIME_MARKER = ".runtime.json";
const RUNTIME_HOME = path.resolve(
  process.env.REC_KIT_HOME ?? path.join(homedir(), ".cache", "runcast"),
);
const KEEP_RUNTIMES = 3;

const [command = "help", ...rest] = process.argv.slice(2);
const { options: args, rest: passThrough } = parseArgs(rest);
// Run as <recording folder>/.kit/cli.ts, the link names the folder (argv
// keeps the link's path; import.meta resolves it to the runtime).
const viaLink = path.basename(path.dirname(process.argv[1] ?? "")) === ".kit"
  ? path.dirname(path.dirname(process.argv[1]!))
  : undefined;
const projectDir = path.resolve(
  args.dir ??
    process.env.REC_PROJECT ??
    viaLink ??
    path.join(process.cwd(), "tests", "recording"),
);

switch (command) {
  case "setup":
    setup();
    break;
  case "doctor":
    doctor();
    break;
  case "test":
    playwright("test", passThrough);
    break;
  case "rehearsal":
    playwright("rehearsal", passThrough);
    break;
  case "video":
    script(["scripts", "video", "run.ts"], passThrough);
    break;
  case "render":
    script(["scripts", "video", "render.ts"], ["render", ...passThrough]);
    break;
  case "narration":
    script(["scripts", "narration.ts"], passThrough);
    break;
  case "scene":
    script(["scripts", "scene.ts"], passThrough);
    break;
  case "explore":
    script(["scripts", "explore", "run.ts"], passThrough);
    break;
  case "session":
    session();
    break;
  case "youtube":
    script(["scripts", "youtube.ts"], passThrough);
    break;
  default:
  {
    // The header comment above the first import, without its last
    // paragraph (a note for people reading the code).
    const lines = readFileSync(import.meta.filename, "utf-8").split("\n");
    const header = lines.slice(0, lines.findIndex((l) => !l.startsWith("//")));
    console.log(header.slice(0, header.lastIndexOf("//")).join("\n"));
  }
    process.exit(command === "help" ? 0 : 1);
}

// --- setup ---------------------------------------------------------------------

function setup(): void {
  if (args["no-app"] && args["base-url"]) fail("--no-app and --base-url do not go together.");
  // setup keeps a project's own files: --no-app over an app project would
  // leave it an app project with a film added. Refused, before anything is written.
  const config = path.join(projectDir, "recording.config.ts");
  if (args["no-app"] && !args.force && existsSync(config) && hasBaseURL(readFileSync(config, "utf-8"))) {
    fail(
      `${rel(config)} has the app's baseURL (or may bring it in: a spread or an imported config), and setup keeps a project's own files: --no-app would leave it an app project. ` +
        "To make it a film project with no app, run setup --no-app --force (it writes the no-app files over the project's); " +
        "to keep the app project, run setup without --no-app, or set up the film in another --dir.",
    );
  }
  const runtime = ensureRuntime();
  scaffold(runtime);
  link(runtime);
  if (args.skills) copySkills(runtime, args.skills.split(",").filter(Boolean));
  console.log("");
  doctor();
}

/** The kit with its dependencies in the cache; built once per kit version and content. */
function ensureRuntime(): string {
  if (existsSync(path.join(KIT, RUNTIME_MARKER))) return KIT; // already running from it
  const pkg = JSON.parse(
    readFileSync(path.join(KIT, "package.json"), "utf-8"),
  ) as {
    version: string;
  };
  const id = `${pkg.version}-${hashTree(HAS_SKILLS ? [SKILLS] : [KIT]).slice(0, 10)}`;
  const runtime = path.join(RUNTIME_HOME, id);
  if (existsSync(path.join(runtime, RUNTIME_MARKER))) {
    console.log(`Runtime: ${runtime} (ready)`);
    return runtime;
  }

  console.log(`Runtime: building ${runtime}`);
  rmSync(runtime, { recursive: true, force: true });
  mkdirSync(runtime, { recursive: true });
  for (const entry of readdirSync(KIT)) {
    if (entry === "node_modules") continue;
    cpSync(path.join(KIT, entry), path.join(runtime, entry), {
      recursive: true,
    });
  }
  // The skills without the kit itself (the runtime root already is the kit).
  if (HAS_SKILLS)
    cpSync(SKILLS, path.join(runtime, "skills"), {
      recursive: true,
      filter: (source) =>
        source !== KIT && !source.startsWith(`${KIT}${path.sep}`),
    });

  console.log(
    "Installing dependencies (Playwright, canvas, three.js, esbuild) once for this version...",
  );
  const ci = existsSync(path.join(runtime, "package-lock.json"));
  const npm = spawnSync(
    "npm",
    [
      ci ? "ci" : "install",
      "--omit=dev",
      "--no-audit",
      "--no-fund",
      "--loglevel=error",
    ],
    { cwd: runtime, stdio: "inherit", shell: process.platform === "win32" },
  );
  if (npm.status !== 0) fail(`npm failed in ${runtime}`);
  writeFileSync(
    path.join(runtime, RUNTIME_MARKER),
    `${JSON.stringify({ id, builtAt: new Date().toISOString(), from: KIT }, null, 2)}\n`,
  );
  pruneRuntimes(RUNTIME_HOME, runtime, KEEP_RUNTIMES);
  return runtime;
}

/**
 * Creates the recording folder from the templates; existing files are kept
 * (--force overwrites them). With --no-app, templates/no-app/ replaces the
 * project templates it shares a name with and adds the rest (the starter
 * film and its opening scene), and the sign-in files are left out.
 */
function scaffold(runtime: string): void {
  const project = path.join(runtime, "templates", "project");
  const noApp = path.join(runtime, "templates", "no-app");
  // A project with no app has no sign-in: these are left out.
  const appOnly = new Set(["helpers/auth.ts.tmpl", "steps/auth.ts.tmpl", "scenarios/login.spec.ts.tmpl"]);
  // Each file to write (its path in the recording folder, with .tmpl) and its template.
  const files = new Map<string, string>();
  for (const file of walk(project)) {
    const name = path.relative(project, file).split(path.sep).join("/");
    if (!(args["no-app"] && appOnly.has(name))) files.set(name, file);
  }
  if (args["no-app"]) {
    for (const file of walk(noApp)) files.set(path.relative(noApp, file).split(path.sep).join("/"), file);
  }
  const root = process.cwd();
  const values: Record<string, string> = {
    APP_NAME: args.name ?? packageName(root) ?? path.basename(root),
    BASE_URL: args["base-url"] ?? "http://localhost:3000",
    KIT: "./.kit",
    DIR: rel(projectDir),
  };
  console.log(`Recording folder: ${rel(projectDir)}`);
  for (const [name, file] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const target = path.join(projectDir, ...name.replace(/\.tmpl$/, "").split("/"));
    if (existsSync(target) && !args.force) continue;
    mkdirSync(path.dirname(target), { recursive: true });
    const text = readFileSync(file, "utf-8").replace(
      /\{\{([A-Z_]+)\}\}/g,
      (match: string, key: string) => (key in values ? escapeFor(target, values[key]!) : match),
    );
    writeFileSync(target, text);
    console.log(`  created  ${rel(target)}`);
  }
  // --force over an app project: its sign-in files stay (setup deletes
  // nothing), and its login scenario no longer finds its step.
  const left = args["no-app"]
    ? [...appOnly]
        .map((name) => path.join(projectDir, ...name.replace(/\.tmpl$/, "").split("/")))
        .filter((file) => existsSync(file))
    : [];
  if (left.length > 0) {
    console.log(`  note     a project with no app has no sign-in: delete ${left.map(rel).join(", ")}`);
  }
}

/**
 * A template value as it may stand in `file`: escaped for a double-quoted
 * string in .ts files (where the templates put it), for HTML in .html files,
 * as is elsewhere. So `--name 'The "Box" Co'` writes code that compiles.
 */
function escapeFor(file: string, value: string): string {
  if (file.endsWith(".ts")) return JSON.stringify(value).slice(1, -1);
  if (file.endsWith(".html")) {
    return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  return value;
}

/**
 * Whether a recording.config.ts may set a baseURL: an app project. Leans to
 * "app", the cheap mistake. Only code counts (comments dropped, string
 * contents blanked): any `baseURL` (`baseURL:`, `"baseURL":`, a shorthand
 * `baseURL,`); a spread (`...shared`) at the top of the exported config
 * object, which may bring one in (a spread deeper in, like `brand: { ...x }`,
 * cannot); and a default export that is not an object literal (`export
 * default config`), which is built elsewhere.
 */
function hasBaseURL(text: string): boolean {
  const code = codeOnly(text);
  if (/\bbaseURL\b/.test(code)) return true;
  const exported = /\bexport\s+default\s+(?:defineProject\s*\(\s*)?/.exec(code);
  if (!exported) return true;
  const start = exported.index + exported[0].length;
  if (code[start] !== "{") return true;
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    const char = code[i]!;
    if (char === "{" || char === "(" || char === "[") depth++;
    else if (char === "}" || char === ")" || char === "]") {
      if (--depth === 0) break;
    } else if (depth === 1 && code.startsWith("...", i)) return true;
  }
  return false;
}

/**
 * TypeScript source as code only: comments dropped, and the contents of
 * strings and template literals blanked (their quotes kept), except a
 * string that is exactly "baseURL" (a quoted key).
 */
function codeOnly(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === '"' || char === "'" || char === "`") {
      let end = i + 1;
      while (end < text.length && text[end] !== char) end += text[end] === "\\" ? 2 : 1;
      const content = text.slice(i + 1, end);
      out += content === "baseURL" ? `${char}baseURL${char}` : `${char}${char}`;
      i = end;
    } else if (char === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (char === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 1;
      out += " ";
    } else {
      out += char;
    }
  }
  return out;
}

/** Points <recording folder>/.kit at the runtime and keeps it out of git. */
function link(runtime: string): void {
  const kitLink = path.join(projectDir, ".kit");
  let current: string | null = null;
  try {
    current = lstatSync(kitLink).isSymbolicLink()
      ? readlinkSync(kitLink)
      : "not-a-link";
  } catch {
    current = null;
  }
  if (current === "not-a-link") {
    fail(
      `${rel(kitLink)} exists and is not a link; remove it and run setup again.`,
    );
  }
  if (current !== runtime) {
    // unlinkSync, not rmSync: Node 24's rmSync refuses a link to a directory.
    if (current !== null) unlinkSync(kitLink);
    symlinkSync(
      runtime,
      kitLink,
      process.platform === "win32" ? "junction" : "dir",
    );
    console.log(`  linked   ${rel(kitLink)} -> ${runtime}`);
  }
  // Pruning (from any project's setup) keeps runtimes that are still linked.
  registerLink(runtime, kitLink);
  const ignore = path.join(projectDir, ".gitignore");
  const lines = existsSync(ignore)
    ? readFileSync(ignore, "utf-8").split("\n")
    : [];
  // Projects set up before a line existed get it here (the template's
  // .gitignore is never overwritten): the runtime link, and the video
  // recordings, which are large.
  const missing = [
    { names: [".kit", ".kit/"], add: "# Runcast runtime link\n.kit\n" },
    {
      names: [".captures", ".captures/"],
      add: "# Runcast video recordings (render reads them)\n.captures/\n",
    },
    {
      names: [".explore", ".explore/"],
      add: "# Runcast explore snapshots (screenshots show real data)\n.explore/\n",
    },
    {
      names: [".auth", ".auth/"],
      add: "# Runcast saved sign-in session (a credential)\n.auth/\n",
    },
    { names: ["*.bundle.js"], add: "# Runcast 3D scene bundles (built from scene.ts)\n*.bundle.js\n" },
  ].filter(({ names }) => !lines.some((line) => names.includes(line.trim())));
  if (missing.length > 0) {
    appendFileSync(
      ignore,
      `${lines.length && lines.at(-1) !== "" ? "\n" : ""}${missing.map((m) => m.add).join("")}`,
    );
  }
}

/** Copy mode (tools without the plugin): skills into the folders those tools read. */
function copySkills(runtime: string, dirs: Array<string>): void {
  const source = path.join(runtime, "skills");
  for (const dir of dirs) {
    for (const skill of readdirSync(source)) {
      const target = path.join(process.cwd(), dir, skill);
      rmSync(target, { recursive: true, force: true });
      cpSync(path.join(source, skill), target, { recursive: true });
    }
    console.log(`  skills   ${dir}/`);
  }
}

// --- doctor ----------------------------------------------------------------------

function doctor(): void {
  const runtime = linkedRuntime();
  const check = (ok: boolean, label: string, fix: string) =>
    console.log(`${ok ? "✓" : "✗"} ${label}${ok ? "" : `  →  ${fix}`}`);
  check(
    Number(process.versions.node.split(".")[0]) >= 23 ||
      (process.versions.node.startsWith("22.") &&
        Number(process.versions.node.split(".")[1]) >= 18),
    `Node ${process.versions.node}`,
    "Node 22.18 or newer",
  );
  check(
    existsSync(path.join(projectDir, "recording.config.ts")),
    `Recording folder ${rel(projectDir)}`,
    "run setup",
  );
  check(runtime !== null, "Runtime linked (.kit)", "run setup");
  check(
    has("ffmpeg", ["-version"]),
    "ffmpeg (video, narration)",
    installHint("ffmpeg"),
  );
  const capture = projectSetting("REC_CAPTURE") === "screen" ? "screen" : "tab";
  console.log(
    capture === "tab"
      ? "  Video records a headless Chrome tab (REC_CAPTURE=tab): the computer stays free while it records."
      : "  Video records the screen (REC_CAPTURE=screen): leave the computer alone while it records.",
  );
  if (capture === "tab") pageSizeHint();
  staleSkillNames();
  if (capture === "screen" && process.platform === "linux") {
    check(
      Boolean(process.env.DISPLAY) || has("Xvfb", ["-help"]),
      "Display or Xvfb (video on Linux)",
      installHint("xvfb"),
    );
  }
  const channel = process.env.REC_CHANNEL ?? "chrome";
  const chrome = channel !== "chrome" || chromeInstalled();
  if (channel === "chrome") {
    check(
      chrome,
      "Google Chrome",
      "install Chrome, or set REC_CHANNEL=chromium and run: node .kit/node_modules/@playwright/test/cli.js install chromium",
    );
  }
  const config = path.join(projectDir, "recording.config.ts");
  const noApp = existsSync(config) && !hasBaseURL(readFileSync(config, "utf-8"));
  if (noApp) {
    console.log("✓ No app: scenes and cards only");
    console.log(`– .env.local ${existsSync(path.join(projectDir, ".env.local")) ? "found" : "not needed (optional)"}`);
  } else {
    check(
      existsSync(path.join(projectDir, ".env.local")),
      ".env.local (account, keys)",
      `copy ${rel(path.join(projectDir, ".env.example"))} to .env.local`,
    );
    // The config's `process.env.APP_BASE_URL ?? "<url>"` keeps an empty value: no app at runtime.
    if (existsSync(config) && projectSetting("APP_BASE_URL") === "") {
      const where = process.env.APP_BASE_URL === "" ? "the environment" : ".env.local";
      check(
        false,
        `APP_BASE_URL is empty in ${where}`,
        "the project would run with no app: remove the line or give it the app's URL",
      );
    }
  }
  webgl(runtime !== null && chrome ? runtime : null);
  blender();
  if (capture === "screen" && process.platform === "darwin") {
    console.log(
      "  macOS screen recording needs Screen Recording permission for the app that runs the command (asked on first recording).",
    );
  }
  if (capture === "screen" && process.platform === "win32") {
    console.log(
      "  Windows video records the screen of a signed-in desktop session: keep it unlocked and Chrome on the main screen.",
    );
  }
}

/**
 * The WebGL renderer 3D scenes get (scripts/gpu.ts, about 2 s: it starts
 * headless Chrome), from the runtime when it is linked and Chrome is
 * installed. Informational: never a ✗.
 */
function webgl(runtime: string | null): void {
  if (!runtime) {
    console.log("– WebGL not checked (needs the runtime linked and Chrome)");
    return;
  }
  const result = spawnSync(process.execPath, [path.join(runtime, "scripts", "gpu.ts")], {
    encoding: "utf-8",
    timeout: 60_000,
  });
  const renderer = result.stdout?.trim().split("\n").at(-1) ?? "";
  if (result.status === 0 && renderer) console.log(`✓ WebGL: ${renderer}`);
  else if (result.status === 2 && renderer === "none")
    console.log("– WebGL 2 is not available in headless Chrome here: 3D scenes need a GPU, or --allow-software");
  else if (result.status === 2) console.log(`– WebGL runs in software (${renderer}): 3D scenes need --allow-software here`);
  else console.log("– WebGL not checked: headless Chrome did not start");
}

/** Blender, for `scene assets` only (BLENDER from the environment or .env.local). Informational. */
function blender(): void {
  // An empty BLENDER counts as unset, as in scene assets.
  const file = path.join(projectDir, ".env.local");
  const setting =
    process.env.BLENDER || (existsSync(file) ? parseEnv(readFileSync(file, "utf-8")).BLENDER : undefined) || undefined;
  const found = findBlender(setting ? { ...process.env, BLENDER: setting } : process.env);
  if (found) console.log(`– Blender: ${found} (scene assets)`);
  else
    console.log(
      `– Blender not found (only needed for baked 3D sets)${setting ? `: BLENDER=${setting} does not run it` : ""}`,
    );
}

/**
 * A project updating from screen capture: its newest screen recording had
 * the screen's page size; tab capture records REC_PAGE_SIZE (1920x1080)
 * unless told otherwise. Names the settings that keep the old layout.
 */
function pageSizeHint(): void {
  if (projectSetting("REC_PAGE_SIZE") || projectSetting("REC_PAGE_WIDTH")) return;
  const root = path.join(projectDir, ".captures");
  if (!existsSync(root)) return;
  const screen = readdirSync(root)
    .map((name) => path.join(root, name, "capture", "events.json"))
    .filter((file) => existsSync(file))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
    .map((file) => {
      try {
        return JSON.parse(readFileSync(file, "utf-8")) as {
          viewport?: { width: number; height: number };
          scale?: number;
          video?: { file?: string };
        };
      } catch {
        return null;
      }
    })
    .find((events) => events?.video?.file?.endsWith(".mkv") && events.viewport);
  if (!screen?.viewport) return;
  const width = Math.round(screen.viewport.width);
  const height = Math.round(screen.viewport.height);
  if (width === 1920 && height === 1080) return;
  const scale = Math.round((screen.scale ?? 2) * 100) / 100;
  console.log(
    `  Your last screen recording had a ${width}x${height} page at scale ${scale}; tab capture records 1920x1080 at 1.5. ` +
      `To keep the old layout, add REC_PAGE_WIDTH=${width} and REC_SCALE=${Math.min(3, Math.max(1, scale))} to .env.local.`,
  );
}

/** Project files written by an older kit that still name its old skills. */
function staleSkillNames(): void {
  for (const name of ["AGENTS.md", "CLAUDE.md", "README.md"]) {
    const file = path.join(projectDir, name);
    if (!existsSync(file)) continue;
    if (/\brecording-(setup|scenario|scenario-plan|plan|publish)\b/.test(readFileSync(file, "utf-8"))) {
      console.log(
        `  ${name} still names the old skills (recording-*). They are runcast-setup, runcast-plan, ` +
          `runcast-scenario, runcast-scene, runcast-scene-3d and runcast-publish now: update the file (setup keeps a project's own files).`,
      );
    }
  }
}

/** A setting from the environment, else from the recording folder's .env.local. */
function projectSetting(name: string): string | undefined {
  if (process.env[name] !== undefined) return process.env[name];
  const file = path.join(projectDir, ".env.local");
  if (!existsSync(file)) return undefined;
  return parseEnv(readFileSync(file, "utf-8"))[name];
}

// --- running -----------------------------------------------------------------------

function linkedRuntime(): string | null {
  try {
    const real = realpathSync(path.join(projectDir, ".kit"));
    return existsSync(path.join(real, RUNTIME_MARKER)) ? real : null;
  } catch {
    return null;
  }
}

function requireRuntime(): string {
  const runtime = linkedRuntime();
  if (!runtime)
    fail(`${rel(projectDir)} is not set up: run setup first (it links .kit).`);
  return runtime;
}

function playwright(mode: "test" | "rehearsal", extra: Array<string>): void {
  const runtime = requireRuntime();
  const cli = path.join(
    runtime,
    "node_modules",
    "@playwright",
    "test",
    "cli.js",
  );
  run(process.execPath, [cli, "test", "-c", projectDir, ...extra], {
    REC_MODE: mode,
  });
}

/** The saved session: the login scenario saves it, or a person signs in (--manual). */
function session(): void {
  if (passThrough.includes("--manual") || passThrough.includes("--clear")) {
    // session.ts reads the project's real baseURL: --manual refuses there with no app.
    script(["scripts", "session.ts"], passThrough);
    return;
  }
  // No app, no sign-in: refused before a login scenario left from an app project could run.
  // hasBaseURL leans to "app", so an app project's config is not mistaken for this.
  const config = path.join(projectDir, "recording.config.ts");
  if (existsSync(config) && !hasBaseURL(readFileSync(config, "utf-8")))
    fail(`${NO_APP_MESSAGE} There is no sign-in to save: use scene() steps and cards instead.`);
  if (!existsSync(path.join(projectDir, "scenarios", "login.spec.ts")))
    fail(
      `No login scenario: sign in by hand with \`node ${path.join(rel(projectDir), ".kit", "cli.ts")} session --manual\`.`,
    );
  // The login scenario must sign in itself, even when .env.local says REC_SESSION=1.
  process.env.REC_SESSION = "0";
  process.env.REC_SAVE_SESSION = "1";
  // A file argument is a pattern Playwright looks for anywhere in the path:
  // "login.spec.ts" alone would also run admin-login.spec.ts.
  playwright("test", ["/scenarios/login\\.spec\\.ts$", ...passThrough]);
}

function script(parts: Array<string>, extra: Array<string>): void {
  const runtime = requireRuntime();
  run(process.execPath, [path.join(runtime, ...parts), ...extra], {});
}

/**
 * Runs a command and exits with its exit code (128 + the signal's number when
 * a signal ended it: 130, 143). It is the last thing a command does: the
 * caller returns right after. SIGTERM, and SIGINT when it did not come from
 * the terminal, are passed on, so stopping this process (an agent harness,
 * CI, `kill <pid>`) stops the command and what it runs (Blender, Chrome).
 * A Ctrl-C in the terminal already reaches the command (same process group):
 * passing it on again would make Playwright quit without cleaning up, so the
 * first SIGINT with a terminal is not passed on. A second SIGINT is passed on
 * always (a harness that keeps a terminal and sends `kill -INT` can still
 * stop the command), and a third kills the command outright. If
 * this process exits while the command still runs (an error; on Windows,
 * where signals do not apply), the command is killed; a hard kill of this
 * process (SIGKILL, a closed console) cannot do that.
 */
function run(
  file: string,
  argv: Array<string>,
  env: Record<string, string>,
): void {
  const child = spawn(file, argv, {
    stdio: "inherit",
    env: { ...process.env, REC_PROJECT: projectDir, ...env },
  });
  const terminal = isatty(0);
  let interrupts = 0;
  process.on("SIGINT", () => {
    interrupts++;
    if (interrupts >= 3) child.kill("SIGKILL");
    else if (!terminal || interrupts === 2) child.kill("SIGINT");
  });
  process.on("SIGTERM", () => child.kill("SIGTERM"));
  process.on("exit", () => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  });
  child.on("error", (error) => fail(error.message));
  child.on("exit", (code, signal) =>
    process.exit(code ?? (signal ? 128 + (constants.signals[signal] ?? 0) : 1)),
  );
}

// --- helpers -----------------------------------------------------------------------

/** The kit's own options; everything else passes through to the command. */
function parseArgs(list: Array<string>): {
  options: Record<string, string | undefined>;
  rest: Array<string>;
} {
  const known = new Set(["dir", "name", "base-url", "skills", "force", "no-app"]);
  const flags = new Set(["force", "no-app"]);
  const options: Record<string, string | undefined> = {};
  const rest: Array<string> = [];
  for (let i = 0; i < list.length; i++) {
    const arg = list[i] ?? "";
    const match = /^--([^=]+)(?:=(.*))?$/.exec(arg);
    const key = match?.[1];
    if (!match || !key || !known.has(key)) {
      rest.push(arg);
      continue;
    }
    const inline = match.at(2);
    if (inline !== undefined) options[key] = inline;
    else if (flags.has(key)) options[key] = "true";
    else options[key] = list[++i];
  }
  return { options, rest };
}

function hashTree(roots: Array<string>): string {
  const hash = createHash("sha256");
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const file of walk(root).sort()) {
      if (file.includes(`${path.sep}node_modules${path.sep}`)) continue;
      hash.update(path.relative(root, file));
      hash.update(readFileSync(file));
    }
  }
  return hash.digest("hex");
}

function walk(folder: string): Array<string> {
  return readdirSync(folder).flatMap((name) => {
    if (name === "node_modules" || name === ".git") return [];
    const file = path.join(folder, name);
    return statSync(file).isDirectory() ? walk(file) : [file];
  });
}

function packageName(root: string): string | undefined {
  try {
    return (
      JSON.parse(readFileSync(path.join(root, "package.json"), "utf-8")) as {
        name?: string;
      }
    ).name;
  } catch {
    return undefined;
  }
}

function has(cmd: string, argv: Array<string>): boolean {
  try {
    execFileSync(cmd, argv, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function chromeInstalled(): boolean {
  if (process.platform === "darwin") {
    return (
      existsSync("/Applications/Google Chrome.app") ||
      existsSync(path.join(homedir(), "Applications", "Google Chrome.app"))
    );
  }
  if (process.platform === "linux")
    return (
      has("google-chrome", ["--version"]) ||
      has("google-chrome-stable", ["--version"])
    );
  if (process.platform === "win32") {
    const roots = [
      process.env.ProgramFiles,
      process.env["ProgramFiles(x86)"],
      process.env.LOCALAPPDATA,
    ];
    return roots.some(
      (root) =>
        root &&
        existsSync(
          path.join(root, "Google", "Chrome", "Application", "chrome.exe"),
        ),
    );
  }
  return true; // elsewhere: let Playwright report it
}

function installHint(tool: string): string {
  if (process.platform === "darwin") return `brew install ${tool}`;
  if (process.platform === "linux") return `apt install ${tool}`;
  if (process.platform === "win32" && tool === "ffmpeg")
    return "winget install Gyan.FFmpeg (then open a new terminal)";
  return `install ${tool}`;
}

function rel(file: string): string {
  return path.relative(process.cwd(), file) || ".";
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
