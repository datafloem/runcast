// Effects for a scene's beats: glowing points, light lines that draw
// themselves, braided cables and arcs. Each lives on LAYER_FX (drawn over the
// solids, blooms) and has update(t): its state is a function of the time in
// ms alone. The runtime calls every effect's update(t) before the scene's own
// update, so a scene only calls it itself to use another time.
import * as THREE from "three";
import { LAYER_FX } from "./post.ts";
import { span, type Vec3 } from "./timeline.ts";

export interface Effect {
  object: THREE.Object3D;
  update(t: number): void;
}

/** A time window in ms: the effect appears (or draws) from the first to the second. */
export type TimeWindow = [number, number];

const effects = new Set<Effect>();

/** Every effect made so far, at time `t` (the runtime calls it on each seek). */
export function updateEffects(t: number): void {
  for (const effect of effects) effect.update(t);
}

function effect(object: THREE.Object3D, update: (t: number) => void): Effect {
  object.traverse((o) => {
    o.layers.set(LAYER_FX);
    o.frustumCulled = false;
  });
  const made = { object, update };
  effects.add(made);
  return made;
}

/** 0 to 1 over a window; always 1 without one. */
const progress = (t: number, window?: TimeWindow) => (window ? span(t, window[0], window[1]) : 1);

let soft: THREE.Texture | null = null;

/** A soft round dot, white, for glows. */
function softTexture(): THREE.Texture {
  if (soft) return soft;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.25, "rgba(255,255,255,0.8)");
  g.addColorStop(0.6, "rgba(255,255,255,0.18)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  soft = new THREE.CanvasTexture(canvas);
  return soft;
}

/**
 * Glowing points, `size` metres across (default 0.08), in perspective.
 * With `show`, they fade in over that window.
 */
export function glowPoints(opts: { points: Array<Vec3>; color: THREE.ColorRepresentation; size?: number; show?: TimeWindow }): Effect {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(opts.points.flat(), 3));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uMap: { value: softTexture() },
      uColor: { value: new THREE.Color(opts.color).multiplyScalar(2) },
      uSize: { value: opts.size ?? 0.08 },
      uScale: { value: 1000 },
      uAlpha: { value: 1 },
    },
    vertexShader: `
      uniform float uSize; uniform float uScale;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = uSize * uScale / -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform sampler2D uMap; uniform vec3 uColor; uniform float uAlpha;
      void main() {
        float a = texture2D(uMap, gl_PointCoord).a * uAlpha;
        if (a < 0.003) discard;
        gl_FragColor = vec4(uColor * a, a);
      }`,
  });
  const points = new THREE.Points(geometry, material);
  // Sized for the camera and drawing buffer it is drawn with (both set before the frame).
  const buffer = new THREE.Vector2();
  points.onBeforeRender = (renderer, _scene, camera) => {
    const fov = (camera as THREE.PerspectiveCamera).fov ?? 40;
    renderer.getDrawingBufferSize(buffer);
    material.uniforms["uScale"]!.value = buffer.y / (2 * Math.tan(THREE.MathUtils.degToRad(fov) / 2));
  };
  return effect(points, (t) => {
    const a = progress(t, opts.show);
    material.uniforms["uAlpha"]!.value = a;
    points.visible = a > 0.001;
  });
}

/** A tube of light along a curve that draws itself from its start (`show`). */
function tube(curve: THREE.Curve<THREE.Vector3>, color: THREE.ColorRepresentation, width: number, show?: TimeWindow) {
  const geometry = new THREE.TubeGeometry(curve, 128, width / 2, 8, false);
  const total = geometry.index!.count;
  const material = new THREE.MeshBasicMaterial({
    color: new THREE.Color(color).multiplyScalar(2.2),
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  const update = (t: number) => {
    const count = Math.floor((total / 6) * progress(t, show)) * 6;
    geometry.setDrawRange(0, count);
    mesh.visible = count > 0;
  };
  return { mesh, update };
}

/** A line of light along `path` (a smooth curve through its points) that draws itself from `from` to `to` ms. */
export function lightLine(opts: {
  path: Array<Vec3>;
  color: THREE.ColorRepresentation;
  from: number;
  to: number;
  width?: number;
}): Effect {
  if (opts.path.length < 2) throw new Error("lightLine needs a path of at least two points.");
  const curve = new THREE.CatmullRomCurve3(opts.path.map((p) => new THREE.Vector3(...p)), false, "centripetal");
  const line = tube(curve, opts.color, opts.width ?? 0.03, [opts.from, opts.to]);
  return effect(line.mesh, line.update);
}

/**
 * One strand of a braid around `base`: it winds `turns` times at `radius`,
 * starting at `phase` radians, and closes onto the base at both ends.
 */
class BraidStrand extends THREE.Curve<THREE.Vector3> {
  private static readonly STEPS = 800;
  private readonly frames: { normals: Array<THREE.Vector3>; binormals: Array<THREE.Vector3> };

  public constructor(
    private readonly base: THREE.Curve<THREE.Vector3>,
    private readonly phase: number,
    private readonly radius: number,
    private readonly turns: number,
  ) {
    super();
    this.frames = base.computeFrenetFrames(BraidStrand.STEPS, false);
  }

  public override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    const i = Math.round(Math.min(1, Math.max(0, t)) * BraidStrand.STEPS);
    const close = THREE.MathUtils.smoothstep(t, 0, 0.03) * (1 - THREE.MathUtils.smoothstep(t, 0.97, 1));
    const a = this.phase + t * this.turns * Math.PI * 2;
    const r = this.radius * close;
    return this.base
      .getPointAt(t, target)
      .addScaledVector(this.frames.normals[i]!, Math.cos(a) * r)
      .addScaledVector(this.frames.binormals[i]!, Math.sin(a) * r);
  }
}

/**
 * A braided cable of light from `from` to `to`, sagging a little between
 * them: `strands` (default 3) strands wound around each other. With `show`,
 * it draws itself over that window.
 */
export function braid(opts: { from: Vec3; to: Vec3; strands?: number; color: THREE.ColorRepresentation; show?: TimeWindow }): Effect {
  const a = new THREE.Vector3(...opts.from);
  const b = new THREE.Vector3(...opts.to);
  const length = a.distanceTo(b);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  mid.y -= length * 0.08;
  const base = new THREE.QuadraticBezierCurve3(a, mid, b);
  const strands = Math.max(1, Math.round(opts.strands ?? 3));
  const group = new THREE.Group();
  const lines = Array.from({ length: strands }, (_, i) => {
    const strand = new BraidStrand(base, (i / strands) * Math.PI * 2, 0.025, Math.max(2, length * 3));
    const line = tube(strand, opts.color, 0.012, opts.show);
    group.add(line.mesh);
    return line;
  });
  return effect(group, (t) => lines.forEach((line) => line.update(t)));
}

/** An arc of light from `from` to `to`, lifted `height` metres at its middle. With `show`, it draws itself. */
export function arc(opts: { from: Vec3; to: Vec3; height: number; color: THREE.ColorRepresentation; show?: TimeWindow }): Effect {
  const a = new THREE.Vector3(...opts.from);
  const b = new THREE.Vector3(...opts.to);
  const mid = a.clone().add(b).multiplyScalar(0.5);
  // A quadratic Bézier reaches half its control point's lift: double it.
  mid.y += opts.height * 2;
  const line = tube(new THREE.QuadraticBezierCurve3(a, mid, b), opts.color, 0.025, opts.show);
  return effect(line.mesh, line.update);
}
