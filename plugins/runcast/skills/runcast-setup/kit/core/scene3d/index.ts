// The browser runtime of 3D scenes: the one module a scene imports, as
// `../../.kit/core/scene3d/index.ts`. Scenes never import three themselves:
// it is re-exported as THREE. Renaming or removing an export breaks
// projects' scenes, like a change to core/index.ts breaks their scenarios.
export * as THREE from "three";
export { cameraAt, span, type CameraKey, type CameraPose, type Vec3 } from "./timeline.ts";
export { mulberry32 } from "./rng.ts";
export { defineScene3d, type Scene3d, type Scene3dContext } from "./define.ts";
export type { Headline } from "./headlines.ts";
export type { ScreenAction, ScreenShot } from "../scene-contract.ts";
export { keepColours, LAYER_FX, LAYER_GLASS, LAYER_SOLID, type Look } from "./post.ts";
export { block, daylight, desk, floor, picture, rack, room, screen } from "./parts.ts";
export { arc, braid, glowPoints, lightLine, type Effect, type TimeWindow } from "./fx.ts";
export { tag, type Tag } from "./labels.ts";
export { blobUrl, fileBytes, hasFile, imageBitmap } from "./files.ts";
export { drawnScreen, screenTexture } from "./screens.ts";
export { imageTexture } from "./images.ts";
export { loadSet, parseSet, type BakedSet } from "./set.ts";
