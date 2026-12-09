// Prints the WebGL renderer of headless Chrome started as a 3D scene starts
// it (WebGL on the GPU, no software fallback), or "none" without WebGL 2.
// --allow-software: as `--allow-software` starts it (SwiftShader when the
// GPU gives no WebGL 2). Exits 0 on a GPU, 2 in software or without WebGL
// (1: Chrome did not start).
// doctor runs it from the runtime: node <runtime>/scripts/gpu.ts
import { isSoftwareRenderer, launchWebGL } from "./video/frame-capture.ts";

const { browser, renderer } = await launchWebGL(process.argv.includes("--allow-software"));
try {
  console.log(renderer);
  if (renderer === "none" || isSoftwareRenderer(renderer)) process.exitCode = 2;
} finally {
  await browser.close();
}
