// A tiny 3D scene for the kit's tests: one block, two beats, one headline.
// Kept small and fast: the tests may draw it in software WebGL.
import { block, daylight, defineScene3d } from "../../.kit/core/scene3d/index.ts";

defineScene3d({
  duration: 1000,
  beats: [
    { id: "arrive", at: 0 },
    { id: "settle", at: 500 },
  ],
  camera: [
    { t: 0, pos: [3, 2.2, 4], look: [0, 0.5, 0], fov: 40, hold: true },
    { t: 500, pos: [2.2, 1.6, 3.2], look: [0, 0.5, 0], fov: 38, hold: true },
    { t: 1000, pos: [1.8, 1.4, 2.8], look: [0, 0.5, 0], fov: 36, hold: true },
  ],
  build({ scene, brand }) {
    daylight(scene, {});
    scene.add(block({ size: [1, 1, 1], color: brand.color, at: [0, 0.5, 0] }));
  },
  headlines: [{ from: 0, to: 800, title: "A new order" }],
});
