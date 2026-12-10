// The camera of a 3D scene: keyed poses with holds, a pure function of time.
// Nothing here keeps state, so any frame can be computed on its own. No
// imports (no three.js): Node tests load this file. Times are milliseconds.

export type Vec3 = [number, number, number];

export interface CameraKey {
  /** Time in ms. */
  t: number;
  pos: Vec3;
  look: Vec3;
  fov: number;
  /** Focus distance in metres; defaults to the distance from pos to look. */
  focus?: number;
  /** Depth-of-field strength; defaults to 0 (everything sharp). */
  aperture?: number;
  /** The camera stands still here (it eases in and out of the key). */
  hold?: boolean;
}

export interface CameraPose {
  pos: Vec3;
  look: Vec3;
  fov: number;
  focus: number;
  aperture: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 0 before `a`, 1 after `b`, smoothstep in between. */
export function span(t: number, a: number, b: number): number {
  if (b <= a) return t >= a ? 1 : 0;
  const s = clamp((t - a) / (b - a), 0, 1);
  return s * s * (3 - 2 * s);
}

/** Cubic Hermite in time: slope 0 at a hold, 1 elsewhere. */
function ease(s: number, holdIn: boolean, holdOut: boolean): number {
  const m0 = holdIn ? 0 : 1;
  const m1 = holdOut ? 0 : 1;
  const s2 = s * s;
  const s3 = s2 * s;
  return (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) + (s3 - s2) * m1;
}

/** Centripetal Catmull-Rom between p1 and p2 (Barry-Goldman form, alpha 0.5). */
function catmull(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, s: number): Vec3 {
  const knot = (a: Vec3, b: Vec3) => Math.max(1e-4, Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2])));
  const t0 = 0;
  const t1 = t0 + knot(p0, p1);
  const t2 = t1 + knot(p1, p2);
  const t3 = t2 + knot(p2, p3);
  const t = t1 + (t2 - t1) * s;
  const lerp = (a: Vec3, b: Vec3, ta: number, tb: number): Vec3 => {
    const w = (t - ta) / (tb - ta);
    return [a[0] + (b[0] - a[0]) * w, a[1] + (b[1] - a[1]) * w, a[2] + (b[2] - a[2]) * w];
  };
  const a1 = lerp(p0, p1, t0, t1);
  const a2 = lerp(p1, p2, t1, t2);
  const a3 = lerp(p2, p3, t2, t3);
  const b1 = lerp(a1, a2, t0, t2);
  const b2 = lerp(a2, a3, t1, t3);
  return lerp(b1, b2, t1, t2);
}

const distance = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const focusOf = (k: CameraKey) => k.focus ?? distance(k.pos, k.look);
const apertureOf = (k: CameraKey) => k.aperture ?? 0;

/**
 * The camera at time `t` ms: a centripetal Catmull-Rom path through the keys'
 * `pos` and `look`, eased in time (slope 0 at a hold key); fov, focus and
 * aperture are linear on the eased parameter. At a hold the path's outer
 * neighbour is the hold itself, so the curve arrives along a straight tangent.
 * Times before the first key or after the last stay on that key.
 */
export function cameraAt(keys: ReadonlyArray<CameraKey>, t: number): CameraPose {
  if (keys.length === 0) throw new Error("cameraAt needs at least one camera key");
  if (keys.length === 1) {
    const only = keys[0]!;
    return { pos: [...only.pos], look: [...only.look], fov: only.fov, focus: focusOf(only), aperture: apertureOf(only) };
  }
  const time = clamp(t, keys[0]!.t, keys[keys.length - 1]!.t);
  let i = keys.findIndex((_, n) => n < keys.length - 1 && time < keys[n + 1]!.t);
  if (i < 0) i = keys.length - 2;
  const k1 = keys[i]!;
  const k2 = keys[i + 1]!;
  const k0 = keys[i - 1] ?? k1;
  const k3 = keys[i + 2] ?? k2;
  const raw = k2.t > k1.t ? clamp((time - k1.t) / (k2.t - k1.t), 0, 1) : 1;
  const s = ease(raw, !!k1.hold, !!k2.hold);
  const p0 = k1.hold ? k1 : k0;
  const p3 = k2.hold ? k2 : k3;
  const mix = (a: number, b: number) => a + (b - a) * s;
  return {
    pos: catmull(p0.pos, k1.pos, k2.pos, p3.pos, s),
    look: catmull(p0.look, k1.look, k2.look, p3.look, s),
    fov: mix(k1.fov, k2.fov),
    focus: mix(focusOf(k1), focusOf(k2)),
    aperture: mix(apertureOf(k1), apertureOf(k2)),
  };
}

/**
 * What is wrong with the camera against the beats, one sentence each: keys in
 * time order, starting at 0 and reaching `duration`, and a hold key at the end
 * of every beat (within half a frame) so each beat ends on a settled frame.
 */
export function beatProblems(
  beats: ReadonlyArray<{ id: string; at: number }>,
  keys: ReadonlyArray<CameraKey>,
  duration: number,
  fps = 30,
): Array<string> {
  const problems: Array<string> = [];
  const tolerance = 500 / fps;
  if (keys.length === 0) return ["the scene has no camera keys: add at least { t: 0, …, hold: true } and one at its end."];
  for (let i = 1; i < keys.length; i++) {
    if (keys[i]!.t < keys[i - 1]!.t) {
      problems.push(`camera keys must be in time order: the key at ${keys[i]!.t} ms follows one at ${keys[i - 1]!.t} ms.`);
      break;
    }
  }
  if (keys[0]!.t !== 0) problems.push(`the camera keys must start at 0 ms (the first is at ${keys[0]!.t} ms).`);
  const last = keys[keys.length - 1]!.t;
  if (last < duration - tolerance) {
    problems.push(`the camera keys must reach the scene's end (the last is at ${last} ms, the scene lasts ${duration} ms).`);
  }
  beats.forEach((beat, i) => {
    const end = beats[i + 1]?.at ?? duration;
    if (!keys.some((k) => k.hold && Math.abs(k.t - end) <= tolerance)) {
      problems.push(`beat "${beat.id}" does not end on a camera hold (at ${end} ms): add { t: ${end}, …, hold: true }.`);
    }
  });
  return problems;
}

/** A contract problem when the scene's `world` is not the literal the build read from scene.ts. */
export function worldProblem(declared: string | undefined, built: string | null | undefined): string | null {
  if (declared === undefined || declared === null || declared === (built ?? null)) return null;
  return `world must be a string literal like world: "office" (scene.ts names "${declared}", the build found "${built ?? "none"}").`;
}
