// A 3D scene with no set of its own and no world: the test probes the set
// loader through window.__set (probe.ts), and loadSet() here names the
// missing scenes/set/assets/set.glb.
import { defineScene3d, type Vec3 } from "../../.kit/core/scene3d/index.ts";
import { expose } from "./probe.ts";

const POSE = { pos: [0, 1, 3] as Vec3, look: [0, 1, 0] as Vec3, fov: 40 };

defineScene3d({
  duration: 1000,
  beats: [{ id: "only", at: 0 }],
  camera: [
    { t: 0, ...POSE, hold: true },
    { t: 1000, ...POSE, hold: true },
  ],
  build(ctx) {
    expose(ctx.renderer);
  },
});
