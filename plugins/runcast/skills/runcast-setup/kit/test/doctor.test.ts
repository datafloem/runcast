// doctor's hints for projects updating from screen capture and old skill names.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

const CLI = path.join(import.meta.dirname, "..", "cli.ts");

test("doctor names the old screen page size and stale skill names", () => {
  const project = mkdtempSync(path.join(tmpdir(), "runcast-doctor-"));
  try {
    writeFileSync(path.join(project, "recording.config.ts"), "export default {};\n");
    mkdirSync(path.join(project, ".captures", "orders", "capture"), { recursive: true });
    writeFileSync(
      path.join(project, ".captures", "orders", "capture", "events.json"),
      JSON.stringify({ viewport: { width: 1800, height: 993 }, scale: 2, video: { file: "screen.mkv" } }),
    );
    writeFileSync(
      path.join(project, "AGENTS.md"),
      "Read [`recording-scenario`](.kit/skills/recording-scenario/SKILL.md) first.\n",
    );
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("REC_")));
    const out = execFileSync(process.execPath, [CLI, "doctor", "--dir", project], {
      encoding: "utf-8",
      env: clean,
    });
    assert.match(out, /REC_PAGE_WIDTH=1800/);
    assert.match(out, /REC_SCALE=2/);
    assert.match(out, /AGENTS\.md.*recording-/);
    // Blender and WebGL are informational: never a ✗.
    assert.match(out, /^– Blender(: .+ \(scene assets\)| not found \(only needed for baked 3D sets\))/m);
    assert.match(out, /^– WebGL not checked/m, "no runtime linked: the probe does not run");
    assert.doesNotMatch(out, /^✗ (Blender|WebGL)/m);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

function doctorOut(config: string, env: Record<string, string> = {}, envLocal?: string): string {
  const project = mkdtempSync(path.join(tmpdir(), "runcast-doctor-"));
  try {
    writeFileSync(path.join(project, "recording.config.ts"), config);
    if (envLocal !== undefined) writeFileSync(path.join(project, ".env.local"), envLocal);
    const clean = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith("REC_") && k !== "APP_BASE_URL"),
    );
    return execFileSync(process.execPath, [CLI, "doctor", "--dir", project], {
      encoding: "utf-8",
      env: { ...clean, ...env },
    });
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}

const APP_CONFIG = 'export default { baseURL: process.env.APP_BASE_URL ?? "http://localhost:3000" };\n';

test("doctor reports a project with no app as valid, .env.local optional", () => {
  const out = doctorOut('// baseURL: "x"\nexport default { name: "demo" };\n');
  assert.match(out, /^✓ No app: scenes and cards only/m);
  assert.match(out, /^– \.env\.local/m);
  assert.doesNotMatch(out, /^✗ \.env\.local/m);
});

test("doctor still wants .env.local in an app project", () => {
  const out = doctorOut(APP_CONFIG);
  assert.doesNotMatch(out, /No app: scenes and cards only/);
  assert.match(out, /^✗ \.env\.local/m);
});

test("doctor flags an empty APP_BASE_URL that would turn an app project into no app", () => {
  assert.match(doctorOut(APP_CONFIG, {}, "APP_BASE_URL=\n"), /^✗ APP_BASE_URL is empty in \.env\.local.*no app/m);
  assert.match(doctorOut(APP_CONFIG, { APP_BASE_URL: "" }), /^✗ APP_BASE_URL is empty/m);
  assert.doesNotMatch(doctorOut(APP_CONFIG, {}, "APP_BASE_URL=http://x\n"), /APP_BASE_URL is empty/);
});

test("session without --manual in a no-app project fails with the no-app message", () => {
  const project = mkdtempSync(path.join(tmpdir(), "runcast-doctor-"));
  try {
    writeFileSync(path.join(project, "recording.config.ts"), "export default {};\n");
    const r = spawnSync(process.execPath, [CLI, "session", "--dir", project], { encoding: "utf-8" });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr + r.stdout, /This project has no app/);
    assert.doesNotMatch(r.stderr + r.stdout, /session --manual/);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});
