// A baked set: the set.glb and lightmaps that `scene assets` writes with
// Blender (kit/blender/), in a scene's assets/ or its world's. Parsed from the
// inlined bytes, so nothing is fetched. The lightmap convention is
// kit/blender/bake.py's (change both together): one lightmap per static
// group, on its second UV set (TEXCOORD_1), stored as irradiance / 4,
// sRGB-encoded, top row first like any glTF texture.
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { fileBytes, hasFile, imageBitmap, sceneName } from "./files.ts";

/** The bake divides irradiance by this before storing it (kit/blender/bake.py). */
const LIGHTMAP_SCALE = 4;
/** Lightmapped surfaces take only a trace of an environment map: their light is baked. */
const LIGHTMAPPED_ENV = 0.05;

export interface BakedSet {
  /** The set: add it to the scene. */
  root: THREE.Group;
  /** World positions of every `anchor_*` empty, keyed without the prefix ("anchor_counter" is "counter"). */
  anchors: Record<string, THREE.Vector3>;
  /** Every node by its name in Blender (the glTF node name); the first one wins. */
  nodes: Record<string, THREE.Object3D>;
}

/** glTF extensions that compress meshes or textures. */
const COMPRESSION = new Set(["KHR_draco_mesh_compression", "EXT_meshopt_compression", "KHR_texture_basisu"]);

const GLB_MAGIC = 0x46546c67; // "glTF"
const JSON_CHUNK = 0x4e4f534a; // "JSON"

/** Refuses what is not a .glb, and a glb whose buffers or images live in outside files (they would be fetched). */
function checkSelfContained(glb: ArrayBuffer): void {
  const view = new DataView(glb);
  if (glb.byteLength < 20 || view.getUint32(0, true) !== GLB_MAGIC || view.getUint32(16, true) !== JSON_CHUNK) {
    throw new Error("set.glb is not a glTF Binary file: export the set as .glb (glTF Binary).");
  }
  const length = view.getUint32(12, true);
  let json: { buffers?: Array<{ uri?: string }>; images?: Array<{ uri?: string }>; extensionsRequired?: Array<unknown> };
  try {
    json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, Math.min(length, glb.byteLength - 20))));
  } catch {
    throw new Error("set.glb is damaged: its glTF description does not read. Export the set again.");
  }
  // three.js reads these only with decoders the runtime does not load (and could not fetch).
  const compressed = (json.extensionsRequired ?? []).filter((name) => typeof name === "string" && COMPRESSION.has(name));
  if (compressed.length > 0) {
    throw new Error(
      `set.glb is compressed (${compressed.join(", ")}): export it without compression (in Blender's glTF export, leave Compression off and keep textures as PNG or JPEG).`,
    );
  }
  for (const item of [...(json.buffers ?? []), ...(json.images ?? [])]) {
    if (typeof item.uri === "string" && !item.uri.startsWith("data:")) {
      throw new Error(
        `set.glb needs an outside file, ${item.uri}: export the set as one glTF Binary (.glb) with its buffers and textures inside.`,
      );
    }
  }
}

function meshesUnder(node: THREE.Object3D): Array<THREE.Mesh> {
  const meshes: Array<THREE.Mesh> = [];
  node.traverse((object) => {
    if ((object as THREE.Mesh).isMesh) meshes.push(object as THREE.Mesh);
  });
  return meshes;
}

/** A lightmap as the bake stores it: on UV1, glTF orientation (top row first), sRGB. */
function lightmapTexture(bitmap: ImageBitmap): THREE.Texture {
  const texture = new THREE.Texture(bitmap);
  texture.channel = 1;
  texture.flipY = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * A baked set from its glb and its lightmaps, one per static group (the key
 * is the group's node name, as in lightmaps.json; the bitmap is decoded top
 * row first). Each lightmap lights every mesh under its node: their
 * materials are copied (the glb may share them with unbaked parts) and get
 * the lightmap on UV1 with `lightMapIntensity` 4 pi, which gives back the
 * light the bake stored. Nothing is fetched: a glb that needs an outside file
 * is refused.
 */
export async function parseSet(glb: ArrayBuffer, lightmaps: Record<string, ImageBitmap>): Promise<BakedSet> {
  checkSelfContained(glb);
  const gltf = await new GLTFLoader().parseAsync(glb, "");
  const root = gltf.scene;
  root.updateMatrixWorld(true);

  const nodes: Record<string, THREE.Object3D> = {};
  const anchors: Record<string, THREE.Vector3> = {};
  root.traverse((object) => {
    // three.js drops "." and a few other characters from object names ("wall.001" is "wall001");
    // GLTFLoader keeps the glTF node's own name, the one lightmaps.json uses, in userData.name.
    const name: unknown = object.userData["name"];
    if (typeof name !== "string" || !name || Object.hasOwn(nodes, name)) return;
    nodes[name] = object;
    if (name.startsWith("anchor_")) anchors[name.slice("anchor_".length)] = object.getWorldPosition(new THREE.Vector3());
  });

  for (const [name, bitmap] of Object.entries(lightmaps)) {
    const node = Object.hasOwn(nodes, name) ? nodes[name] : undefined;
    if (!node) throw new Error(`lightmaps.json names ${name}, which set.glb does not have.`);
    const texture = lightmapTexture(bitmap);
    const copies = new Map<THREE.Material, THREE.Material>();
    const lit = (material: THREE.Material): THREE.Material => {
      let copy = copies.get(material);
      if (!copy) {
        copy = material.clone();
        const baked = copy as THREE.Material & { lightMap?: THREE.Texture | null; lightMapIntensity?: number; envMapIntensity?: number };
        if ("lightMap" in baked) {
          baked.lightMap = texture;
          baked.lightMapIntensity = LIGHTMAP_SCALE * Math.PI;
        }
        if ("envMapIntensity" in baked) baked.envMapIntensity = LIGHTMAPPED_ENV;
        copies.set(material, copy);
      }
      return copy;
    };
    for (const mesh of meshesUnder(node)) {
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(lit) : lit(mesh.material);
    }
  }
  return { root, anchors, nodes };
}

/**
 * The baked set in `<from>/assets/`: set.glb, and lightmaps.json with
 * lightmaps/*.png when it was baked (`scene assets <name>` writes them with
 * Blender). `from` defaults to "world" when the scene names a world, else
 * "scene" (its own assets/).
 * Call it in build() and add `root` to the scene.
 */
export async function loadSet(from?: "world" | "scene"): Promise<BakedSet> {
  const world = globalThis.__runcastWorld ?? null;
  const source = from ?? (world !== null ? "world" : "scene");
  if (source === "world" && world === null) {
    throw new Error('loadSet("world"): this scene names no world. Add world: "<world>" to scene.ts, or call loadSet() for its own set.');
  }
  const prefix = source === "world" ? "world/assets/" : "assets/";
  const folder = source === "world" ? `worlds/${world}/assets/` : `scenes/${sceneName()}/assets/`;
  const target = source === "world" ? world! : sceneName();
  const run = `Run scene assets ${target} (needs Blender)`;
  if (!hasFile(`${prefix}set.glb`)) {
    throw new Error(`Missing file: ${folder}set.glb. ${run}, or build the set in code.`);
  }

  const lightmaps: Record<string, ImageBitmap> = {};
  if (hasFile(`${prefix}lightmaps.json`)) {
    let files: unknown;
    try {
      files = JSON.parse(new TextDecoder().decode(fileBytes(`${prefix}lightmaps.json`)));
    } catch {
      throw new Error(`${folder}lightmaps.json does not read as JSON. ${run} to write it again.`);
    }
    if (typeof files !== "object" || files === null || Array.isArray(files)) {
      throw new Error(`${folder}lightmaps.json must map each node to its file, like { "floor": "floor.png" }.`);
    }
    for (const [name, file] of Object.entries(files)) {
      const png = `${prefix}lightmaps/${String(file)}`;
      if (typeof file !== "string" || !hasFile(png)) {
        throw new Error(`Missing file: ${folder}lightmaps/${String(file)} (lightmaps.json names it for ${name}). ${run} to bake the set again.`);
      }
      // Decoded as stored: top row first (glTF orientation), the numbers as they are.
      lightmaps[name] = await imageBitmap(png, { premultiplyAlpha: "none", colorSpaceConversion: "none" });
    }
  }
  return parseSet(fileBytes(`${prefix}set.glb`).buffer, lightmaps);
}
