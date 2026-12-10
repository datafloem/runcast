// A 3D scene whose screen has no file: seek must reject with a message
// naming the file to add.
import { defineScene3d, screen, screenTexture } from "../../.kit/core/scene3d/index.ts";

defineScene3d({
  duration: 1000,
  beats: [{ id: "only", at: 0 }],
  camera: [
    { t: 0, pos: [0, 1, 2], look: [0, 1, 0], fov: 40, hold: true },
    { t: 1000, pos: [0, 1, 2], look: [0, 1, 0], fov: 40, hold: true },
  ],
  async build({ scene }) {
    scene.add(screen({ width: 0.6, height: 0.34, texture: await screenTexture("orders") }));
  },
});
