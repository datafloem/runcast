// AI-designed scenes: the contract check, and the example scene in a browser.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { after, before, test } from "node:test";
import { chromium, type Browser, type Page } from "@playwright/test";
import { sceneBase, sceneHash, sceneInputsHash, sceneProblems, sceneWorld } from "../core/scene.ts";

const EXAMPLE = path.resolve(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "runcast-scene",
  "example",
  "index.html",
);

let browser: Browser;
let page: Page;
before(async () => {
  browser = await chromium.launch({
    channel: process.env.REC_CHANNEL === "chromium" ? undefined : "chrome",
  });
  page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
});
after(async () => {
  await browser.close();
});

const start = () => {};

test("screens are checked when present", () => {
  const ok = { duration: 3000, start, seek: async () => {}, beats: [{ id: "a", at: 0 }] };
  assert.deepEqual(sceneProblems({ ...ok, screens: [{ id: "orders", route: "/orders", clip: 4, steps: [{ click: "text=New order" }] }] }), []);
  assert.match(sceneProblems({ ...ok, screens: [{ id: "orders", route: "orders" }] }).join(" "), /route must start with \//);
  assert.match(sceneProblems({ ...ok, screens: [{ id: "a", route: "/" }, { id: "a", route: "/x" }] }).join(" "), /screen id "a" is used twice/);
  assert.match(sceneProblems({ ...ok, screens: [{ id: "a", route: "/", clip: 60 }] }).join(" "), /clip/);
  assert.deepEqual(sceneProblems({ ...ok, screens: [{ id: "orders", route: "/orders", clips: 4 }] }), [
    'screen "orders": unknown key "clips": a screen takes id, route, clip, size and steps.',
  ]);
});

test("sceneProblems accepts the example and names each defect", async () => {
  await page.goto(`${pathToFileURL(EXAMPLE).href}?record`);
  const declared = await page.evaluateHandle(
    () => (window as unknown as { runcastScene?: unknown }).runcastScene,
  );
  assert.deepEqual(await page.evaluate(sceneProblems, declared), []);

  assert.match(sceneProblems(undefined).join(" "), /runcastScene/);
  assert.match(
    sceneProblems({ duration: 3000, beats: [{ id: "a", at: 0 }] }).join(" "),
    /start\(\)/,
  );
  assert.match(
    sceneProblems({
      duration: 3000,
      start,
      beats: [
        { id: "b", at: 1000 },
        { id: "a", at: 500 },
      ],
    }).join(" "),
    /time order/,
  );
  assert.match(
    sceneProblems({ duration: 3000, start, beats: [{ id: "late", at: 4000 }] }).join(" "),
    /after the scene's end/,
  );
  assert.match(
    sceneProblems({
      duration: 3000,
      start,
      beats: [
        { id: "a", at: 0 },
        { id: "a", at: 100 },
      ],
    }).join(" "),
    /twice/,
  );
  assert.match(sceneProblems({ duration: 0, start, beats: [] }).join(" "), /duration/);
});

test("example scene plays its beats", async () => {
  await page.goto(`${pathToFileURL(EXAMPLE).href}?record`);
  const { beats, duration } = await page.evaluate(() => {
    const scene = (window as unknown as {
      runcastScene: { duration: number; beats: Array<{ id: string; at: number }> };
    }).runcastScene;
    return { beats: scene.beats, duration: scene.duration };
  });
  const opacity = (id: string) =>
    page.locator(`[data-beat="${id}"]`).evaluate((el) => Number(getComputedStyle(el).opacity));
  // Nothing plays before start() (?record: no autoplay).
  await page.waitForTimeout(300);
  for (const beat of beats) assert.ok((await opacity(beat.id)) < 0.05, `${beat.id} shows before start`);

  await page.evaluate(() => (window as unknown as { runcastScene: { start(): void } }).runcastScene.start());
  // Seek the scene's animations instead of waiting: no wall clock in the test.
  const seek = (ms: number) =>
    page.evaluate((t) => {
      for (const animation of document.getAnimations()) {
        animation.pause();
        animation.currentTime = t;
      }
    }, ms);
  for (const [i, beat] of beats.entries()) {
    const next = beats[i + 1]?.at ?? duration;
    // Settled just before the next beat starts.
    await seek(next - 100);
    assert.ok((await opacity(beat.id)) > 0.95, `${beat.id} not shown by ${next} ms`);
    if (beats[i + 1]) {
      assert.ok((await opacity(beats[i + 1]!.id)) < 0.05, `${beats[i + 1]!.id} shows early`);
    }
  }
});

test("seek and problems are checked when present", () => {
  const ok = { duration: 3000, start, beats: [{ id: "a", at: 0 }] };
  assert.deepEqual(sceneProblems({ ...ok, seek: async () => {} }), []);
  assert.match(sceneProblems({ ...ok, seek: 5 }).join(" "), /seek must be a function/);
  assert.deepEqual(sceneProblems({ ...ok, problems: ['beat "a" does not end on a camera hold (at 3000 ms).'] }),
    ['beat "a" does not end on a camera hold (at 3000 ms).']);
  assert.match(sceneProblems({ ...ok, problems: "no" }).join(" "), /problems must be a list/);
});

test("sceneWorld reads the world a scene names", () => {
  assert.equal(sceneWorld(`defineScene3d({ world: "office", duration: 8000 })`), "office");
  assert.equal(sceneWorld(`defineScene3d({ world: 'shop-floor' })`), "shop-floor");
  assert.equal(sceneWorld(`defineScene3d({ duration: 8000 })`), null);
  assert.equal(sceneWorld(`defineScene3d({ headlines: [{ title: "Orders around the world: live" }] })`), null);
  assert.equal(sceneWorld(`const w = "x"; defineScene3d({ world: w })`), null);
  for (const bad of ['""', '"a/b"', '".."', '"Office"']) {
    assert.throws(() => sceneWorld(`defineScene3d({ world: ${bad} })`), /not a valid name/, bad);
  }
});

test("sceneBase strips a variant", () => {
  assert.equal(sceneBase("orders@headlines"), "orders");
  assert.equal(sceneBase("orders"), "orders");
});

test("reference images do not change a scene's hash", () => {
  const project = mkdtempSync(path.join(tmpdir(), "runcast-ref-"));
  try {
    const put = (rel: string, text: string) => {
      const file = path.join(project, rel);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, text);
    };
    const dir = path.join(project, "scenes", "orders");
    put("scenes/orders/index.html", "<p>orders</p>");
    const before = sceneHash(dir);
    put("scenes/orders/reference/look.png", "png");
    assert.equal(sceneHash(dir), before);
    put("scenes/orders/assets/look.png", "png");
    assert.notEqual(sceneHash(dir), before);

    put("scenes/shop/scene.ts", `defineScene3d({ world: "office" })`);
    put("worlds/office/world.ts", "export {}");
    const inputs = sceneInputsHash(project, "shop");
    put("worlds/office/reference/look.png", "png");
    assert.equal(sceneInputsHash(project, "shop"), inputs);
    put("worlds/office/assets/reference/look.png", "png");
    assert.notEqual(sceneInputsHash(project, "shop"), inputs);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});
