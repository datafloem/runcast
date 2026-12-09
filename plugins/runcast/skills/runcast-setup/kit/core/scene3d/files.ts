// A 3D scene's own files, in the browser. The build inlines every file under
// the scene's assets/, screens/ and fonts/ (and its world's assets/) into
// `__runcastFiles` as base64, so nothing is fetched at run time: pages run
// under file:// with the network blocked, and a file:// image would taint
// WebGL. Paths starting with "world/" read the world ("world/assets/set.glb"
// is worlds/<world>/assets/set.glb); every other path reads the scene's own
// folder ("screens/a.png" is scenes/<name>/screens/a.png).

declare global {
  // Set by the bundle's banner (core/scene3d-build.ts).
  var __runcastFiles: Record<string, string> | undefined;
  // The world the build found in scene.ts, or null (same banner).
  var __runcastWorld: string | null | undefined;
}

const BUNDLED = ["assets", "screens", "fonts"];
let worldName: string | null = null;

/** The world the scene names (defineScene3d sets it), for error messages. */
export function setWorldName(world: string | undefined): void {
  worldName = world ?? null;
}

/** The scene's folder name, from the page's address (scenes/<name>/index.html). */
export function sceneName(): string {
  const parts = decodeURIComponent(location.pathname).split("/").filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 2]! : "<name>";
}

function keyOf(path: string): string {
  const clean = path.replace(/\\/g, "/").replace(/^\.?\//, "");
  return clean.startsWith("world/") ? clean : `scene/${clean}`;
}

function missing(path: string): Error {
  const clean = path.replace(/\\/g, "/").replace(/^\.?\//, "");
  const world = worldName ?? "<world>";
  const where = clean.startsWith("world/")
    ? `worlds/${world}/${clean.slice("world/".length)}`
    : `scenes/${sceneName()}/${clean}, or put it in worlds/${world}/assets/ and read it as world/assets/…`;
  const folder = clean.startsWith("world/") ? clean.split("/")[1] : clean.split("/")[0];
  const bundled = clean.startsWith("world/") ? folder === "assets" : BUNDLED.includes(folder ?? "");
  const hint = bundled
    ? ""
    : clean.startsWith("world/")
      ? " Only a world's assets/ is bundled."
      : " Only files under assets/, screens/ and fonts/ are bundled.";
  return new Error(`Missing file: ${path}. Put it in ${where}.${hint}`);
}

/** Whether the scene (or its world) has this file. */
export function hasFile(path: string): boolean {
  return keyOf(path) in (globalThis.__runcastFiles ?? {});
}

/** The file's bytes; throws a message naming the folder it belongs in when it is missing. */
export function fileBytes(path: string): Uint8Array<ArrayBuffer> {
  const encoded = (globalThis.__runcastFiles ?? {})[keyOf(path)];
  if (encoded === undefined) throw missing(path);
  const text = atob(encoded);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes;
}

/**
 * The file decoded as an image, from its bytes (never from a URL, so WebGL
 * is never tainted). Decoded as stored, top row first, unless `options` say
 * otherwise. three.js ignores a texture's `flipY` for an ImageBitmap, so a
 * texture on three's usual UVs (v = 1 at the top) needs the bitmap decoded
 * with `{ imageOrientation: "flipY" }`, as screenTexture does.
 */
export function imageBitmap(path: string, options?: ImageBitmapOptions): Promise<ImageBitmap> {
  return createImageBitmap(new Blob([fileBytes(path)]), options);
}

const urls = new Map<string, string>();

/** A blob: URL of the file (for HTML: a video source, a font, an <img>); one per path and type. */
export function blobUrl(path: string, type: string): string {
  const key = `${keyOf(path)}\0${type}`;
  let url = urls.get(key);
  if (url === undefined) {
    url = URL.createObjectURL(new Blob([fileBytes(path)], { type }));
    urls.set(key, url);
  }
  return url;
}

/** Every bundled path under a folder ("fonts/"), as the scene names it. */
export function filesUnder(folder: string): Array<string> {
  const prefix = keyOf(folder.endsWith("/") ? folder : `${folder}/`);
  return Object.keys(globalThis.__runcastFiles ?? {})
    .filter((key) => key.startsWith(prefix))
    .sort()
    .map((key) => (key.startsWith("scene/") ? key.slice("scene/".length) : key));
}
