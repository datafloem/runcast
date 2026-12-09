// The look of a 3D scene: solid pass with depth, ambient occlusion, depth of
// field from the camera pose, an overlay of glass and effects over the
// solids, restrained bloom, a grade, vignette, grain seeded by the frame and
// ACES output. Everything is set from its arguments on every render: nothing
// carries over from the previous frame.
import * as THREE from "three";
import { BokehPass } from "three/examples/jsm/postprocessing/BokehPass.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { FullScreenQuad, Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { SimplexNoise } from "three/examples/jsm/math/SimplexNoise.js";
import { mulberry32 } from "./rng.ts";
import type { CameraPose } from "./timeline.ts";

/** Opaque surfaces: they write depth, get ambient occlusion and depth of field. */
export const LAYER_SOLID = 0;
/** Glass: drawn over the solids, depth-tested against them, no AO or blur. */
export const LAYER_GLASS = 1;
/** Effects (glows, light lines, tags): drawn like glass, and they bloom. */
export const LAYER_FX = 2;
/** Tags (labels.ts): drawn after the bloom, so their text stays crisp. */
export const LAYER_LABEL = 3;

/** How the picture is finished. Every field has a default (DEFAULT_LOOK). */
export interface Look {
  /** Tone-mapping exposure. */
  exposure: number;
  /** Ambient occlusion strength, 0 (off) to 1. */
  ao: number;
  /** Depth of field from the camera keys' focus and aperture. */
  dof: boolean;
  /** Bloom strength; only true emitters bloom. 0 turns it off. */
  bloom: number;
  /** Film grain amount, 0 (off) to about 0.1. */
  grain: number;
  /** Vignette darkening at the corners, 0 (off) to 1. */
  vignette: number;
}

export const DEFAULT_LOOK: Look = { exposure: 1, ao: 0.8, dof: true, bloom: 0.22, grain: 0.035, vignette: 0.55 };

/** A camera key's aperture (0 sharp, about 0.4 to 1.2 for a soft background) to the bokeh shader's scale. */
const APERTURE_SCALE = 0.00011;

const quadVertex = "varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }";

/** Renders the solid layer into its own target (colour and depth texture) and hands the colour on. */
class SolidPass extends Pass {
  public readonly target: THREE.WebGLRenderTarget;
  private readonly copy = new THREE.ShaderMaterial({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: quadVertex,
    fragmentShader: "uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tDiffuse, vUv); }",
    depthTest: false,
    depthWrite: false,
  });
  private readonly quad = new FullScreenQuad(this.copy);

  public constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    private readonly background: THREE.Color,
    w: number,
    h: number,
  ) {
    super();
    this.target = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      depthTexture: new THREE.DepthTexture(w, h, THREE.FloatType),
    });
  }

  public override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget): void {
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(this.background, 1);
    renderer.clear();
    // The shadow map is drawn once a frame, here, with the solids as casters;
    // the later passes (AO, focus, glass and effects) reuse it.
    renderer.shadowMap.needsUpdate = true;
    renderer.render(this.scene, this.camera);
    this.copy.uniforms["tDiffuse"]!.value = this.target.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }
}

/** Draws `layers` (glass and effects; tags) over the finished solids, depth-tested against the solid depth. */
class OverlayPass extends Pass {
  private readonly depthQuad: FullScreenQuad;

  public constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    depth: THREE.DepthTexture,
    private readonly layers: ReadonlyArray<number>,
  ) {
    super();
    this.needsSwap = false;
    this.depthQuad = new FullScreenQuad(
      new THREE.ShaderMaterial({
        uniforms: { tDepth: { value: depth } },
        vertexShader: quadVertex,
        fragmentShader:
          "uniform sampler2D tDepth; varying vec2 vUv; void main(){ gl_FragDepth = texture2D(tDepth, vUv).x; gl_FragColor = vec4(0.0); }",
        colorWrite: false,
        depthTest: true,
        depthFunc: THREE.AlwaysDepth,
        depthWrite: true,
      }),
    );
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    _writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    const mask = this.camera.layers.mask;
    const autoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(readBuffer);
    renderer.clearDepth();
    this.depthQuad.render(renderer);
    this.camera.layers.disableAll();
    for (const layer of this.layers) this.camera.layers.enable(layer);
    renderer.render(this.scene, this.camera);
    this.camera.layers.mask = mask;
    renderer.autoClear = autoClear;
  }
}

/**
 * The denoise noise GTAOPass makes with Math.random (SimplexNoise), made
 * again from a seed: the same frame must come out the same on every page load.
 */
function seededDenoiseNoise(size = 64): THREE.DataTexture {
  const simplex = new SimplexNoise({ random: mulberry32(1) });
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < size; j++) {
      const k = (i * size + j) * 4;
      data[k] = (simplex.noise(i, j) * 0.5 + 0.5) * 255;
      data[k + 1] = (simplex.noise(i + size, j) * 0.5 + 0.5) * 255;
      data[k + 2] = (simplex.noise(i, j + size) * 0.5 + 0.5) * 255;
      data[k + 3] = (simplex.noise(i + size, j + size) * 0.5 + 0.5) * 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** Grade, vignette, grain seeded by the frame, and an optional blur-and-darken (`uFade`). */
const finishShader = {
  uniforms: {
    tDiffuse: { value: null },
    uFrame: { value: 0 },
    uFade: { value: 0 },
    uGrain: { value: 0 },
    uVignette: { value: 0 },
    uTexel: { value: new THREE.Vector2() },
  },
  vertexShader: quadVertex,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uFrame; uniform float uFade; uniform float uGrain;
    uniform float uVignette; uniform vec2 uTexel; varying vec2 vUv;
    float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      if (uFade > 0.0) {
        vec3 acc = vec3(0.0); float wsum = 0.0;
        float r = uFade * 14.0;
        for (int i = -3; i <= 3; i++) for (int j = -3; j <= 3; j++) {
          vec2 o = vec2(float(i), float(j));
          float w = exp(-dot(o, o) / 6.0);
          acc += texture2D(tDiffuse, vUv + o * uTexel * r).rgb * w; wsum += w;
        }
        c.rgb = mix(c.rgb, acc / wsum, clamp(uFade * 1.5, 0.0, 1.0)) * mix(1.0, 0.38, uFade);
      }
      // A gentle contrast curve around mid grey: deeper shadows, no milky mid-tones.
      c.rgb = 0.18 * pow(max(c.rgb, 0.0) / 0.18, vec3(1.12));
      vec2 q = vUv - 0.5;
      c.rgb *= 1.0 - smoothstep(0.38, 0.95, length(q * vec2(0.85, 1.0))) * uVignette;
      float g = hash(vUv / uTexel + uFrame * 17.0) - 0.5;
      c.rgb += g * uGrain * (0.35 + c.rgb);
      gl_FragColor = c;
    }`,
};

export interface Post {
  /**
   * Draws the frame: `pose` sets the depth of field, `frame` seeds the grain,
   * `fade` (0 to 1) blurs and darkens the picture, for text over it.
   */
  render(pose: CameraPose, frame: number, fade?: number): void;
}

/**
 * The post chain for a drawing buffer of `width × ss` by `height × ss`
 * pixels (`width`, `height`: the canvas in device pixels). Sets the
 * renderer's size and tone mapping to match. The clear colour is the
 * renderer's at creation: the scene's background.
 */
export function createPost(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  opts: { width: number; height: number; ss: number; look: Look },
): Post {
  const w = Math.max(1, Math.round(opts.width * opts.ss));
  const h = Math.max(1, Math.round(opts.height * opts.ss));
  const { look } = opts;
  renderer.setPixelRatio(1);
  renderer.setSize(w, h, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = look.exposure;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // Redrawn once a frame by the solid pass, not by every pass that renders the scene.
  renderer.shadowMap.autoUpdate = false;
  const background = renderer.getClearColor(new THREE.Color());

  const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType }));
  composer.setPixelRatio(1);
  composer.setSize(w, h);

  const solid = new SolidPass(scene, camera, background, w, h);
  const ao = new GTAOPass(scene, camera, w, h);
  ao.blendIntensity = look.ao;
  ao.enabled = look.ao > 0;
  ao.updateGtaoMaterial({ radius: 0.6, distanceExponent: 1.5, thickness: 1.2, scale: 1, samples: 16 });
  ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
  ao.pdNoiseTexture.dispose();
  ao.pdNoiseTexture = seededDenoiseNoise();
  ao.pdMaterial.uniforms["tNoise"]!.value = ao.pdNoiseTexture;
  const bokeh = new BokehPass(scene, camera, { focus: 10, aperture: 0, maxblur: 0.006 });
  const overlay = new OverlayPass(scene, camera, solid.target.depthTexture!, [LAYER_GLASS, LAYER_FX]);
  // Tags after the bloom: a white title must not glow.
  const labels = new OverlayPass(scene, camera, solid.target.depthTexture!, [LAYER_LABEL]);
  // Tight and gentle: only true emitters bloom, and not into a haze.
  const bloom = new UnrealBloomPass(new THREE.Vector2(w, h), look.bloom, 0.3, 1.1);
  bloom.enabled = look.bloom > 0;
  const finish = new ShaderPass(finishShader);
  finish.uniforms["uTexel"]!.value.set(1 / w, 1 / h);
  finish.uniforms["uGrain"]!.value = look.grain;
  finish.uniforms["uVignette"]!.value = look.vignette;

  for (const pass of [solid, ao, bokeh, overlay, bloom, labels, finish, new OutputPass()]) composer.addPass(pass);

  return {
    render(pose, frame, fade = 0) {
      // The depth passes (AO, focus) see only the solids.
      const mask = camera.layers.mask;
      camera.layers.set(LAYER_SOLID);
      bokeh.enabled = look.dof && pose.aperture > 0;
      const u = bokeh.uniforms as Record<string, THREE.IUniform>;
      u["focus"]!.value = pose.focus;
      u["aperture"]!.value = pose.aperture * APERTURE_SCALE;
      // Kept small: the grain hash loses precision with large offsets.
      finish.uniforms["uFrame"]!.value = ((Math.round(frame) % 61) + 61) % 61;
      finish.uniforms["uFade"]!.value = Math.min(1, Math.max(0, fade));
      composer.render(0);
      camera.layers.mask = mask;
    },
  };
}
