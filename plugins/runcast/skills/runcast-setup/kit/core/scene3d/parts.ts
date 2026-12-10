// The procedural kit: plain parts for a scene without a Blender set. Sizes
// are metres, y is up, `at` is where a part stands (its base on the floor
// or on a desk), `turn` turns it around the vertical axis (radians). Every
// part casts and receives shadows and sits on LAYER_SOLID.
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { keepColours } from "./post.ts";
import { mulberry32 } from "./rng.ts";
import type { Vec3 } from "./timeline.ts";

type Color = THREE.ColorRepresentation;

// The scene's renderer, set by defineScene3d before build(): daylight needs
// it for its environment map.
let activeRenderer: THREE.WebGLRenderer | null = null;
export function useRenderer(renderer: THREE.WebGLRenderer | null): void {
  activeRenderer = renderer;
}

function solid<T extends THREE.Object3D>(object: T): T {
  object.traverse((o) => {
    o.castShadow = true;
    o.receiveShadow = true;
  });
  return object;
}

function place<T extends THREE.Object3D>(object: T, at?: Vec3, turn?: number): T {
  if (at) object.position.set(...at);
  if (turn) object.rotation.y = turn;
  return object;
}

const matte = (color: Color, roughness = 0.8, metalness = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

/** A square floor of `size` metres, centred on the origin. */
export function floor(opts: { size: number; color?: Color }): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(opts.size, opts.size), matte(opts.color ?? "#b8b4ac", 0.92));
  mesh.rotation.x = -Math.PI / 2;
  mesh.receiveShadow = true;
  return mesh;
}

/**
 * A room seen from inside: floor, walls and ceiling as one box drawn on its
 * inner faces, centred on the origin with its floor at y = 0. From outside,
 * the near walls disappear (a doll's house view).
 */
export function room(opts: { width: number; depth: number; height: number; color?: Color }): THREE.Mesh {
  const material = matte(opts.color ?? "#d3cfc7", 0.95);
  material.side = THREE.BackSide;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(opts.width, opts.height, opts.depth), material);
  // Its floor sits 2 mm low, so a floor() or a rug laid at y = 0 does not flicker against it.
  mesh.position.y = opts.height / 2 - 0.002;
  mesh.receiveShadow = true;
  return mesh;
}

/** A box with softly rounded edges; `at` is its centre. */
export function block(opts: { size: Vec3; color?: Color; at?: Vec3 }): THREE.Mesh {
  const [x, y, z] = opts.size;
  const radius = Math.min(x, y, z) * 0.04;
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(x, y, z, 2, radius), matte(opts.color ?? "#d8d4cc", 0.55));
  return solid(place(mesh, opts.at));
}

/** A desk: a top at 0.74 m on four legs. */
export function desk(opts: { width?: number; depth?: number; at?: Vec3; turn?: number } = {}): THREE.Group {
  const width = opts.width ?? 1.4;
  const depth = opts.depth ?? 0.7;
  const group = new THREE.Group();
  const top = new THREE.Mesh(new RoundedBoxGeometry(width, 0.03, depth, 2, 0.008), matte("#cdb89a", 0.6));
  top.position.y = 0.725;
  group.add(top);
  const legMaterial = matte("#3a3d42", 0.4, 0.6);
  const leg = new THREE.CylinderGeometry(0.018, 0.018, 0.71, 12);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const mesh = new THREE.Mesh(leg, legMaterial);
      mesh.position.set(sx * (width / 2 - 0.06), 0.355, sz * (depth / 2 - 0.06));
      group.add(mesh);
    }
  }
  return solid(place(group, opts.at, opts.turn));
}

/**
 * A monitor on a stand, facing +z before `turn`: a bezel and a face of
 * `width` x `height` metres. The face's material is a MeshBasicMaterial
 * (it gives light rather than taking it), in `userData.face`; its mesh is
 * `userData.faceMesh`. `texture` (screenTexture or drawnScreen) is shown
 * on the face, stretched to it: give the face the picture's proportions.
 * The face keeps its own colours: no grade, grain or tone mapping.
 */
export function screen(opts: { width: number; height: number; at?: Vec3; turn?: number; texture?: THREE.Texture }): THREE.Group {
  const { width, height } = opts;
  const group = new THREE.Group();
  const lift = 0.12;
  const dark = matte("#1c1f24", 0.45, 0.3);
  const bezel = new THREE.Mesh(new RoundedBoxGeometry(width + 0.03, height + 0.03, 0.025, 2, 0.006), dark);
  bezel.position.set(0, lift + height / 2, 0);
  const face = opts.texture
    ? new THREE.MeshBasicMaterial({ color: "#ffffff", map: opts.texture })
    : new THREE.MeshBasicMaterial({ color: "#1b2230" });
  const faceMesh = new THREE.Mesh(new THREE.PlaneGeometry(width, height), face);
  faceMesh.position.set(0, lift + height / 2, 0.0131);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.04, lift + height / 2, 0.02), dark);
  neck.position.set(0, (lift + height / 2) / 2, -0.03);
  const base = new THREE.Mesh(new RoundedBoxGeometry(0.22, 0.012, 0.16, 2, 0.004), dark);
  base.position.set(0, 0.006, -0.03);
  group.add(bezel, faceMesh, neck, base);
  solid(group);
  faceMesh.castShadow = false;
  keepColours(faceMesh);
  group.userData["face"] = face;
  group.userData["faceMesh"] = faceMesh;
  return place(group, opts.at, opts.turn);
}

/**
 * A supplied image hung as a poster, a sign or a logo on a wall: a plane
 * `width` metres wide at the image's own proportions, facing +z before
 * `turn`, centred on `at`. Transparent areas of a PNG stay clear. `frame`
 * adds a thin dark frame. Get the texture from imageTexture(). The plane is
 * `userData.plane`. The image shows its own colours, like a screen: unlit
 * (light and shadows do not change it), with no grade, grain or tone mapping.
 */
export function picture(opts: { texture: THREE.Texture; width: number; at?: Vec3; turn?: number; frame?: boolean }): THREE.Group {
  const image = opts.texture.image as { width?: number; height?: number } | undefined;
  if (!image?.width || !image.height) throw new Error("picture(): the texture has no image (get it from imageTexture()).");
  const width = opts.width;
  const height = (width * image.height) / image.width;
  const group = new THREE.Group();
  // Blended, never alpha-tested: soft edges stay soft. It writes no depth, so
  // nothing behind it is cut, and it is pulled toward the camera so it does
  // not flicker against the wall it hangs on.
  const material = new THREE.MeshBasicMaterial({
    map: opts.texture,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  plane.position.z = 0.003;
  keepColours(plane, opts.texture);
  if (opts.frame) {
    const edge = Math.min(width, height) * 0.03;
    // Four bars around the picture, so a transparent area shows the wall, not a backing.
    const wood = matte("#23262b", 0.5, 0.2);
    const bars: Array<[number, number, number, number]> = [
      [width + 2 * edge, edge, 0, (height + edge) / 2],
      [width + 2 * edge, edge, 0, -(height + edge) / 2],
      [edge, height, (width + edge) / 2, 0],
      [edge, height, -(width + edge) / 2, 0],
    ];
    for (const [w, h, x, y] of bars) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.006), wood);
      bar.position.set(x, y, 0.003);
      bar.castShadow = true;
      bar.receiveShadow = true;
      group.add(bar);
    }
  }
  group.add(plane);
  group.userData["plane"] = plane;
  return place(group, opts.at, opts.turn);
}

/** A server rack of `units` (default 42) rack units, its front facing +z, with status lights. */
export function rack(opts: { units?: number; at?: Vec3 } = {}): THREE.Group {
  const units = Math.max(1, Math.round(opts.units ?? 42));
  const unit = 0.0445;
  const height = units * unit + 0.1;
  const group = new THREE.Group();
  const cabinet = new THREE.Mesh(new RoundedBoxGeometry(0.6, height, 1, 2, 0.01), matte("#22252a", 0.5, 0.4));
  cabinet.position.y = height / 2;
  group.add(cabinet);
  const panel = matte("#2e3238", 0.4, 0.5);
  const lights = new THREE.MeshStandardMaterial({ color: "#000000", emissive: "#5dffa0", emissiveIntensity: 2.5 });
  const random = mulberry32(units);
  for (let u = 0; u + 2 <= units; u += 2) {
    const y = 0.05 + (u + 1) * unit;
    const server = new THREE.Mesh(new THREE.BoxGeometry(0.52, unit * 2 - 0.006, 0.01), panel);
    server.position.set(0, y, 0.502);
    group.add(server);
    if (random() < 0.7) {
      const light = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.006, 0.004), lights);
      light.position.set(0.2 - random() * 0.06, y, 0.509);
      group.add(light);
    }
  }
  return solid(place(group, opts.at));
}

/**
 * Soft daylight: a sun with soft shadows from `sun` (a position; it shines
 * toward the origin), a hemisphere fill under a `sky` colour, and a room
 * environment for soft reflections. Call it in build().
 */
export function daylight(
  scene: THREE.Scene,
  opts: { sun?: Vec3; intensity?: number; sky?: string } = {},
): { sun: THREE.DirectionalLight } {
  const sun = new THREE.DirectionalLight("#fff3e0", opts.intensity ?? 2.4);
  sun.position.set(...(opts.sun ?? [6, 10, 5]));
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 4;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  const reach = 10;
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0.5, far: 60 });
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight(opts.sky ?? "#cfdcec", "#4a463e", 0.45));
  if (activeRenderer) {
    const pmrem = new THREE.PMREMGenerator(activeRenderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.3;
    pmrem.dispose();
  }
  return { sun };
}
