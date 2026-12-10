// How two draws of the same frame differ: what `scene check` reports when
// they are not identical, so a state leak (large, in one part of the frame)
// can be told from a renderer's rounding (tiny, spread out).
import { createCanvas, loadImage } from "@napi-rs/canvas";

export interface FrameDiff {
  /** Pixels whose colour differs in any channel. */
  pixels: number;
  total: number;
  /** The largest difference in one channel (0–255). */
  max: number;
  /** The smallest rectangle holding every differing pixel. */
  box: { x: number; y: number; width: number; height: number } | null;
}

async function rgba(png: Buffer): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  const image = await loadImage(png);
  const canvas = createCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(image, 0, 0);
  return { width: image.width, height: image.height, data: ctx.getImageData(0, 0, image.width, image.height).data };
}

/** Compares two PNG screenshots of the same size, pixel by pixel. */
export async function frameDiff(a: Buffer, b: Buffer): Promise<FrameDiff> {
  const [one, two] = await Promise.all([rgba(a), rgba(b)]);
  if (one.width !== two.width || one.height !== two.height) {
    throw new Error(`The frames have different sizes: ${one.width}x${one.height} and ${two.width}x${two.height}.`);
  }
  let pixels = 0;
  let max = 0;
  let left = Infinity;
  let top = Infinity;
  let right = -1;
  let bottom = -1;
  for (let i = 0; i < one.data.length; i += 4) {
    let pixelMax = 0;
    for (let c = 0; c < 4; c++) pixelMax = Math.max(pixelMax, Math.abs(one.data[i + c]! - two.data[i + c]!));
    if (pixelMax === 0) continue;
    pixels++;
    max = Math.max(max, pixelMax);
    const x = (i / 4) % one.width;
    const y = Math.floor(i / 4 / one.width);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  const box = pixels ? { x: left, y: top, width: right - left + 1, height: bottom - top + 1 } : null;
  return { pixels, total: one.width * one.height, max, box };
}

/** One line on how two draws differ, e.g. "the 1st and 3rd draws differ in 12 of 800 pixels (1.5 %), …". */
export function describeDiff(a: string, b: string, diff: FrameDiff): string {
  if (!diff.pixels || !diff.box) return `the ${a} and ${b} draws are identical`;
  const share = Math.round((diff.pixels / diff.total) * 1000) / 10;
  const { x, y, width, height } = diff.box;
  return (
    `the ${a} and ${b} draws differ in ${diff.pixels} of ${diff.total} pixels (${share} %), ` +
    `by at most ${diff.max}/255, within x ${x}–${x + width - 1}, y ${y}–${y + height - 1}`
  );
}
