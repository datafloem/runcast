// Order journey: a 3D scene built in code alone, no model files. A new order
// waits on the shop counter, travels along a line of light and lands on its
// warehouse shelf. The counter's monitor lists today's orders, drawn from t;
// #1042 joins the list as the box appears. Three beats, each ending on a
// camera hold:
//   counter (0 to 2.5 s), travel (2.5 to 6 s), shelf (6 to 8 s).
// Every frame is a function of its time: build() makes the set once,
// update(t) places what moves. The brand colour comes from --runcast-brand.
import {
  THREE,
  block,
  daylight,
  defineScene3d,
  drawnScreen,
  floor,
  glowPoints,
  lightLine,
  screen,
  span,
  tag,
  type Effect,
  type Tag,
  type Vec3,
} from "../../.kit/core/scene3d/index.ts";

const BACKGROUND = "#1c2027";
const COUNTER_X = -2.6;
const SHELF_X = 2.6;
const SHELF_Z = -0.25;
const BOX: Vec3 = [0.42, 0.3, 0.36];
// The free place on the shelf's middle board, where the order lands.
const SLOT: Vec3 = [SHELF_X + 0.42, 0.72 + BOX[1] / 2, SHELF_Z];
const START: Vec3 = [COUNTER_X + 0.2, 1.0 + BOX[1] / 2, 0.05];
// When the order appears, travels and arrives (ms).
const APPEAR: [number, number] = [400, 1100];
const TRAVEL: [number, number] = [2900, 5700];
// Today's orders on the counter's monitor; the last is the box that travels.
// The footer adds up the rows shown, so its numbers always agree with them.
const ORDERS = [
  { id: 1039, customer: "Ada Byrne", items: 2, total: 48.0 },
  { id: 1040, customer: "Jonas Kell", items: 1, total: 19.9 },
  { id: 1041, customer: "Rosa Lind", items: 4, total: 112.4 },
  { id: 1042, customer: "Mila Novak", items: 3, total: 86.5 },
];
const NEW_ORDER = 1042;

// Made in build(), placed in update(t).
let order: THREE.Mesh;
let route: THREE.CatmullRomCurve3;
let line: Effect;
let orderTag: Tag;
let shelfTag: Tag;

/** Fades a tag or a light line (a mesh with a transparent basic material) to opacity `a`. */
function fade(object: THREE.Object3D, a: number): void {
  (object as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>).material.opacity = a;
  if (a <= 0.001) object.visible = false;
}

/** The monitor's order list at t: the new order fades in while its box appears, then counts in the footer. */
function drawOrders(ctx: CanvasRenderingContext2D, t: number, accent: string): void {
  ctx.fillStyle = "#f4f2ee";
  ctx.fillRect(0, 0, 800, 500);
  ctx.fillStyle = "#1f2630";
  ctx.font = "600 40px sans-serif";
  ctx.fillText("Orders today", 40, 70);
  ctx.font = "28px sans-serif";
  ctx.fillStyle = "#4b5563";
  ctx.fillText("Order", 40, 125);
  ctx.fillText("Customer", 190, 125);
  ctx.fillText("Items", 500, 125);
  ctx.textAlign = "right";
  ctx.fillText("Total", 760, 125);
  ctx.textAlign = "left";
  const arrived = span(t, APPEAR[0], APPEAR[1]);
  ORDERS.forEach((order, row) => {
    const y = 185 + row * 64;
    const fresh = order.id === NEW_ORDER;
    ctx.globalAlpha = fresh ? arrived : 1;
    if (fresh) {
      ctx.fillStyle = accent;
      ctx.fillRect(24, y - 42, 6, 56);
    }
    ctx.fillStyle = "#1f2630";
    ctx.font = `${fresh ? "600 " : ""}30px sans-serif`;
    ctx.fillText(`#${order.id}`, 40, y);
    ctx.fillText(order.customer, 190, y);
    ctx.fillText(String(order.items), 500, y);
    ctx.textAlign = "right";
    ctx.fillText(order.total.toFixed(2), 760, y);
    ctx.textAlign = "left";
    ctx.globalAlpha = 1;
  });
  // The footer counts the new order once its row is in.
  const shown = ORDERS.filter((order) => order.id !== NEW_ORDER || arrived >= 1);
  const sum = shown.reduce((total, order) => total + order.total, 0);
  ctx.fillStyle = "#d9d5ce";
  ctx.fillRect(40, 440, 720, 2);
  ctx.fillStyle = "#1f2630";
  ctx.font = "600 30px sans-serif";
  ctx.fillText(`${shown.length} orders`, 40, 482);
  ctx.textAlign = "right";
  ctx.fillText(sum.toFixed(2), 760, 482);
  ctx.textAlign = "left";
}

defineScene3d({
  duration: 8000,
  beats: [
    { id: "counter", at: 0 },
    { id: "travel", at: 2500 },
    { id: "shelf", at: 6000 },
  ],
  camera: [
    { t: 0, pos: [-0.9, 2.8, 4.8], look: [COUNTER_X + 0.1, 0.62, 0.5], fov: 34, hold: true },
    { t: 2500, pos: [-1.3, 2.5, 4.0], look: [COUNTER_X + 0.15, 0.66, 0.5], fov: 32, hold: true },
    { t: 4300, pos: [0, 3.3, 6.2], look: [0, 0.55, 0.4], fov: 40 },
    { t: 6000, pos: [1.0, 2.8, 5.2], look: [SHELF_X - 0.15, 0.72, 0.3], fov: 36, hold: true },
    { t: 8000, pos: [2.3, 2.35, 4.4], look: [SLOT[0] - 0.15, 0.62, 0], fov: 30, hold: true },
  ],
  background: BACKGROUND,
  build({ scene, brand, rng }) {
    daylight(scene, { sun: [-4, 9, 6] });
    scene.fog = new THREE.Fog(BACKGROUND, 8, 22);
    scene.add(floor({ size: 60, color: "#4a4f57" }));

    // The shop counter: a light body, a wooden top, a brand stripe and a
    // monitor whose order list is drawn from t (16:10, like its face).
    scene.add(block({ size: [1.5, 0.95, 0.7], color: "#ece8e1", at: [COUNTER_X, 0.475, 0] }));
    scene.add(block({ size: [1.62, 0.05, 0.8], color: "#7a6450", at: [COUNTER_X, 0.975, 0] }));
    scene.add(block({ size: [1.52, 0.05, 0.02], color: brand.color, at: [COUNTER_X, 0.82, 0.355] }));
    const accent = brand.color.getStyle();
    const list = drawnScreen({ width: 800, height: 500, draw: (ctx, t) => drawOrders(ctx, t, accent) });
    scene.add(screen({ width: 0.48, height: 0.3, at: [COUNTER_X - 0.5, 1.0, -0.15], turn: 0.4, texture: list }));

    // The warehouse shelf: two uprights, four boards, boxes in seeded sizes.
    const board = 1.9;
    for (const side of [-1, 1]) {
      scene.add(block({ size: [0.05, 1.95, 0.5], color: "#4a4f57", at: [SHELF_X + (side * board) / 2, 0.975, SHELF_Z] }));
    }
    const levels = [0.12, 0.72, 1.32, 1.92];
    for (const y of levels) scene.add(block({ size: [board, 0.04, 0.5], color: "#cbb999", at: [SHELF_X, y - 0.02, SHELF_Z] }));
    const random = rng(1042);
    const cardboard = ["#c49b6c", "#b48a5e", "#d2b086", "#a98257"];
    levels.slice(0, 3).forEach((y, level) => {
      let x = SHELF_X - board / 2 + 0.06;
      while (x < SHELF_X + board / 2 - 0.3) {
        const w = 0.28 + random() * 0.22;
        const h = 0.2 + random() * 0.28;
        const free = level === 1 && x + w > SLOT[0] - BOX[0] / 2 - 0.04 && x < SLOT[0] + BOX[0] / 2 + 0.04;
        if (free) {
          x = SLOT[0] + BOX[0] / 2 + 0.06;
          continue;
        }
        if (x + w > SHELF_X + board / 2 - 0.04) break;
        const color = cardboard[Math.floor(random() * cardboard.length)]!;
        scene.add(block({ size: [w, h, 0.34 + random() * 0.08], color, at: [x + w / 2, y + h / 2, SHELF_Z] }));
        x += w + 0.04 + random() * 0.05;
      }
    });

    // The light line on the floor, from the counter to the shelf: drawn during
    // travel, faded once the order is on its shelf.
    line = lightLine({
      path: [
        [COUNTER_X, 0.012, 0.5],
        [-1.4, 0.012, 1.15],
        [0, 0.012, 1.3],
        [1.4, 0.012, 1.1],
        [SLOT[0], 0.012, 0.3],
      ],
      color: brand.color,
      width: 0.05,
      from: 2600,
      to: 4600,
    });
    scene.add(line.object);
    scene.add(glowPoints({ points: [[COUNTER_X, 0.03, 0.5]], color: brand.color, size: 0.35, show: [2500, 2900] }).object);

    // The order: a box in the brand colour, and the path it travels along.
    order = block({ size: BOX, color: brand.color });
    scene.add(order);
    route = new THREE.CatmullRomCurve3(
      [START, [-1.95, 1.5, 0.7], [-0.8, 0.8, 1.15], [0.8, 0.8, 1.1], [2.2, 0.95, 0.6], [SLOT[0], SLOT[1], 0.3], SLOT].map(
        (p) => new THREE.Vector3(...p),
      ),
      false,
      "centripetal",
    );
    orderTag = tag({ text: "Order #1042", at: [0, 0, 0], height: 0.16 });
    shelfTag = tag({ text: "Order #1042", sub: "Shelf B3", at: [SLOT[0], SLOT[1] + 0.42, SLOT[2] + 0.3], height: 0.16 });
    scene.add(orderTag.object, shelfTag.object);
  },
  update(t) {
    // Counter: the order drops onto the counter and grows to its size.
    const grow = span(t, APPEAR[0], APPEAR[1]);
    order.scale.setScalar(Math.max(0.001, grow));
    // Travel: along the route, eased; it lands on the shelf before the beat ends.
    const along = span(t, TRAVEL[0], TRAVEL[1]);
    const p = route.getPointAt(along);
    order.position.set(p.x, p.y + (1 - grow) * 0.25, p.z);
    order.rotation.y = Math.sin(along * Math.PI) * 0.35;
    // The tag rides above the order; on the shelf it hands over to one with the place.
    // Visibility too is set from t on every frame: nothing carries over from the last seek.
    orderTag.object.position.set(p.x, p.y + 0.36, p.z + 0.1);
    const handOver = span(t, 6000, 6450);
    orderTag.object.visible = shelfTag.object.visible = true;
    fade(orderTag.object, span(t, 900, 1400) * (1 - handOver));
    fade(shelfTag.object, handOver);
    // The line hides itself until it draws: only fade it, never show it here.
    fade(line.object, 1 - span(t, 6000, 6800));
  },
  headlines: [
    // Each stays whole until its beat's hold: a longer voice line can hold that frame.
    { from: 300, to: 2800, title: "A new order" },
    { from: 6000, to: 8400, title: "On its shelf in minutes" },
  ],
});
