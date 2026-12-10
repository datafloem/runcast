// steps.open goes to a page of the app, under its base path; a project with
// no app (no baseURL) has no page to open, but runs scenes and cards.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { appUrl } from "../core/scenario.ts";

test("paths are resolved under the base URL's path", () => {
  assert.equal(appUrl("/customers", "https://example.com/app"), "https://example.com/app/customers");
  assert.equal(appUrl("/", "https://example.com/app/"), "https://example.com/app/");
  assert.equal(appUrl("customers?page=2", "http://localhost:3000"), "http://localhost:3000/customers?page=2");
  assert.equal(appUrl("https://other.example/x", "http://localhost:3000"), "https://other.example/x");
});

const KIT = path.resolve(import.meta.dirname, "..");
const EXAMPLE = path.resolve(KIT, "..", "..", "runcast-scene", "example");
let project: string;

// A made-up project with no app: recording.config.ts has no baseURL.
before(() => {
  project = mkdtempSync(path.join(tmpdir(), "runcast-no-app-"));
  symlinkSync(KIT, path.join(project, ".kit"), process.platform === "win32" ? "junction" : "dir");
  writeFileSync(path.join(project, "kit.ts"), `export * from "./.kit/core/index.ts";\n`);
  writeFileSync(path.join(project, "package.json"), `{ "private": true, "type": "module" }\n`);
  writeFileSync(
    path.join(project, "recording.config.ts"),
    `import { defineProject } from "./kit.ts";\n` +
      `export default defineProject({ dir: import.meta.dirname, name: "Orders Film" });\n`,
  );
  writeFileSync(
    path.join(project, "playwright.config.ts"),
    `import project from "./recording.config.ts";\n` +
      `import { definePlaywrightConfig } from "./.kit/core/playwright.ts";\n` +
      `export default await definePlaywrightConfig(project);\n`,
  );
  mkdirSync(path.join(project, "scenes"));
  cpSync(EXAMPLE, path.join(project, "scenes", "flow"), { recursive: true });
  mkdirSync(path.join(project, "scenarios"));
  writeFileSync(
    path.join(project, "scenarios", "open.spec.ts"),
    `import { open, scenario, test } from "../kit.ts";\n` +
      `test("open", scenario({ steps: [open({ path: "/customers" })] }));\n`,
  );
  writeFileSync(
    path.join(project, "scenarios", "film.spec.ts"),
    `import { hold, scenario, scene, test } from "../kit.ts";\n` +
      `test("film", scenario({\n` +
      `  intro: { title: "Orders" },\n` +
      `  outro: { title: "Thanks" },\n` +
      `  steps: [scene({ name: "flow" }), hold({ ms: 500 })],\n` +
      `}));\n`,
  );
});
after(() => {
  rmSync(project, { recursive: true, force: true });
});

/** A test-mode Playwright run of one scenario of the no-app project. */
function playwright(file: string): { status: number | null; output: string } {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("REC_")));
  const run = spawnSync(
    process.execPath,
    [path.join(KIT, "node_modules", "@playwright", "test", "cli.js"), "test", "-c", project, file],
    { cwd: project, encoding: "utf-8", env: { ...clean, REC_MODE: "test", REC_PROJECT: project } },
  );
  return { status: run.status, output: `${run.stdout}\n${run.stderr}` };
}

/** Runs a scenario whose only step is open({ path: "/customers" }); rejects with its output when it fails. */
async function runOpenWithoutBaseURL(): Promise<void> {
  const run = playwright("open.spec.ts");
  if (run.status !== 0) throw new Error(run.output);
}

test("open() in a project with no app says why", async () => {
  await assert.rejects(runOpenWithoutBaseURL(), /has no app/);
  await assert.rejects(runOpenWithoutBaseURL(), /open\(\{ path: "\/customers" \}\) needs the app/);
});

test("a scenario of scenes and cards runs in a project with no app", () => {
  const run = playwright("film.spec.ts");
  assert.equal(run.status, 0, run.output);
  assert.match(run.output, /1 passed/);
});
