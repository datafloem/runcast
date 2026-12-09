// Shop floor: a 3D scene on a set built and baked in Blender. set/build.py
// models a small shop (a counter, shelves, a doorway to a back room) and
// `scene assets shop-floor` bakes its afternoon light into assets/; this file
// loads that set and adds what moves, in code: a new order's parcel appears
// on the counter, crosses the shop and slides onto its shelf. Three beats,
// each ending on a camera hold:
//   counter (0 to 2.6 s), travel (2.6 to 6 s), shelf (6 to 8.5 s).
// The set's light is baked, so the scene adds no lights: the parcel takes its
// light from the baked shop, seen from the middle of the room as an
// environment map. The brand colour comes from --runcast-brand.
import { THREE, block, defineScene3d, loadSet, span, tag, type Tag, type Vec3 } from "../../.kit/core/scene3d/index.ts";

const PARCEL: Vec3 = [0.34, 0.24, 0.3];
// When the parcel appears and travels (ms).
const APPEAR: [number, number] = [400, 1000];
const TRAVEL: [number, number] = [2800, 5700];

// Made in build(), placed in update(t).
let parcel: THREE.Group;
let route: THREE.CatmullRomCurve3;
let shadow: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
let orderTag: Tag;
let shelfTag: Tag;
let set: THREE.Object3D;
const down = new THREE.Raycaster();
const DOWN = new THREE.Vector3(0, -1, 0);

/** Fades a tag (a mesh with a transparent basic material) to opacity `a`. */
function fade(object: THREE.Object3D, a: number): void {
  (object as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>).material.opacity = a;
  object.visible = a > 0.001;
}

/** A soft round shadow to lay under the parcel: the set's light is baked, so nothing that moves casts one. */
function contactShadow(): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  const glow = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  glow.addColorStop(0, "rgba(0,0,0,1)");
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 128, 128);
  const material = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(canvas), transparent: true, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

defineScene3d({
  duration: 8500,
  beats: [
    { id: "counter", at: 0 },
    { id: "travel", at: 2600 },
    { id: "shelf", at: 6000 },
  ],
  camera: [
    { t: 0, pos: [0.9, 2.05, 3.9], look: [-1.5, 0.95, 0.3], fov: 38, hold: true },
    { t: 2600, pos: [0.6, 1.95, 3.5], look: [-1.4, 1.0, 0.4], fov: 36, hold: true },
    { t: 4300, pos: [0.2, 2.2, 4.4], look: [1.0, 1.0, -1.4], fov: 44 },
    { t: 6000, pos: [1.0, 1.8, 1.0], look: [3.8, 1.15, -0.9], fov: 40, hold: true },
    { t: 8500, pos: [1.5, 1.6, 0.3], look: [3.8, 1.2, -0.6], fov: 36, hold: true },
  ],
  // The sky seen through the window and the doorway's far side.
  background: "#d9e1ea",
  look: { ao: 0.4 },
  async build({ scene, renderer, brand }) {
    const baked = await loadSet();
    scene.add(baked.root);
    set = baked.root;
    const { counter, shelf } = baked.anchors;
    if (!counter || !shelf) throw new Error("set.glb has no anchor_counter or anchor_shelf: run scene assets shop-floor again.");

    // Light for what moves: the baked shop, seen from the middle of the room.
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(scene, 0, 0.1, 30, { position: new THREE.Vector3(0.5, 1.4, 0.5) }).texture;
    pmrem.dispose();

    // The parcel: a box in the brand colour with a strip of tape.
    parcel = new THREE.Group();
    parcel.add(block({ size: PARCEL, color: brand.color }));
    parcel.add(block({ size: [0.07, PARCEL[1] + 0.004, PARCEL[2] + 0.004], color: "#efe6d2" }));
    scene.add(parcel);
    shadow = contactShadow();
    scene.add(shadow);

    // From the counter, up over the shop floor, and into its free place on the shelf
    // (that shelf faces the shop, so the parcel slides in along +x).
    const half = PARCEL[1] / 2;
    route = new THREE.CatmullRomCurve3(
      [
        [counter.x, counter.y + half, counter.z],
        [counter.x + 0.5, counter.y + 0.6, counter.z + 0.4],
        [0.6, 1.7, 1.1],
        [2.3, 1.55, 0.3],
        [shelf.x - 0.6, shelf.y + half + 0.04, shelf.z],
        [shelf.x, shelf.y + half, shelf.z],
      ].map((p) => new THREE.Vector3(p[0], p[1], p[2])),
      false,
      "centripetal",
    );
    orderTag = tag({ text: "Order #1042", at: [0, 0, 0], height: 0.15 });
    shelfTag = tag({ text: "Order #1042", sub: "Shelf B3", at: [shelf.x - 0.2, shelf.y + 0.45, shelf.z], height: 0.15 });
    scene.add(orderTag.object, shelfTag.object);
  },
  update(t) {
    // Counter: the parcel drops onto the counter as it grows to its size.
    const grow = span(t, APPEAR[0], APPEAR[1]);
    parcel.scale.setScalar(Math.max(0.001, grow));
    // Travel: along the route, eased; on its shelf before the beat ends.
    const along = span(t, TRAVEL[0], TRAVEL[1]);
    const p = route.getPointAt(along);
    parcel.position.set(p.x, p.y + (1 - grow) * 0.4, p.z);
    parcel.rotation.y = Math.sin(along * Math.PI) * 0.6;

    // The shadow lies on whatever is under the parcel, softer and lighter the higher it flies.
    down.set(new THREE.Vector3(p.x, p.y, p.z), DOWN);
    const hit = down.intersectObject(set, true)[0];
    const height = hit ? p.y - PARCEL[1] / 2 - hit.point.y : 9;
    shadow.position.set(p.x, (hit?.point.y ?? 0) + 0.003, p.z);
    shadow.scale.setScalar((0.55 + height * 0.5) * Math.max(0.001, grow));
    shadow.material.opacity = 0.55 * grow * Math.max(0, 1 - height / 1.6);

    // The tag rides above the parcel; on the shelf it hands over to one with the place.
    orderTag.object.position.set(p.x, p.y + 0.34, p.z + 0.05);
    const handOver = span(t, 6000, 6450);
    fade(orderTag.object, span(t, 900, 1400) * (1 - handOver));
    fade(shelfTag.object, handOver);
  },
  headlines: [
    // Each stays whole until its beat's hold: a longer voice line can hold that frame.
    { from: 300, to: 2900, title: "A new order" },
    { from: 6000, to: 8900, title: "On its shelf in minutes" },
  ],
});
