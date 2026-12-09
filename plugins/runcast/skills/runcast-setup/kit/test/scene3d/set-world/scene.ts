// A 3D scene in the world "depot": the test writes worlds/depot/assets/
// (set.glb, lightmaps.json, lightmaps/floor.png) and a set.glb of the
// scene's own without lightmaps, then probes loadSet() and loadSet("scene").
import { defineScene3d, type Vec3 } from "../../.kit/core/scene3d/index.ts";
import { expose } from "../set/probe.ts";

const POSE = { pos: [0, 1, 3] as Vec3, look: [0, 1, 0] as Vec3, fov: 40 };

defineScene3d({
  duration: 1000,
  beats: [{ id: "only", at: 0 }],
  camera: [
    { t: 0, ...POSE, hold: true },
    { t: 1000, ...POSE, hold: true },
  ],
  world: "depot",
  build(ctx) {
    expose(ctx.renderer);
  },
});
