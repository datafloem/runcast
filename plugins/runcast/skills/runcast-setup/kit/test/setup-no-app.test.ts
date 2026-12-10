// setup --no-app: a film project (scenes and cards) for a product with no web
// app. Slow: setup builds a runtime in a temporary REC_KIT_HOME (one npm ci).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { stripTypeScriptTypes } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

const CLI = path.join(import.meta.dirname, "..", "cli.ts");
// The temporary project and runtime home, made by the first setup.
const root = mkdtempSync(path.join(tmpdir(), "runcast-no-app-"));
const home = mkdtempSync(path.join(tmpdir(), "runcast-no-app-home-"));
const dir = path.join(root, "tests", "recording");

/** The environment without the caller's Runcast settings, with the temporary runtime home. */
function env(): NodeJS.ProcessEnv {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("REC_")));
  return { ...clean, REC_KIT_HOME: home };
}

before(() => {
  const result = spawnSync(
    process.execPath,
    [CLI, "setup", "--no-app", "--dir", "tests/recording", "--name", "Orders Film"],
    { cwd: root, encoding: "utf-8", env: env() },
  );
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
after(() => {
  rmSync(root, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

test("setup --no-app writes a film project without app files", () => {
  const dir = path.join(root, "tests", "recording");
  assert.ok(existsSync(path.join(dir, "scenes", "opening", "scene.ts")));
  assert.ok(existsSync(path.join(dir, "scenarios", "film.spec.ts")));
  assert.ok(!existsSync(path.join(dir, "scenarios", "login.spec.ts")));
  assert.ok(!existsSync(path.join(dir, "helpers", "auth.ts")));
  assert.doesNotMatch(readFileSync(path.join(dir, "recording.config.ts"), "utf-8"), /baseURL/);
});

test("the no-app files name the product and keep account lines out", () => {
  assert.ok(!existsSync(path.join(dir, "steps", "auth.ts")));
  assert.match(readFileSync(path.join(dir, "scenes", "opening", "scene.ts"), "utf-8"), /"Orders Film"/);
  assert.match(readFileSync(path.join(dir, "recording.config.ts"), "utf-8"), /name: "Orders Film"/);
  assert.doesNotMatch(readFileSync(path.join(dir, ".env.example"), "utf-8"), /APP_USERNAME|APP_PASSWORD|APP_BASE_URL/);
  assert.doesNotMatch(readFileSync(path.join(dir, "steps", "index.ts"), "utf-8"), /auth|open/);
  assert.doesNotMatch(readFileSync(path.join(dir, "PROJECT.md"), "utf-8"), /\{\{|Screen map|Selectors/);
});

test("the starter film passes its test run", () => {
  const result = spawnSync(process.execPath, [path.join(dir, ".kit", "cli.ts"), "test"], { cwd: root, encoding: "utf-8" });
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("setup --no-app over an app project is refused without --force, and replaces it with --force", () => {
  const other = mkdtempSync(path.join(tmpdir(), "runcast-no-app-over-"));
  const folder = path.join(other, "tests", "recording");
  try {
    mkdirSync(path.join(folder, "scenarios"), { recursive: true });
    writeFileSync(
      path.join(folder, "recording.config.ts"),
      `export default { dir: import.meta.dirname, name: "Orders", baseURL: "http://localhost:3000" };\n`,
    );
    writeFileSync(path.join(folder, "scenarios", "login.spec.ts"), "// the app's login scenario\n");
    const refused = spawnSync(process.execPath, [CLI, "setup", "--no-app"], { cwd: other, encoding: "utf-8", env: env() });
    assert.equal(refused.status, 1, refused.stdout + refused.stderr);
    assert.match(refused.stderr, /recording\.config\.ts has the app's baseURL/);
    assert.match(refused.stderr, /setup --no-app --force/);
    assert.ok(!existsSync(path.join(folder, "scenes")));

    const forced = spawnSync(process.execPath, [CLI, "setup", "--no-app", "--force"], {
      cwd: other,
      encoding: "utf-8",
      env: env(),
    });
    assert.equal(forced.status, 0, forced.stdout + forced.stderr);
    assert.doesNotMatch(readFileSync(path.join(folder, "recording.config.ts"), "utf-8"), /baseURL/);
    assert.ok(existsSync(path.join(folder, "scenes", "opening", "scene.ts")));
    assert.match(forced.stdout, /has no sign-in: delete tests\/recording\/scenarios\/login\.spec\.ts/);
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});

/** Every file setup wrote in a recording folder (not the .kit link). */
function written(folder: string): Array<string> {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === ".kit") return [];
    const file = path.join(folder, entry.name);
    return entry.isDirectory() ? written(file) : [file];
  });
}

test("a product name with quotes is written as code that compiles, and no placeholder is left", () => {
  const other = mkdtempSync(path.join(tmpdir(), "runcast-no-app-name-"));
  const folder = path.join(other, "tests", "recording");
  try {
    const result = spawnSync(process.execPath, [CLI, "setup", "--no-app", "--name", `The "Box" <Co>`], {
      cwd: other,
      encoding: "utf-8",
      env: env(),
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(readFileSync(path.join(folder, "scenarios", "film.spec.ts"), "utf-8"), /title: "The \\"Box\\" <Co>"/);
    assert.match(readFileSync(path.join(folder, "scenes", "opening", "scene.ts"), "utf-8"), /title: "The \\"Box\\" <Co>"/);
    assert.match(readFileSync(path.join(folder, "recording.config.ts"), "utf-8"), /name: "The \\"Box\\" <Co>"/);
    assert.match(readFileSync(path.join(folder, "scenes", "opening", "index.html"), "utf-8"), /<title>The &quot;Box&quot; &lt;Co&gt;: opening<\/title>/);
    for (const file of [...written(folder), ...written(dir)]) {
      const text = readFileSync(file, "utf-8");
      assert.doesNotMatch(text, /\{\{[A-Z_]+\}\}/, file);
      // Parses as TypeScript (a quote left unescaped would end a string early).
      if (file.endsWith(".ts")) assert.doesNotThrow(() => stripTypeScriptTypes(text), file);
    }
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});

test("setup --no-app runs again over a film project whose strings hold '...' or 'baseURL'", () => {
  const other = mkdtempSync(path.join(tmpdir(), "runcast-no-app-again-"));
  const folder = path.join(other, "tests", "recording");
  try {
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      path.join(folder, "recording.config.ts"),
      `export default { dir: import.meta.dirname, name: "Wait... what", tagline: "see https://example.com baseURL" };\n`,
    );
    const again = spawnSync(process.execPath, [CLI, "setup", "--no-app"], { cwd: other, encoding: "utf-8", env: env() });
    assert.equal(again.status, 0, again.stdout + again.stderr);
    assert.doesNotMatch(again.stderr, /has the app's baseURL/);
    assert.match(again.stdout, /No app: scenes and cards only/);
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});

test("--no-app and --base-url do not go together", () => {
  const other = mkdtempSync(path.join(tmpdir(), "runcast-no-app-url-"));
  try {
    const result = spawnSync(process.execPath, [CLI, "setup", "--no-app", "--base-url", "http://localhost:3000"], {
      cwd: other,
      encoding: "utf-8",
      env: env(),
    });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /--no-app and --base-url do not go together\./);
    assert.ok(!existsSync(path.join(other, "tests")));
  } finally {
    rmSync(other, { recursive: true, force: true });
  }
});
