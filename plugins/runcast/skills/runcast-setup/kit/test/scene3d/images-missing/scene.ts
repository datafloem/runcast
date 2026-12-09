// A 3D scene whose image has no file: the build must fail at run time with a
// message naming the folder to put it in.
import { defineScene3d, imageTexture, picture } from "../../.kit/core/scene3d/index.ts";

defineScene3d({
  duration: 1000,
  beats: [{ id: "only", at: 0 }],
  camera: [
    { t: 0, pos: [0, 1, 2], look: [0, 1, 0], fov: 40, hold: true },
    { t: 1000, pos: [0, 1, 2], look: [0, 1, 0], fov: 40, hold: true },
  ],
  async build({ scene }) {
    scene.add(picture({ texture: await imageTexture("assets/images/logo.png"), width: 1 }));
  },
});
