// A supplied transparent PNG hung as a poster (left, framed), an opaque one
// (top right) and a tile as a block's material map (right). The test writes the PNGs (assets/images/
// logo.png, wide.png, tile.png) and an SVG it must refuse, and probes the
// runtime's own functions through window.__images.
import {
  THREE,
  block,
  defineScene3d,
  floor,
  imageTexture,
  picture,
  type Vec3,
} from "../../.kit/core/scene3d/index.ts";

const POSE = { pos: [0, 1, 2.4] as Vec3, look: [0, 1, 0] as Vec3, fov: 40 };

defineScene3d({
  duration: 1000,
  beats: [{ id: "only", at: 0 }],
  camera: [
    { t: 0, ...POSE, hold: true },
    { t: 1000, ...POSE, hold: true },
  ],
  background: "#808890",
  async build({ scene }) {
    scene.add(new THREE.AmbientLight("#ffffff", 1.5), floor({ size: 6 }));
    scene.add(picture({ texture: await imageTexture("assets/images/logo.png"), width: 0.8, at: [-0.6, 1, 0], frame: true }));
    // An opaque picture, top right: the test checks it is drawn in its own colour.
    scene.add(picture({ texture: await imageTexture("assets/images/wide.png"), width: 0.6, at: [0.6, 1.25, 0] }));
    const box = block({ size: [0.6, 0.6, 0.6], at: [0.6, 0.3, 0] });
    (box.material as THREE.MeshStandardMaterial).map = await imageTexture("assets/images/tile.png", { repeat: [2, 2] });
    scene.add(box);
    (window as unknown as { __images: unknown }).__images = { imageTexture, picture };
  },
});
