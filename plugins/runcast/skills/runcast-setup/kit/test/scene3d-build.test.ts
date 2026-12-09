// The 3D build step: scene.ts is bundled next to index.html, files inlined.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { buildScene } from "../core/scene3d-build.ts";

const kitDir = path.resolve(import.meta.dirname, "..");
let project: string;

const scene = (name: string, files: Record<string, string | Buffer>) => {
  const dir = path.join(project, "scenes", name);
  mkdirSync(dir, { recursive: true });
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), body);
  }
};

before(() => {
  project = mkdtempSync(path.join(tmpdir(), "runcast-build-"));
  writeFileSync(
    path.join(project, "recording.config.ts"),
    `export default { dir: import.meta.dirname, name: "Demo", baseURL: "http://localhost" };\n`,
  );
  symlinkSync(kitDir, path.join(project, ".kit"), process.platform === "win32" ? "junction" : "dir");
  scene("flow", { "index.html": "<html></html>" });
  scene("journey", {
    "index.html": `<script src="scene.bundle.js"></script>`,
    "scene.ts": `import * as timeline from "../../.kit/core/scene3d/timeline.ts";\nconsole.log(Object.keys(timeline));\n`,
    "screens/a.png": Buffer.from([1, 2, 3]),
  });
  scene("broken", { "index.html": "<html></html>", "scene.ts": "const = ;" });
  scene("lost", { "index.html": "<html></html>", "scene.ts": `export default { world: "nowhere" };` });
});
after(() => rmSync(project, { recursive: true, force: true }));

test("a 2D scene has nothing to build", async () => {
  assert.equal(await buildScene(project, "flow"), null);
});

test("scene.ts is bundled next to index.html with its files inlined", async () => {
  const bundle = await buildScene(project, "journey");
  assert.equal(bundle, path.join(project, "scenes", "journey", "scene.bundle.js"));
  const text = readFileSync(bundle!, "utf-8");
  assert.match(text, /__runcastFiles/);
  assert.match(text, /"scene\/screens\/a\.png"/);
  assert.match(text, /AQID/); // base64 of 1,2,3
  assert.match(text, /var __runcastWorld = null;/);
  assert.doesNotMatch(text, /^import /m); // one classic script
});

test("a variant builds the base scene", async () => {
  const bundle = await buildScene(project, "journey@headlines");
  assert.equal(bundle, path.join(project, "scenes", "journey", "scene.bundle.js"));
});

test("a build error names the file from any folder", async () => {
  const cwd = process.cwd();
  process.chdir(tmpdir());
  try {
    await assert.rejects(buildScene(project, "broken"), (error: Error) => {
      assert.match(error.message, /scenes\/broken\/scene\.ts does not build/);
      assert.match(error.message, /^scenes\/broken\/scene\.ts:1:/m);
      return true;
    });
  } finally {
    process.chdir(cwd);
  }
});

test("a missing world is named", async () => {
  await assert.rejects(buildScene(project, "lost"), /names world "nowhere", but worlds\/nowhere\/ does not exist/);
});
