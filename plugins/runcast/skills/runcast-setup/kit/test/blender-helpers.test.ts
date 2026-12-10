// The Blender helpers (blender/*.py): valid Python everywhere, and where
// Blender is installed, run.py builds a tiny set headless (no bake, so it
// stays fast) into a glb whose nodes land where the 3D runtime expects them.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { findBlender } from "../scripts/scene-assets.ts";

const KIT = path.resolve(import.meta.dirname, "..");
const FILES = ["common.py", "bake.py", "export.py", "run.py"];

const runs = (command: string, args: Array<string>) => {
  const result = spawnSync(command, args, { encoding: "utf-8", timeout: 30_000 });
  return result.status === 0;
};
const python = ["python3", "python"].find((name) => runs(name, ["--version"])) ?? null;
const blender = findBlender();

let dir: string;
before(() => {
  dir = mkdtempSync(path.join(tmpdir(), "runcast-blender-"));
});
after(() => rmSync(dir, { recursive: true, force: true }));

// The JSON chunk of a glb (12-byte header, then chunk length and type).
const glbJson = (file: string) => {
  const bytes = readFileSync(file);
  assert.equal(bytes.toString("utf-8", 0, 4), "glTF");
  const length = bytes.readUInt32LE(12);
  assert.equal(bytes.toString("utf-8", 16, 20), "JSON");
  return JSON.parse(bytes.toString("utf-8", 20, 20 + length));
};

test("the Blender helpers are valid Python", { skip: !python }, () => {
  for (const file of FILES) {
    const result = spawnSync(python!, ["-m", "py_compile", path.join(KIT, "blender", file)], {
      encoding: "utf-8",
      // Bytecode goes to the temporary folder, never into the kit.
      env: { ...process.env, PYTHONPYCACHEPREFIX: path.join(dir, "pycache") },
    });
    assert.equal(result.status, 0, result.stderr);
  }
});

test("run.py builds a set headless", { skip: !blender }, () => {
  const set = path.join(dir, "set");
  const assets = path.join(dir, "assets");
  mkdirSync(set, { recursive: true });
  // A lightmap of an earlier bake: --no-bake removes it, and says so.
  mkdirSync(path.join(assets, "lightmaps"), { recursive: true });
  writeFileSync(path.join(assets, "lightmaps", "static_shop.png"), "");
  writeFileSync(
    path.join(set, "layout.json"),
    JSON.stringify({ floor: [10, 8], crate: [1, 0, -2], counter: [-2, 0, 1] }),
  );
  writeFileSync(
    path.join(set, "build.py"),
    `from bake import add_sky, add_sun
from common import box, empty, join, mat, plane


def build(layout):
    add_sky("afternoon")
    add_sun((1, -2, -1), 3.0)
    w, d = layout["floor"]
    floor = plane("floor", w, d, (0, 0, 0), mat("floor", "#9a9a94"), facing="+Y")
    counter = box("counter", (2, 1, 0.6), layout["counter"], mat("counter", "#c0603a"), bevel=0.02)
    box("crate", (1, 1, 1), layout["crate"], mat("crate", "#5a7fa8"))
    empty("anchor_crate", layout["crate"])
    return [join("static_shop", [floor, counter])]
`,
  );
  const result = spawnSync(
    blender!,
    [
      "-b",
      "--factory-startup",
      "--python-exit-code",
      "1",
      "-P",
      path.join(KIT, "blender", "run.py"),
      "--",
      "--build",
      path.join(set, "build.py"),
      "--layout",
      path.join(set, "layout.json"),
      "--out",
      assets,
      "--no-bake",
    ],
    { encoding: "utf-8", timeout: 120_000 },
  );
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /BUILD OK/);
  assert.match(result.stdout, /^BUILD --no-bake removed the last bake's 1 lightmap\(s\): run without --no-bake to bake the light again$/m);
  assert.ok(!existsSync(path.join(assets, "lightmaps", "static_shop.png")));
  assert.ok(existsSync(path.join(assets, "set.glb")));
  assert.deepEqual(JSON.parse(readFileSync(path.join(assets, "lightmaps.json"), "utf-8")), {});
  assert.ok(!existsSync(path.join(KIT, "blender", "__pycache__")), "no bytecode in the kit");
  assert.ok(!existsSync(path.join(set, "__pycache__")), "no bytecode in the set folder");

  // Layout (x, y, z) is three.js (x, y, z): the glTF export undoes V().
  const gltf = glbJson(path.join(assets, "set.glb"));
  const node = (name: string) => gltf.nodes.find((n: { name: string }) => n.name === name);
  const near = (actual: Array<number>, expected: Array<number>) =>
    assert.ok(actual.every((v, i) => Math.abs(v - expected[i]) < 1e-5), `${actual} is not ${expected}`);
  near(node("anchor_crate").translation, [1, 0, -2]);
  near(node("crate").translation, [1, 0, -2]);
  const crate = gltf.accessors[gltf.meshes[node("crate").mesh].primitives[0].attributes.POSITION];
  near(crate.min, [-0.5, 0, -0.5]); // the box stands on its point
  near(crate.max, [0.5, 1, 0.5]);
  assert.ok(node("static_shop"), "the static group is one node");
  assert.ok(!node("floor") && !node("counter"), "joined objects are gone");
});
