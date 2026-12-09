// The tiny scene, whose WebGL context is lost past half its duration (as
// after a GPU reset or the computer sleeping): the frames from there on must
// fail, not be captured blank.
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
  update(t, { renderer }) {
    if (t > 500) renderer.forceContextLoss();
  },
});
