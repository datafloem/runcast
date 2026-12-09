// setup --no-app: a film project (scenes and cards) for a product with no web
// app. Slow: setup builds a runtime in a temporary REC_KIT_HOME (one npm ci).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
