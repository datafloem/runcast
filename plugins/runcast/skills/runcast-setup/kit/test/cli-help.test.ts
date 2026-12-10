// The CLI's help is its header comment, whole.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";

test("help prints the whole header comment", () => {
  const out = execFileSync(process.execPath, [path.join(import.meta.dirname, "..", "cli.ts"), "help"], {
    encoding: "utf-8",
  });
  assert.match(out, /explore \[paths\]/);
  assert.match(out, /its \.kit link \(gitignored\) points at the runtime\.\s*$/);
});

test("help names the 3D scene commands", () => {
  const out = execFileSync(process.execPath, [path.join(import.meta.dirname, "..", "cli.ts"), "help"], {
    encoding: "utf-8",
  });
  assert.match(out, /scene check/);
  assert.match(out, /scene still/);
  assert.match(out, /scene screens \[--only a,b\]/);
  assert.match(out, /--allow-software/);
});

test("help names setup --no-app", () => {
  const out = execFileSync(process.execPath, [path.join(import.meta.dirname, "..", "cli.ts"), "help"], {
    encoding: "utf-8",
  });
  assert.match(out, /setup \[--dir tests\/recording\] \[--name "My App"\] \[--base-url URL \| --no-app\]/);
  assert.match(out, /--no-app: a film of scenes and cards/);
});

test("scene check, still and screens refuse a 2D scene", async () => {
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { spawnSync } = await import("node:child_process");
  const dir = mkdtempSync(path.join(tmpdir(), "runcast-scene-cli-"));
  try {
    writeFileSync(
      path.join(dir, "recording.config.ts"),
      `export default { dir: import.meta.dirname, name: "Demo", baseURL: "http://localhost" };\n`,
    );
    mkdirSync(path.join(dir, "scenes", "flat"), { recursive: true });
    writeFileSync(
      path.join(dir, "scenes", "flat", "index.html"),
      `<!doctype html><script>window.runcastScene = { duration: 500, beats: [{ id: "a", at: 0 }], start() {} };</script>\n`,
    );
    const script = path.join(import.meta.dirname, "..", "scripts", "scene.ts");
    for (const args of [["check", "flat"], ["still", "flat", "--at", "100"]]) {
      const run = spawnSync(process.execPath, [script, ...args], {
        encoding: "utf-8",
        env: { ...process.env, REC_PROJECT: dir },
      });
      assert.equal(run.status, 1, `${args.join(" ")}: ${run.stdout}${run.stderr}`);
      assert.match(run.stderr, /flat is a 2D scene: check and still are for 3D scenes \(scene\.ts with seek\)\./);
    }
    const screens = spawnSync(process.execPath, [script, "screens", "flat"], {
      encoding: "utf-8",
      env: { ...process.env, REC_PROJECT: dir },
    });
    assert.equal(screens.status, 1, `screens: ${screens.stdout}${screens.stderr}`);
    assert.match(screens.stderr, /flat is a 2D scene: screens are for 3D scenes \(scene\.ts with screens\)\./);
    for (const command of ["preview", "render"]) {
      const run = spawnSync(process.execPath, [script, command, "flat", "--headlines"], {
        encoding: "utf-8",
        env: { ...process.env, REC_PROJECT: dir },
      });
      assert.equal(run.status, 1, `${command}: ${run.stdout}${run.stderr}`);
      assert.match(run.stderr, /flat is a 2D scene: --headlines is for 3D scenes \(scene\.ts with seek\)\./);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a scene name is a folder name: paths and flags in its place are refused", async () => {
  const { mkdtempSync, rmSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { spawnSync } = await import("node:child_process");
  const dir = mkdtempSync(path.join(tmpdir(), "runcast-scene-name-"));
  try {
    writeFileSync(path.join(dir, "recording.config.ts"), `export default { dir: import.meta.dirname, name: "Demo" };\n`);
    const script = path.join(import.meta.dirname, "..", "scripts", "scene.ts");
    const run = (...args: Array<string>) =>
      spawnSync(process.execPath, [script, ...args], { encoding: "utf-8", env: { ...process.env, REC_PROJECT: dir } });
    for (const name of ["../../x", "../x", "a/b", "a\\b", "shop/../x", "..", ".hidden", ""]) {
      const result = run("render", name);
      assert.equal(result.status, 1, `${JSON.stringify(name)}: ${result.stdout}${result.stderr}`);
      assert.match(result.stderr, /is not a scene name: a scene is a folder in scenes\/, named without \/ or \\ and not starting with \. or -/, name);
    }
    // Folder names that worked before stay valid: dots inside, letters of any script.
    for (const name of ["intro.v2", "Überblick", "a b"]) {
      const result = run("render", name);
      assert.equal(result.status, 1, name);
      assert.match(result.stderr, /^No scene .*index\.html\.$/m, `${name}: ${result.stderr}`);
    }
    const flag = run("assets", "--world", "shop");
    assert.equal(flag.status, 1, flag.stdout + flag.stderr);
    assert.match(flag.stderr, /^"--world" is not a scene name: the name comes first, like scene assets shop --world\.\nUsage: /);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("commands run through a project's .kit link find that project", async () => {
  const { mkdtempSync, mkdirSync, rmSync, symlinkSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { spawnSync } = await import("node:child_process");
  const root = mkdtempSync(path.join(tmpdir(), "runcast-link-"));
  try {
    mkdirSync(path.join(root, "demos", "acme"), { recursive: true });
    symlinkSync(path.join(import.meta.dirname, ".."), path.join(root, "demos", "acme", ".kit"), "dir");
    const run = spawnSync(process.execPath, ["demos/acme/.kit/cli.ts", "session"], { cwd: root, encoding: "utf-8" });
    assert.match(`${run.stdout}${run.stderr}`, /node demos\/acme\/\.kit\/cli\.ts session --manual/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
