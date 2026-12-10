// A 3D scene whose build reads a file that is not there: seek must reject
// with the runtime's message instead of drawing a black frame.
import { defineScene3d, fileBytes } from "../../.kit/core/scene3d/index.ts";

defineScene3d({
  duration: 1000,
  beats: [{ id: "only", at: 0 }],
  camera: [
    { t: 0, pos: [0, 1, 3], look: [0, 0.5, 0], fov: 40, hold: true },
    { t: 1000, pos: [0, 1, 3], look: [0, 0.5, 0], fov: 40, hold: true },
  ],
  build() {
    fileBytes("screens/none.png");
  },
});
