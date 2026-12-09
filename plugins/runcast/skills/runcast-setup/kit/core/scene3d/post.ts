// The look of a 3D scene: solid pass with depth, ambient occlusion, depth of
// field from the camera pose, an overlay of glass and effects over the
// solids, restrained bloom, a grade, vignette, grain seeded by the frame and
// ACES output. Screen faces and pictures (LAYER_TRUE_COLOR) skip the grade,
// the grain and the ACES curve, so they keep their own colours. Everything
// is set from its arguments on every render: nothing carries over from the
// previous frame.
import * as THREE from "three";
import { BokehPass } from "three/examples/jsm/postprocessing/BokehPass.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { FullScreenQuad, Pass } from "three/examples/jsm/postprocessing/Pass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { BokehShader } from "three/examples/jsm/shaders/BokehShader.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { SimplexNoise } from "three/examples/jsm/math/SimplexNoise.js";
import { mulberry32 } from "./rng.ts";
import type { CameraPose } from "./timeline.ts";

/** Opaque surfaces: they write depth, get ambient occlusion and depth of field. */
export const LAYER_SOLID = 0;
/** Glass: drawn over the solids, depth-tested against them, no AO or blur. */
export const LAYER_GLASS = 1;
/** Effects (glows, light lines): drawn like glass, and they bloom. */
export const LAYER_FX = 2;
/** Tags (labels.ts): drawn after the bloom, so their text stays crisp. */
export const LAYER_LABEL = 3;
/**
 * Surfaces that keep their own colours (screen faces, pictures): drawn with
 * the solids, then left out of the grade, the grain and tone mapping, so an
 * app screen or a logo shows the colours of its file. Set by keepColours().
 */
export const LAYER_TRUE_COLOR = 4;

/**
 * Marks `mesh` (on LAYER_SOLID too) to keep its own colours. With `alpha`,
 * only the opaque parts of that texture do (a PNG's clear areas show what is
 * behind them, tone-mapped as usual).
 */
export function keepColours(mesh: THREE.Mesh, alpha?: THREE.Texture): void {
  mesh.layers.enable(LAYER_TRUE_COLOR);
  mesh.userData["colourMask"] = new THREE.ShaderMaterial({
    uniforms: {
      tAlpha: { value: alpha ?? null },
      // The texture's own matrix (offset, repeat): the renderer updates it when it draws the mesh.
      uvTransform: { value: alpha ? alpha.matrix : new THREE.Matrix3() },
    },
    defines: alpha ? { USE_ALPHA: "" } : {},
    vertexShader:
      "uniform mat3 uvTransform; varying vec2 vUv;\n" +
      "void main(){ vUv = (uvTransform * vec3(uv, 1.0)).xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: [
      "uniform sampler2D tAlpha; varying vec2 vUv;",
      "void main(){",
      "#ifdef USE_ALPHA",
      "  float a = texture2D(tAlpha, vUv).a;",
      "#else",
      "  float a = 1.0;",
      "#endif",
      "  gl_FragColor = vec4(a, a, a, 1.0);",
      "}",
    ].join("\n"),
    // The nearest surface wins through the depth test; overlapping marks keep the larger value.
    blending: THREE.CustomBlending,
    blendEquation: THREE.MaxEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    depthTest: true,
    depthWrite: false,
    depthFunc: THREE.LessEqualDepth,
    // Drawn against the solids' depth, which this surface wrote itself (or, for a picture, the wall behind it).
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -4,
  });
}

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

/** A full-screen material that writes the solids' depth (and no colour) into the current target. */
function depthWriter(depth: THREE.DepthTexture): FullScreenQuad {
  return new FullScreenQuad(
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

/** Blending that keeps `dst × (1 − source alpha)`: an overlay's coverage taken out of the colour mask. */
const COVERAGE = {
  blending: THREE.CustomBlending,
  blendEquation: THREE.AddEquation,
  blendSrc: THREE.ZeroFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendEquationAlpha: THREE.AddEquation,
  blendSrcAlpha: THREE.ZeroFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
} as const;
type BlendState = { [K in keyof typeof COVERAGE]: THREE.Material[K] };

/**
 * Screens and pictures in their own colours. Runs after the focus pass (the
 * read buffer then holds each surface as it will show, before glass,
 * effects, bloom and tags) and, only when the scene has marked surfaces:
 *
 * 1. draws the marked surfaces (LAYER_TRUE_COLOR) against the solids' depth
 *    into a mask: 1 where one is the nearest solid, its PNG's alpha for a
 *    picture;
 * 2. blurs that mask with the focus pass's own depth and circle of
 *    confusion when depth of field is on, so a defocused screen's edge
 *    fades as its picture does;
 * 3. takes out of the mask what glass, effects and tags cover (their alpha),
 *    so they are tone-mapped over a screen as anywhere else;
 * 4. keeps a copy of the read buffer: the surfaces' own colours.
 *
 * The output pass then shows, where the mask is set, the surface's own
 * colour plus what bloom and grain add to it, tone-mapped. With nothing
 * marked it draws nothing and binds a black 1 x 1 mask.
 */
class ColourPass extends Pass {
  /** The mask the output pass reads (black 1 x 1 when nothing is marked). */
  public mask: THREE.Texture;
  /** The surfaces' own colours (black 1 x 1 when nothing is marked). */
  public own: THREE.Texture;
  private readonly black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  private targets: { mask: THREE.WebGLRenderTarget; blurred: THREE.WebGLRenderTarget; own: THREE.WebGLRenderTarget } | null = null;
  private readonly depthQuad: FullScreenQuad;
  private readonly copyQuad = new FullScreenQuad(
    new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: quadVertex,
      fragmentShader: "uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ gl_FragColor = texture2D(tDiffuse, vUv); }",
      depthTest: false,
      depthWrite: false,
    }),
  );
  private readonly blurMaterial: THREE.ShaderMaterial;
  private readonly blurQuad: FullScreenQuad;
  private readonly clearColour = new THREE.Color();

  public constructor(
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.Camera,
    depth: THREE.DepthTexture,
    private readonly bokeh: BokehPass,
    private readonly size: { w: number; h: number },
  ) {
    super();
    this.needsSwap = false;
    this.black.needsUpdate = true;
    this.mask = this.black;
    this.own = this.black;
    this.depthQuad = depthWriter(depth);
    this.blurMaterial = new THREE.ShaderMaterial({
      defines: { ...BokehShader.defines },
      uniforms: THREE.UniformsUtils.clone(BokehShader.uniforms),
      vertexShader: BokehShader.vertexShader,
      fragmentShader: BokehShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.blurQuad = new FullScreenQuad(this.blurMaterial);
  }

  /** The three targets, made when a scene first shows a marked surface. R8 for the masks. */
  private made(): NonNullable<ColourPass["targets"]> {
    const { w, h } = this.size;
    const mask = () =>
      new THREE.WebGLRenderTarget(w, h, {
        format: THREE.RedFormat,
        type: THREE.UnsignedByteType,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
      });
    this.targets ??= { mask: mask(), blurred: mask(), own: new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType }) };
    return this.targets;
  }

  public override render(renderer: THREE.WebGLRenderer, _writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget): void {
    const marked: Array<THREE.Mesh> = [];
    this.scene.traverse((object) => {
      if (object.userData["colourMask"] && (object as THREE.Mesh).isMesh && object.layers.isEnabled(LAYER_TRUE_COLOR)) {
        marked.push(object as THREE.Mesh);
      }
    });
    if (marked.length === 0) {
      this.mask = this.black;
      this.own = this.black;
      return;
    }
    const targets = this.made();
    const clearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(this.clearColour);
    const autoClear = renderer.autoClear;
    const layers = this.camera.layers.mask;
    const { background, overrideMaterial } = this.scene;
    renderer.autoClear = false;
    this.scene.background = null;
    this.scene.overrideMaterial = null;
    renderer.setClearColor(0x000000, 1);

    // 1. The marked surfaces, nearest solid only.
    renderer.setRenderTarget(targets.mask);
    renderer.clear(true, true, false);
    this.depthQuad.render(renderer);
    const materials = marked.map((mesh) => mesh.material);
    for (const mesh of marked) mesh.material = mesh.userData["colourMask"] as THREE.Material;
    this.camera.layers.set(LAYER_TRUE_COLOR);
    renderer.render(this.scene, this.camera);
    marked.forEach((mesh, i) => (mesh.material = materials[i]!));

    // 2. Blurred as the focus pass blurred the picture (its depth target is this frame's).
    let mask = targets.mask;
    if (this.bokeh.enabled) {
      const from = this.bokeh.uniforms as Record<string, THREE.IUniform>;
      const to = this.blurMaterial.uniforms;
      for (const key of Object.keys(to)) if (key !== "tColor") to[key]!.value = from[key]!.value;
      to["tColor"]!.value = targets.mask.texture;
      renderer.setRenderTarget(targets.blurred);
      renderer.clear(true, true, false);
      this.blurQuad.render(renderer);
      this.depthQuad.render(renderer);
      mask = targets.blurred;
    }

    // 3. What glass, effects and tags cover, with their own shaders and depth settings.
    renderer.setRenderTarget(mask);
    const saved: Array<[THREE.Material, BlendState]> = [];
    this.scene.traverse((object) => {
      if (!object.layers.isEnabled(LAYER_GLASS) && !object.layers.isEnabled(LAYER_FX) && !object.layers.isEnabled(LAYER_LABEL)) return;
      const material = (object as THREE.Mesh).material as THREE.Material | Array<THREE.Material> | undefined;
      for (const m of material ? [material].flat() : []) {
        if (saved.some(([seen]) => seen === m)) continue;
        const state = {} as Record<string, unknown>;
        for (const key of Object.keys(COVERAGE)) state[key] = m[key as keyof BlendState];
        saved.push([m, state as BlendState]);
        Object.assign(m, COVERAGE);
      }
    });
    this.camera.layers.disableAll();
    for (const layer of [LAYER_GLASS, LAYER_FX, LAYER_LABEL]) this.camera.layers.enable(layer);
    renderer.render(this.scene, this.camera);
    for (const [m, state] of saved) Object.assign(m, state);

    // 4. The surfaces' own colours.
    (this.copyQuad.material as THREE.ShaderMaterial).uniforms["tDiffuse"]!.value = readBuffer.texture;
    renderer.setRenderTarget(targets.own);
    this.copyQuad.render(renderer);

    this.camera.layers.mask = layers;
    this.scene.background = background;
    this.scene.overrideMaterial = overrideMaterial;
    renderer.setClearColor(this.clearColour, clearAlpha);
    renderer.autoClear = autoClear;
    this.mask = mask.texture;
    this.own = targets.own.texture;
  }
}

/**
 * three's OutputPass (ACES and sRGB), plus, where the colour mask is set,
 * the marked surface's own colour: out = mix(ACES(x), own × vignette +
 * ACES(x′) − ACES(grade(own) × vignette), mask), with x the finished frame
 * and x′ the same without its grain (the finish pass's grain is undone from
 * its seed). A pixel with nothing over the surface shows exactly its own
 * colour; what bloom adds to it shows tone-mapped, as anywhere else. A faded
 * frame (text over it) is tone-mapped whole. Where the mask is 0 the result
 * is OutputPass's.
 */
class ColourOutputPass extends OutputPass {
  public constructor(
    look: Look,
    private readonly colours: ColourPass,
  ) {
    super();
    const steps: Array<[string, string]> = [
      [
        "uniform sampler2D tDiffuse;",
        [
          "uniform sampler2D tDiffuse;",
          "uniform sampler2D tMask; uniform sampler2D tOwn;",
          "uniform float uVignette; uniform float uFade; uniform float uFrame; uniform float uGrain; uniform vec2 uTexel;",
          // The finish pass's grain hash, to undo its grain.
          "float hash(vec2 p) { p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }",
        ].join("\n"),
      ],
      ["gl_FragColor = texture2D( tDiffuse, vUv );", "gl_FragColor = texture2D( tDiffuse, vUv );\nvec3 finished = gl_FragColor.rgb;"],
      [
        "// color space",
        `#ifdef ACES_FILMIC_TONE_MAPPING
float mask = texture2D( tMask, vUv ).r * ( 1.0 - uFade );
if ( mask > 0.0 ) {
  vec3 own = texture2D( tOwn, vUv ).rgb;
  vec2 q = vUv - 0.5;
  float vignette = 1.0 - smoothstep( 0.38, 0.95, length( q * vec2( 0.85, 1.0 ) ) ) * uVignette;
  vec3 graded = 0.18 * pow( max( own, 0.0 ) / 0.18, vec3( 1.12 ) ) * vignette;
  // The finish pass made c × (1 + G) + 0.35 G with G = grain; undone here.
  float grain = ( hash( vUv / uTexel + uFrame * 17.0 ) - 0.5 ) * uGrain;
  vec3 clean = ( finished - 0.35 * grain ) / ( 1.0 + grain );
  vec3 kept = own * vignette + ACESFilmicToneMapping( clean ) - ACESFilmicToneMapping( graded );
  gl_FragColor.rgb = max( mix( gl_FragColor.rgb, kept, mask ), 0.0 );
}
#endif
// color space`,
      ],
    ];
    let shader = this.material.fragmentShader;
    for (const [from, to] of steps) {
      if (!shader.includes(from)) throw new Error(`three's OutputShader changed: "${from}" not found.`);
      shader = shader.replace(from, to);
    }
    this.material.fragmentShader = shader;
    this.uniforms["tMask"] = { value: null };
    this.uniforms["tOwn"] = { value: null };
    this.uniforms["uVignette"] = { value: look.vignette };
    this.uniforms["uFade"] = { value: 0 };
    this.uniforms["uFrame"] = { value: 0 };
    this.uniforms["uGrain"] = { value: look.grain };
    this.uniforms["uTexel"] = { value: new THREE.Vector2() };
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
    deltaTime: number,
    maskActive: boolean,
  ): void {
    // This frame's mask and copy (the colour pass ran earlier in the chain).
    this.uniforms["tMask"]!.value = this.colours.mask;
    this.uniforms["tOwn"]!.value = this.colours.own;
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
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
      // (ColourOutputPass repeats the curve and the vignette for screens and pictures.)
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
  const colours = new ColourPass(scene, camera, solid.target.depthTexture!, bokeh, { w, h });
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
  const output = new ColourOutputPass(look, colours);
  output.uniforms["uTexel"]!.value.set(1 / w, 1 / h);

  for (const pass of [solid, ao, bokeh, colours, overlay, bloom, labels, finish, output]) composer.addPass(pass);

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
      output.uniforms["uFade"]!.value = finish.uniforms["uFade"]!.value;
      output.uniforms["uFrame"]!.value = finish.uniforms["uFrame"]!.value;
      composer.render(0);
      camera.layers.mask = mask;
    },
  };
}
