// The tiny scene with a state leak: every draw turns the block a little
// further, whatever t is, so the same frame drawn twice differs.
import { block, daylight, defineScene3d } from "../../.kit/core/scene3d/index.ts";
import type { Object3D } from "three";

let cube: Object3D | null = null;
let draws = 0;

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
    cube = block({ size: [1, 1, 1], color: brand.color, at: [0, 0.5, 0] });
    scene.add(cube);
  },
  update() {
    draws++;
    if (cube) cube.rotation.y = draws * 0.3;
  },
});
