// Three monitors side by side, seen straight on: a supplied still (left;
// its top-left quarter is green), a clip the test makes with ffmpeg
// (centre; red for 0.5 s, then blue) and a drawn screen (right). In front of
// the gap between the centre and right monitors: a grey bar (lower) and a tag
// (upper), each half over the right screen and half off it.
import { THREE, defineScene3d, drawnScreen, screen, screenTexture, tag, type Vec3 } from "../../.kit/core/scene3d/index.ts";

const FACE = { width: 0.48, height: 0.27 };
// The faces' centres stand 1 m high: screen() lifts a face 0.12 m above its base.
const BASE = 1 - 0.12 - FACE.height / 2;
// 1.6 m of wall fills the 16:9 frame at 40 degrees.
const POSE = { pos: [0, 1, 1.236] as Vec3, look: [0, 1, 0] as Vec3, fov: 40 };

defineScene3d({
  duration: 1000,
  beats: [
    { id: "red", at: 0 },
    { id: "blue", at: 500 },
  ],
  camera: [
    { t: 0, ...POSE, hold: true },
    { t: 500, ...POSE, hold: true },
    { t: 1000, ...POSE, hold: true },
  ],
  background: "#000000",
  async build({ scene }) {
    const still = await screenTexture("still");
    const clip = await screenTexture("clip");
    const drawn = drawnScreen({
      width: 160,
      height: 90,
      draw(ctx, t) {
        // A dark app background: the test checks it is drawn in its own colour.
        ctx.fillStyle = "#0f172a";
        ctx.fillRect(0, 0, 160, 90);
        ctx.fillStyle = "#f0c040";
        ctx.fillRect(10, 10, (140 * t) / 1000, 70);
      },
    });
    scene.add(screen({ ...FACE, at: [-0.52, BASE, 0], texture: still }));
    scene.add(screen({ ...FACE, at: [0, BASE, 0], texture: clip }));
    scene.add(screen({ ...FACE, at: [0.52, BASE, 0], texture: drawn }));
    // Unlit and not marked: tone-mapped like any solid, also where it covers a screen.
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.04, 0.02), new THREE.MeshBasicMaterial({ color: "#808080" }));
    bar.position.set(0.26, 0.92, 0.1);
    scene.add(bar);
    scene.add(tag({ text: "Order #1042", at: [0.26, 1.08, 0.1], height: 0.1 }).object);
  },
});
