// The set loader's probe, as window.__set: a glb made here with three's
// GLTFExporter (only this test fixture imports three's examples; scenes use
// the runtime), a 4 x 4 lightmap, and a render of a set's floor seen square
// on, for the test to read which quadrant the lightmap lights.
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { THREE, loadSet, parseSet } from "../../.kit/core/scene3d/index.ts";

/**
 * A set as Blender exports it: `floor`, a 2 x 2 m plane facing +z with a
 * lightmap UV set (TEXCOORD_1, glTF orientation: v = 0 is the image's top
 * row) and a child plane `floor_edge` behind it; `box`, which shares floor's
 * material and has no lightmap; `anchor_counter`, an empty at (0, 0, -2)
 * under a group at (1, 0, 0).
 */
async function makeGlb(): Promise<ArrayBuffer> {
  const material = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.5, 0.5, 0.5), roughness: 1, metalness: 0 });
  const plane = new THREE.PlaneGeometry(2, 2); // corners: top left, top right, bottom left, bottom right
  plane.setAttribute("uv1", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
  const floor = new THREE.Mesh(plane, material);
  floor.name = "floor";
  const edge = new THREE.Mesh(plane.clone(), material);
  edge.name = "floor_edge";
  edge.position.z = -3;
  floor.add(edge);
  const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), material);
  box.name = "box";
  box.position.x = 10;
  const group = new THREE.Group();
  group.name = "counter_group";
  group.position.set(1, 0, 0);
  const anchor = new THREE.Object3D();
  anchor.name = "anchor_counter";
  anchor.position.set(0, 0, -2);
  group.add(anchor);
  const scene = new THREE.Scene();
  scene.add(floor, box, group);
  return (await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer;
}

/** A glb whose buffer is an outside file (a .gltf's set.bin), which the loader must refuse. */
function externalGlb(): ArrayBuffer {
  return glbOf({ asset: { version: "2.0" }, buffers: [{ uri: "set.bin", byteLength: 4 }] });
}

/** A glb that needs a mesh decoder (Draco), which the loader must refuse with what to do. */
function compressedGlb(): ArrayBuffer {
  return glbOf({
    asset: { version: "2.0" },
    extensionsUsed: ["KHR_draco_mesh_compression"],
    extensionsRequired: ["KHR_draco_mesh_compression"],
  });
}

/** A glb of only this glTF description. */
function glbOf(description: unknown): ArrayBuffer {
  const text = JSON.stringify(description);
  const json = new TextEncoder().encode(text.padEnd(Math.ceil(text.length / 4) * 4, " "));
  const out = new DataView(new ArrayBuffer(12 + 8 + json.length));
  out.setUint32(0, 0x46546c67, true);
  out.setUint32(4, 2, true);
  out.setUint32(8, out.byteLength, true);
  out.setUint32(12, json.length, true);
  out.setUint32(16, 0x4e4f534a, true);
  new Uint8Array(out.buffer).set(json, 20);
  return out.buffer;
}

/** A 4 x 4 lightmap: the top left 2 x 2 texels store irradiance 1 (sRGB 137 = linear 0.25 = 1 / 4), the rest none. */
function lightmap(): Promise<ImageBitmap> {
  const canvas = new OffscreenCanvas(4, 4);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, 4, 4);
  ctx.fillStyle = "rgb(137, 137, 137)";
  ctx.fillRect(0, 0, 2, 2);
  return createImageBitmap(canvas);
}

/** Bytes as base64, for the test to write a glb into the project. */
function base64(bytes: ArrayBuffer): string {
  const view = new Uint8Array(bytes);
  let text = "";
  for (let i = 0; i < view.length; i += 0x8000) text += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return btoa(text);
}

export function expose(renderer: THREE.WebGLRenderer): void {
  /**
   * The red channel (linear, 0..255) at the centre of each quadrant of the
   * set's floor, seen square on, and `lit`: the same material without its
   * lightmap under an ambient light of irradiance pi, the light the bright
   * texels store.
   */
  const quadrants = (root: THREE.Object3D) => {
    const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
    camera.position.z = 5;
    const target = new THREE.WebGLRenderTarget(8, 8, { type: THREE.UnsignedByteType });
    const pixels = new Uint8Array(8 * 8 * 4);
    const red = (scene: THREE.Scene, x: number, yFromTop: number) => {
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(target, 0, 0, 8, 8, pixels);
      renderer.setRenderTarget(null);
      return pixels[((7 - yFromTop) * 8 + x) * 4]!;
    };
    const set = new THREE.Scene();
    set.add(root);
    const result = { tl: red(set, 2, 2), tr: red(set, 5, 2), bl: red(set, 2, 5), br: red(set, 5, 5), lit: 0 };
    let floor: THREE.Mesh | undefined;
    root.traverse((o) => {
      if (!floor && o.name === "floor") floor = o as THREE.Mesh;
    });
    const material = (floor!.material as THREE.MeshStandardMaterial).clone();
    material.lightMap = null;
    const reference = new THREE.Scene();
    reference.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material), new THREE.AmbientLight("#ffffff", Math.PI));
    result.lit = red(reference, 2, 2);
    target.dispose();
    return result;
  };
  (window as unknown as { __set: unknown }).__set = { THREE, parseSet, loadSet, makeGlb, externalGlb, compressedGlb, lightmap, base64, quadrants };
}
