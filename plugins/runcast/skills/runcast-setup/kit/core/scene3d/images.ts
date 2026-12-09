// Supplied images as textures: a logo, a product photo, an illustration or a
// surface texture the user puts in the scene's assets/images/ (or a world's).
// Decoded from the inlined bytes, so WebGL is never tainted.
import * as THREE from "three";
import { hasFile, imageBitmap, sceneName } from "./files.ts";

/**
 * A texture from an image file: decoded bottom row first (three ignores
 * `flipY` for an ImageBitmap, so the usual UVs need it done at decoding),
 * sRGB unless `color` is false, mipmapped, anisotropy 8 (three clamps it to
 * what the GPU offers).
 */
export async function bitmapTexture(path: string, color = true): Promise<THREE.Texture> {
  const texture = new THREE.Texture(await imageBitmap(path, { imageOrientation: "flipY", premultiplyAlpha: "none" }));
  texture.flipY = false;
  texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}

/**
 * A supplied image (PNG, JPEG or WebP) from the scene's files, or from the
 * world's as `world/assets/images/…`. Colour (sRGB) unless `color: false`,
 * for data such as a roughness map. `repeat` tiles it across a surface.
 * Call it in build() and use the texture as a material's `map`, or in
 * picture().
 */
export async function imageTexture(
  path: string,
  opts: { repeat?: [number, number]; color?: boolean } = {},
): Promise<THREE.Texture> {
  const clean = path.replace(/\\/g, "/").replace(/^\.?\//, "");
  if (/\.svg$/i.test(clean)) {
    throw new Error("SVG cannot be a texture: export it as a PNG (2048 px wide is plenty).");
  }
  if (!hasFile(clean)) {
    const where = clean.startsWith("world/") ? `worlds/<world>/${clean.slice("world/".length)}` : `scenes/${sceneName()}/${clean}`;
    throw new Error(`Missing image: ${path}. Put it in ${where} (images go in assets/images/).`);
  }
  const texture = await bitmapTexture(clean, opts.color !== false);
  if (opts.repeat) {
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(...opts.repeat);
  }
  return texture;
}
