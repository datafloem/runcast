// Tags: labels that live in the scene, text on a rounded dark panel drawn to
// a canvas texture, turned to the camera. Drawn over everything (they are
// read, not hidden), on LAYER_LABEL: after the bloom, so the text never
// glows. The runtime turns every tag to the camera on each seek;
// update(camera) does it for another camera.
import * as THREE from "three";
import { LAYER_LABEL } from "./post.ts";
import type { Vec3 } from "./timeline.ts";

export interface Tag {
  object: THREE.Object3D;
  update(camera: THREE.Camera): void;
}

const tags = new Set<Tag>();

/** Turns every tag made so far to `camera` (the runtime calls it on each seek). */
export function faceTags(camera: THREE.Camera): void {
  for (const tag of tags) tag.update(camera);
}

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

/**
 * A tag at `at` (its centre), `height` metres tall (default 0.24; a sub-line
 * makes it taller), in the system's sans-serif font.
 */
export function tag(opts: { text: string; sub?: string; at: Vec3; height?: number }): Tag {
  const scale = 2;
  const title = `600 ${30 * scale}px ${FONT}`;
  const small = `400 ${22 * scale}px ${FONT}`;
  const measure = document.createElement("canvas").getContext("2d")!;
  measure.font = title;
  let textWidth = measure.measureText(opts.text).width;
  if (opts.sub) {
    measure.font = small;
    textWidth = Math.max(textWidth, measure.measureText(opts.sub).width);
  }
  const pad = 22 * scale;
  const line = 64 * scale;
  const w = Math.ceil(textWidth + pad * 2);
  const h = opts.sub ? Math.round(line * 1.55) : line;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "rgba(12, 16, 21, 0.86)";
  ctx.strokeStyle = "rgba(200, 220, 235, 0.22)";
  ctx.lineWidth = 2 * scale;
  ctx.beginPath();
  ctx.roundRect(scale, scale, w - 2 * scale, h - 2 * scale, 14 * scale);
  ctx.fill();
  ctx.stroke();
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#f2f5f7";
  ctx.font = title;
  ctx.fillText(opts.text, pad, opts.sub ? line * 0.52 : h / 2 + 2 * scale);
  if (opts.sub) {
    ctx.fillStyle = "rgba(242, 245, 247, 0.68)";
    ctx.font = small;
    ctx.fillText(opts.sub, pad, line * 1.08);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  const height = (opts.height ?? 0.24) * (h / line);
  const material = new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, depthTest: false });
  // Tags are tone-mapped like the rest of the frame, also over a screen or a
  // picture (the colour mask leaves them out): lift the panel so its white text stays white.
  material.color.setScalar(1.3);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry((height * w) / h, height), material);
  mesh.position.set(...opts.at);
  mesh.layers.set(LAYER_LABEL);
  mesh.renderOrder = 20;
  mesh.frustumCulled = false;
  const made: Tag = { object: mesh, update: (camera) => void mesh.quaternion.copy(camera.quaternion) };
  tags.add(made);
  return made;
}
