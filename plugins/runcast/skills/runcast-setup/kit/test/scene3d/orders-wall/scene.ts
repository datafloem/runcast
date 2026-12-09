// A 3D scene whose contract lists two app screens, for `scene screens`: a
// still of the customer list and a one-second clip of a live page. Its
// monitors read them from screens/ once they are captured.
import { daylight, defineScene3d, screen, screenTexture } from "../../.kit/core/scene3d/index.ts";

const FACE = { width: 0.64, height: 0.4 };

defineScene3d({
  duration: 1000,
  beats: [{ id: "wall", at: 0 }],
  camera: [
    { t: 0, pos: [0, 1, 2], look: [0, 1, 0], fov: 40, hold: true },
    { t: 1000, pos: [0, 1, 2], look: [0, 1, 0], fov: 40, hold: true },
  ],
  screens: [
    { id: "list", route: "/app/customers", size: { width: 800, height: 500 } },
    { id: "live", route: "/poll", clip: 1 },
  ],
  async build({ scene }) {
    daylight(scene, {});
    scene.add(screen({ ...FACE, at: [-0.36, 0.6, 0], texture: await screenTexture("list") }));
    scene.add(screen({ ...FACE, at: [0.36, 0.6, 0], texture: await screenTexture("live") }));
  },
});
