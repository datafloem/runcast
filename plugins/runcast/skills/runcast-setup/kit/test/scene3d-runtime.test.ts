// The 3D scene runtime in a browser: the contract before any GPU work, seek
// drawing the same pixels for the same time, headlines, load errors.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { chromium, expect, type Browser, type Page } from "@playwright/test";
import { sceneProblems } from "../core/scene-contract.ts";
import { buildScene } from "../core/scene3d-build.ts";

const kitDir = path.resolve(import.meta.dirname, "..");
const fixtures = path.join(import.meta.dirname, "scene3d");
let project: string;
let browser: Browser;
let page: Page;
let fixtureUrl: string;
let missingFileFixtureUrl: string;

/** Copies a fixture into the project's scenes/ as `name`, builds it, returns its URL. */
async function addScene(fixture: string, name: string): Promise<string> {
  const dir = path.join(project, "scenes", name);
  mkdirSync(path.dirname(dir), { recursive: true });
  cpSync(path.join(fixtures, fixture), dir, { recursive: true });
  await buildScene(project, name);
  return pathToFileURL(path.join(dir, "index.html")).href;
}

before(async () => {
  project = mkdtempSync(path.join(tmpdir(), "runcast-scene3d-"));
  writeFileSync(
    path.join(project, "recording.config.ts"),
    `export default { dir: import.meta.dirname, name: "Demo", baseURL: "http://localhost" };\n`,
  );
  symlinkSync(kitDir, path.join(project, ".kit"), process.platform === "win32" ? "junction" : "dir");
  fixtureUrl = await addScene("fixture", "tiny");
  missingFileFixtureUrl = await addScene("missing-file", "missing-file");
  browser = await chromium.launch({
    channel: process.env.REC_CHANNEL === "chromium" ? undefined : "chrome",
    args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  });
  page = await browser.newPage({ viewport: { width: 320, height: 180 }, deviceScaleFactor: 1 });
  await page.route(/^(https?|wss?):/i, (route) => route.abort());
});
after(async () => {
  await browser?.close();
  rmSync(project, { recursive: true, force: true });
});

test("the contract is set before any GPU work", async () => {
  await page.goto(`${fixtureUrl}?record`);
  const declared = await page.evaluateHandle(() => (window as any).runcastScene);
  assert.deepEqual(await page.evaluate(sceneProblems, declared), []);
  assert.equal(await page.evaluate(() => document.querySelectorAll("canvas").length), 0);
});

test("seek draws the same pixels for the same time", async () => {
  await page.goto(`${fixtureUrl}?record&ss=1`);
  const at = async (ms: number) => {
    await page.evaluate((t) => (window as any).runcastScene.seek(t), ms);
    return page.screenshot();
  };
  const a = await at(1200);
  await at(300);
  assert.ok((await at(1200)).equals(a));
});

test("a fresh page draws the same pixels for the same time", async () => {
  const shot = async () => {
    const fresh = await browser.newPage({ viewport: { width: 320, height: 180 }, deviceScaleFactor: 1 });
    await fresh.route(/^(https?|wss?):/i, (route) => route.abort());
    await fresh.goto(`${fixtureUrl}?record&ss=1`);
    await fresh.evaluate(() => (window as any).runcastScene.seek(700));
    const png = await fresh.screenshot();
    await fresh.close();
    return png;
  };
  assert.ok((await shot()).equals(await shot()));
});

test("headlines show only with ?headlines", async () => {
  await page.goto(`${fixtureUrl}?record&ss=1`);
  await page.evaluate(() => (window as any).runcastScene.seek(500));
  assert.equal(await page.getByText("A new order").count(), 0);
  await page.goto(`${fixtureUrl}?record&ss=1&headlines`);
  await page.evaluate(() => (window as any).runcastScene.seek(500));
  await expect(page.getByText("A new order")).toBeVisible();
});

test("a load error rejects seek with the runtime's message", async () => {
  await page.goto(`${missingFileFixtureUrl}?record`); // its build() calls fileBytes("screens/none.png")
  await assert.rejects(page.evaluate(() => (window as any).runcastScene.seek(0)), /Missing file: screens\/none\.png/);
});
