// Prints the WebGL renderer of headless Chrome started as a 3D scene starts
// it (WebGL on the GPU, no software fallback), or "none" without WebGL 2.
// Exits 0 on a GPU, 2 in software or without WebGL (1: Chrome did not start).
// doctor runs it from the runtime: node <runtime>/scripts/gpu.ts
import { chromium } from "@playwright/test";
import { captureChannel } from "../core/tab-capture.ts";
import { gpuArgs, isSoftwareRenderer, webglRenderer } from "./video/frame-capture.ts";

const browser = await chromium.launch({
  channel: captureChannel(),
  headless: true,
  args: gpuArgs(process.platform, false),
});
try {
  const page = await browser.newPage();
  const renderer = await webglRenderer(page);
  console.log(renderer);
  if (renderer === "none" || isSoftwareRenderer(renderer)) process.exitCode = 2;
} finally {
  await browser.close();
}
