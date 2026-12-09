// A dark grey drawn screen on black, far out of focus: the test checks that
// its blurred edge fades smoothly (the colour mask is blurred like the
// picture). Dark grey, where tone mapping and the screen's own colour differ
// most.
import { defineScene3d, drawnScreen, screen, type Vec3 } from "../../.kit/core/scene3d/index.ts";

const FACE = { width: 0.8, height: 0.45 };
// The face's centre stands 1 m high: screen() lifts a face 0.12 m above its base.
const BASE = 1 - 0.12 - FACE.height / 2;
// Focused 50 m away: the monitor 1.5 m off is as blurred as the focus pass allows.
const POSE = { pos: [0, 1, 1.5] as Vec3, look: [0, 1, 0] as Vec3, fov: 40, focus: 50, aperture: 1.2 };

defineScene3d({
  duration: 1000,
  beats: [{ id: "only", at: 0 }],
  camera: [
    { t: 0, ...POSE, hold: true },
    { t: 1000, ...POSE, hold: true },
  ],
  background: "#000000",
  build({ scene }) {
    const grey = drawnScreen({
      width: 64,
      height: 36,
      draw(ctx) {
        ctx.fillStyle = "#404040";
        ctx.fillRect(0, 0, 64, 36);
      },
    });
    scene.add(screen({ ...FACE, at: [0, BASE, 0], texture: grey }));
  },
});
