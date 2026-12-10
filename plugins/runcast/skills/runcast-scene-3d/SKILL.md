---
name: runcast-scene-3d
description: Designs a 3D scene for a Runcast video or film — a three.js world in <recording folder>/scenes/<name>/scene.ts (or a world several scenes share, worlds/<world>/), with a camera moving through a place, the app's screens on monitors, supplied images and an optional set baked in Blender — built from reference images, checked with stills and a preview, and rendered frame by frame after the user approves. Use when a scene needs depth, light, a place or app screens in a world, for a 3D film with headlines, or to change, check, still, preview or render a scene that has a scene.ts. Flat HTML scenes stay with runcast-scene.
---

# Designing a 3D scene

A 3D scene is a scene whose page offers `seek(ms)`: a three.js world drawn
by WebGL on the GPU and captured frame by frame, so every frame is exact
however long it takes to draw. In a scenario it is a scene like any other
(`steps.scene({ name })`, the `runcast-scenario` skill) and joins the app's
footage with a transition; `scene render` makes it a video of its own. Flat
explainers (boxes, arrows, a diagram building up) are 2D scenes: use the
`runcast-scene` skill for those.

**Core principle:** show a still before every draft and a draft before every
final, and ask before every long render. A 3D frame takes about half a
second to draw, so a wrong final costs minutes; one still costs seconds.

Commands below use the default recording folder `tests/recording/`; use the
project's own. Everything runs through its `.kit/cli.ts`.

## The files

```
<recording folder>/scenes/<name>/
  index.html        the page: <script src="scene.bundle.js"></script>
  scene.ts          the scene: defineScene3d (beats, camera keys, set, effects)
  assets/images/    images shown in the world (logo, photos, textures); inlined
  reference/        images the set is modelled after; never drawn, never inlined, not hashed
  screens/          pictures and clips for monitors (scene screens, or supplied); inlined
  set/              Blender path only: build.py, layout.json; not inlined
  assets/           other files (a Blender set's set.glb, lightmaps.json, lightmaps/); inlined
  fonts/            fonts, loaded under the file's base name; inlined
  scene.bundle.js   built by the kit from scene.ts before each command; gitignored

<recording folder>/worlds/<world>/   a set several scenes share
  set/, assets/, reference/          as above
```

- **A continuous move is one scene.** A film that flows without a cut is one
  scene with many beats. Separate scenes are for separate moments (a 3D
  opening and a 3D closing around the app).
- **A shared world** lives in `worlds/<world>/`. A scene names it with a
  string literal, `world: "<world>"`, and reads its files as `world/assets/…`.
  The world's files are part of every using scene's hash: changing the world
  records each of them again.
- `scene.bundle.js` is built from `scene.ts` (three.js from the runtime)
  only by a kit command (`scene still`, `check`, `preview`, `render`,
  `screens`, or a scenario that shows the scene), never by saving
  `scene.ts`. Opened in a browser, `scenes/<name>/index.html?t=1500` shows
  the frame at 1.5 s **of the last build**: after editing `scene.ts`, run
  `scene still` (step 5) before reloading the page, or it shows the old
  frame.
- Typecheck `scene.ts` with the project's TypeScript if it has one
  (`npx tsc -p <recording folder> --noEmit`), otherwise
  `npx --yes -p typescript@5 tsc -p <recording folder> --noEmit`.

## The contract

`defineScene3d` sets `window.runcastScene = { duration, beats, start, seek,
problems }`: `duration` in ms, `beats` as `[{ id, at }]` in time order (`at`
in ms, ids unique words such as `counter`, `travel`, `shelf`; each becomes
a step `<step id>.<beat id>` a voice line can target). The kit checks it before every capture and fails with the list
of `problems`, one sentence each (camera keys out of order, not starting at
0 or not reaching the end, a beat that does not end on a hold, a `world`
that is not a string literal).

- **`seek(ms)`** draws exactly the frame at `ms` and resolves when it is on
  screen. `start()` still plays the scene for a person.
- **Beats end on camera holds.** A beat's `at` starts a stretch that ends on
  a camera key with `hold: true` at the next beat's `at` (the last at
  `duration`), its effects settled. The renderer holds that frame while a
  longer voice line finishes. The camera moves freely within a beat.
- **Every frame is a function of `t` alone.** No `Math.random`, `Date.now()`
  or `performance.now()` in `scene.ts`: randomness from `rng(seed)` in the
  context or `mulberry32`. Everything `update(t)` changes (positions,
  opacities, a drawn screen, light levels) is set from `t` on every frame,
  never accumulated from the last seek. Never wrap a screen's clock (`% 1`):
  offset and clamp instead.
- **Local files only, no sound, the brand from the kit** (`brand.color` in
  the context, from `--runcast-brand`). The project's logo cannot reach
  WebGL: a logo for the world is a PNG in `assets/images/`.
- **Headlines** (`headlines: [{ from, to, title, sub? }]`, timed freely, not
  by beats) show only when the scenario asks for them,
  `steps.scene({ name, headlines: true })`, or with `--headlines`: for a
  film without voice-over. A 3D headline sits in the bottom safe area where a
  landscape caption sits too: use one or the other, never both.
- **Frames** are drawn at the output size (1920×1080, vertical 1080×1920)
  with 2x supersampling, at `REC_VIDEO_FPS` (default 30; a 3D film looks
  smoother at 60).
- **WebGL 2 on the GPU is required.** A software renderer (SwiftShader,
  llvmpipe) fails the capture unless `--allow-software` is given; it works,
  far more slowly. Every capture prints the renderer.

## Start from an example

Copy one of the kit's examples (a made-up shop: an order travels from the
counter to a shelf, three beats) and change it. `scenes/<name>/` may already
exist (the plan copies `reference/` and `assets/images/` in first), so copy
the example's **contents** into it (the trailing `/.`); without it, `cp`
puts the example folder inside `scenes/<name>/`:

```bash
mkdir -p tests/recording/scenes/<name>
cp -R tests/recording/.kit/examples/scene-3d/order-journey/. tests/recording/scenes/<name>/   # set in code
cp -R tests/recording/.kit/examples/scene-3d/shop-floor/. tests/recording/scenes/<name>/      # set built in Blender
```

`order-journey` is code only: a counter with a drawn monitor, a shelf, a
line of light, tags and headlines. `shop-floor` loads a baked Blender set
and adds the moving parcel in code (run `scene assets <name>` first). Pick
code unless the user wants baked daylight and soft contact shadows and has
Blender installed.

## The runtime

A scene imports one module, `../../.kit/core/scene3d/index.ts`, and never
`three` itself:

| Export | What |
|--------|------|
| `defineScene3d({ duration, beats, camera, build, update?, headlines?, screens?, world?, background?, look? })` | The scene: `beats` as `[{ id, at }]`, `camera` as `CameraKey`s; `build(ctx)` once before the first frame (may be async), `update(t, ctx)` every frame |
| `Scene3d`, `Scene3dContext` | Their types; the context has `THREE`, `scene`, `camera`, `renderer`, `brand` (`color`, `logoUrl` for HTML only), `size`, `rng(seed)` |
| `THREE` | three.js |
| `cameraAt(keys, t)`, `CameraKey`, `CameraPose` | Camera keys `{ t, pos, look, fov, focus?, aperture?, hold? }` on a smooth path; `aperture` above 0 adds depth of field |
| `span(t, a, b)` | Eases from 0 to 1 between two times: the basis of every fade and move |
| `Vec3` | `[x, y, z]` in metres, +Y up, the front toward +Z |
| `mulberry32(seed)` | Seeded random numbers in [0, 1) (also `rng(seed)` in the context) |
| `Headline` | `{ from, to, title, sub? }` |
| `room`, `floor`, `block`, `desk`, `screen`, `rack` | A set in code: `block({ size, color?, at? })`, `screen({ width, height, at?, turn?, texture? })` |
| `daylight(scene, { sun?, intensity?, sky? })` | A soft sun with shadows, sky fill and soft reflections (not on a baked set) |
| `picture({ texture, width, at?, turn?, frame? })` | A supplied image as a poster, sign or logo, at the image's proportions, unlit |
| `imageTexture(path, { repeat?, color? })` | A supplied image as a texture (`assets/images/…`, a world's `world/assets/images/…`) |
| `screenTexture(id, { fps? })` | A monitor picture from `screens/<id>.png`, `.jpg`, `.webp`, `.webm` or `.mp4` |
| `drawnScreen({ width, height, draw(ctx, t) })` | A monitor drawn on a canvas from `t` every frame |
| `ScreenShot`, `ScreenAction` | Types of the `screens` list (`{ id, route, size?, clip?, steps? }`) and its steps |
| `keepColours(mesh, alpha?)` | Shows a mesh of your own in its texture's colours, as screens and pictures are |
| `glowPoints`, `braid`, `arc`, `lightLine`, `Effect`, `TimeWindow` | Effects, each `{ object, update }`: add `object`; `show: [from, to]` (`lightLine`: `from`, `to`) |
| `tag({ text, sub?, at, height? })`, `Tag` | A label in the world, turned to the camera |
| `loadSet(from?)`, `parseSet`, `BakedSet` | A Blender set: `{ root, anchors, nodes }` |
| `fileBytes`, `hasFile`, `imageBitmap`, `blobUrl` | The scene's inlined files (`assets/…`, `world/assets/…`) |
| `LAYER_SOLID`, `LAYER_GLASS`, `LAYER_FX`, `Look` | Layers (solids get ambient occlusion and depth of field, glass, effects bloom); `look: { exposure, ao, dof, bloom, grain, vignette }` |

**Own colours.** App screens and pictures keep their files' colours: they
ignore `look`'s exposure, grade and grain and tone mapping, and pictures
are unlit (light and shadow do not change them). A monitor mesh of your own
(say one in a Blender set, given `map: await screenTexture("orders")`) needs
`keepColours(mesh)` to do the same.

## Images: a reference, or shown in the world

Two folders, two jobs. Ask for both before building when the plan has none
(the `runcast-plan` skill asks; ask here if it did not).

- **`reference/`** holds images the set is **modelled after**: an asset
  sheet, concept art, photos of a real place or product. They guide shapes,
  proportions, colours, materials and which props exist. A reference beats
  a description: recommend at least one.
- **`assets/images/`** holds images **shown in the world**: a logo PNG for a
  wall or sign, product or team photos, illustrations, surface textures
  (wood, concrete, fabric). Real images look better than drawn stand-ins:
  recommend at least the logo as a PNG and one or two photos or textures
  that carry the brand. PNG, JPEG or WebP (PNG for transparency); 2048 px
  wide is plenty; SVG is refused, export it as a PNG.
  `await imageTexture("assets/images/logo.png")` gives a texture for any
  material's `map` (`repeat: [4, 2]` tiles it, `color: false` for data such
  as a roughness map); `picture({ texture, width })` hangs it.

Made-up or licensed material only: no real customers' data or faces, no
brands but the user's own. Copy files the user names into the folder and
note which shot uses each.

### Building from a reference

1. **Read every reference image** before modelling anything. If the
   scenario has no reference inventory, write one: one row per thing in the
   image, with what it is, the shots it appears in, and must-keep details
   (counts, colours, materials, signage text).
2. **Model each inventory row as a named part**: a function or group in
   `scene.ts`, or an object in `set/build.py` (Blender path). Match its
   proportions, and take its colours from the palette sampled from the
   image.
3. **Before any full render, compare.** Take a still from the camera angle
   that matches the reference (`scene still`) and show it next to the
   reference image: in the built-in browser pane, opened as `file://` URLs
   with absolute paths (two tabs side by side, or one throwaway page under
   `.captures/`), or where there is no browser pane, show the user both
   files. List every inventory row as done, changed or left out, with the
   reason.
4. **Each correction the user makes against the reference is one change**;
   show the still again after it.
5. **The reference is a guide, not a texture.** Never put a reference image
   itself on a surface unless the user asks; that is what `assets/images/`,
   `imageTexture` and `picture` are for.

## App screens on monitors

`screen({ width, height, texture })` shows a picture on a monitor, stretched
to its face: give the face the picture's proportions. Three sources:

| Source | Fits when | How |
|--------|-----------|-----|
| **Captured from the app** | The screen should look exactly like the app | List it in `screens`, run `scene screens <name>` |
| **A file you supply** | A project with no app, a screen the kit cannot reach, a designed mock-up | Put `screens/<id>.png` (or `.jpg`, `.webp`, `.webm`) in the scene's folder |
| **Drawn in the scene** | The screen changes with the story (a row arrives as the parcel does) | `drawnScreen({ width, height, draw(ctx, t) })` |

```ts
screens: [
  { id: "orders", route: "/orders" },
  { id: "new-order", route: "/orders/new", size: { width: 1280, height: 800 }, clip: 4,
    steps: [{ fill: '[name="email"]', value: "ada@example.com" }, { click: 'button[type="submit"]' }, { wait: 500 }] },
],
```

- `scene screens <name> [--only a,b]` opens the running app at the base URL,
  signed in from the saved session (`session`), and writes `screens/`. Only
  this command opens the app: the scene does not change when the app does
  until you capture again. A project with no app supplies or draws its
  screens instead.
- Without `clip`, a still (`screens/<id>.png`, device scale 2) taken once the
  page has **settled** after the steps. With `clip` (seconds, up to 20),
  that many seconds **after** the steps as `screens/<id>.webm` (VP9, 30 fps).
  A clip does not wait for the page to settle: only a `{ wait }` step lets
  it wait.
- `size` defaults to the project's page size; headless Chrome cannot make a
  page narrower than about 500 px.
- Supplied clips: `.webm` (VP9). An `.mp4` (H.264) plays only in Google
  Chrome, not in Playwright's Chromium.
- **Made-up records only** on every screen: the captured pictures show what
  the app showed, nothing is blurred. Seed or create made-up customers and
  orders first (the project's helpers), never a real account's data.
- **Text readable at the size the camera shows it:** the screen at least
  about a third of the frame's width when its text matters, fewer and larger
  elements on a drawn screen. Check it on a still at output size.

## Sets built in Blender (optional)

Only when Blender 4.2 or later is installed (`doctor` shows it; Runcast
never downloads it). Otherwise build the set in code.

- **`set/build.py`** defines `build(layout)`: it models the set with the
  kit's helpers (`common.py`: `box`, `cylinder`, `plane`, `mat`, `empty`,
  `join`; `bake.py`: `add_sky`, `add_sun`) in the runtime's coordinates and
  returns a list of static groups, each one mesh made with
  `join(name, objects)`. `set/layout.json` holds the data it reads (sizes,
  time of day, seeds). `empty("anchor_<name>", at)` marks a point the scene
  reads as `anchors.<name>`. Name your own modules other than `common.py`,
  `bake.py` or `export.py`.
- **`scene assets <name> [--world] [--no-bake]`** runs Blender headless on
  `scenes/<name>/set/` and writes `assets/set.glb`, `assets/lightmaps.json`
  and `assets/lightmaps/`; `scene assets <world>` builds
  `worlds/<world>/set/` the same way (`--world` only when a scene and a
  world share the name). The bake takes
  minutes (about 2 for the `shop-floor` example on an Apple M1 Pro, longer
  on a CPU or a bigger set): run it in the background. **`--no-bake` light is
  not final**: seconds, for checking shapes and anchors only.
- **The lightmap convention:** one lightmap per static group, on its second
  UV set (a mesh in a group keeps one UV map of its own;
  `obj["lightmap_size"] = 2048` sets its size). The light is baked into the
  set's materials, so add no lights to a baked set (they light it twice).
  Light what moves with an environment map of the baked set seen from the
  middle of the room; nothing that moves casts a shadow on it, so lay a soft
  dark disc under it (the example does).
- In `scene.ts`, `const set = await loadSet()` in `build()`; add `set.root`.
  A monitor in the set shows a screen when its face mesh (from `set.nodes`)
  gets `map: await screenTexture("<id>")` and `keepColours(mesh)`.
- The set is one `.glb` with everything inside; compressed glb (Draco, KTX2,
  meshopt) is not supported. Commit `assets/` if the scene must render where
  Blender is not installed.

## Making it, step by step

1. **Agree the scene first** (the `runcast-plan` skill, scenes phase): what
   a viewer should remember, the beats in order, the camera's path, the
   world, time of day and mood, which screens and images appear. Build
   nothing before the beats are agreed in the scenario.
2. **Ask for images before building**, if the plan has none: reference
   images for `reference/` and images to show in the world for
   `assets/images/` (see Images). Copy the files the user names into the
   scene's folder, then read every reference image.
3. **Copy an example** into `scenes/<name>/` (see Start from an example)
   and change the set, the beats, the camera keys and the effects.
4. **Check it:**

   ```bash
   node tests/recording/.kit/cli.ts scene check <name>
   ```

   It draws one frame three times and fails if they differ ("state leaks
   between frames"), prints the renderer, and prints
   `≈ <n> ms per frame: this scene at <fps> fps takes about <m> min to render`.
   Keep that line: it is the time you quote before every render (on an
   Apple M1 Pro about 0.5 s per 1080p frame).
5. **A still first.** After each change to `scene.ts` or its files, run

   ```bash
   node tests/recording/.kit/cli.ts scene still <name> --at <ms>   # .captures/scene-<name>/still-<ms>.png
   ```

   It is the cheapest command that rebuilds `scene.bundle.js` (it opens the
   scene and draws only that one frame, at full quality) and writes the
   frame as a PNG: look at the PNG. To look at more moments without a
   command each, then open the page in the built-in browser pane as a
   `file://` URL with the absolute path,
   `file:///<absolute path to the recording folder>/scenes/<name>/index.html?t=<ms>&ss=1`
   (`ss=1`: 1x supersampling, quicker), and change `t`. The page shows the
   last build: run `scene still` again after the next edit before reloading
   it. Where there is no browser pane, use `scene still` for each moment.
   Look at the whole frame at output size: the beat's end, and any moment
   the camera passes something. Go through the composition checklist below.
6. **Then the preview** (ask first, with its time):

   ```bash
   node tests/recording/.kit/cli.ts scene preview <name>
   ```

   A draft draws half the frames (half the frame rate), each at half the
   width and height and 1x supersampling instead of 2x. A frame also has
   fixed costs (on an Apple M1 Pro a full-size frame takes about 350 ms at
   1x against 500 ms at 2x), so quote it as "under half" of `scene check`'s
   time: under 5 minutes for a 10-minute final. It writes the beats sheet,
   `.captures/scene-<name>/check/sheet.png` (one tile per beat: its settled
   end), and `videos/scene-<name>.draft.mp4`. Look at the sheet yourself,
   then show the user the sheet and the draft. Recommend a preview after any
   change to motion or timing.
7. **Change one thing at a time.** When the user reacts to a still or a
   draft, change that, show the still again, and go on until they stop
   asking. When a reaction names a problem but not the fix ("too busy",
   "floats", "unclear"), offer two or three concrete fixes and recommend one.
8. **The final, only after the user approves the draft, and only after
   asking:** "The final render takes about <m> min (from scene check).
   Start it?" Run it in the background and report when it is done:

   ```bash
   node tests/recording/.kit/cli.ts scene render <name>              # videos/scene-<name>.mp4
   ```

   In a film, the scenario shows it with `scene({ id, name, title,
   transition, back })` (add `headlines: true` for a film without
   voice-over), and `render` of the video records it at full quality.
9. **Before saying it is done:** `scene check <name>` passes; `ffprobe` the
   MP4 (size 1920×1080 or 1080×1920, frame rate, duration); look at stills
   at the beat boundaries.

`--headlines` (preview, render, still) adds the headlines
(`<name>@headlines`); `--bare` (render) leaves out the video's background
and frame; `--gif` (render) adds a GIF; `--allow-software` lets WebGL run in
software for one run.

## Composition checklist

Check every shot against this before showing it.

| Symptom | Fix |
|---------|-----|
| Labels and lines floating in the air, unclear what they belong to | Put the information on an object in the world (a monitor, a sign, a screen); tie a line to a physical end (a counter, a shelf, a device) |
| Frame feels busy | One idea per shot; remove every effect that does not carry the beat's sentence; align what remains |
| Two signals for one fact disagree | Same colour for the same answer everywhere (chip, cable, glow); one line per answer, so counts match the rows on screen |
| The hero screen is covered by desks, people or monitors | Raise it (bottom about 1 m above the floor) and keep desks below it in every shot; check the closing shot after moving it |
| People's backs hide their monitors | Turn desks about 35° outward so people sit aside and screens face the camera |
| Screen text unreadable | Bring the camera close (screen at least about a third of the frame width), fewer and larger elements |
| A post or window mullion in the middle of the frame on the way in | Centre a pane on the camera's path (mullions off the camera's line), or move the camera |
| Sign or label cut off | Bring it flush with the wall or facade line; check low angles against ledges and parapets |
| Camera passes through a floor, wall, ceiling or tag | Add a key or retime; nothing checks for walls, so look at stills along every move |
| Headline collides with a tag or the top of a screen | Move the tag below its subject; re-aim the camera so the subject sits clear of the headline block |
| Hazy, milky interior | A baked set takes almost no environment light (keep it that way, add no lights); a soft, tight bloom (`look.bloom`); a touch less `look.exposure` |
| App animation on a screen looks frozen | The app's real-time rates read as static in an 8 s beat: speed them up for the film (a drawn screen's clock, a clip's steps) and say so |
| A screen jumps once per loop | Never wrap a screen's clock (`% 1`); offset and clamp instead |
| Effects left over from the previous beat | Fade every beat's effects out before the camera reaches the next subject |

**Vertical safe area:** in a 1080×1920 frame, nothing readable (tags, signs,
screen text) in the top 10 %, the bottom 18 % or the outer 6 % on each side;
the feed's own buttons sit there. Headlines already stay inside it.

## Common mistakes

- Rendering a preview or a final after a change nobody has seen as a still.
- Starting a long render (or a bake) without asking and quoting its time
  from `scene check`; running it in the foreground.
- Moving geometry (desks, screens, signs) and checking only the shot you
  were fixing: check every beat that frames it (the preview's sheet).
- Treating `scene assets --no-bake` light as final.
- Reporting a render as done before `ffprobe` and a look at the frames.
- Building before the beats are agreed, or asking several questions in one
  message, or asking without a recommendation: the user answers the easiest
  one.
- `Math.random`, `Date.now()`, `performance.now()` or state kept between
  frames: `scene check` fails with "state leaks between frames".
- A 3D headline and a landscape caption in the same film: they overlap.
- Expecting a clip to wait for the page after its steps: end the steps with
  `{ wait }`.
- An `.mp4` screen (plays only in Google Chrome) or a compressed glb.
- A reference image put on a wall as a texture.
- Real customer data on a captured screen.

## When it does not work

- **The contract check lists problems** (a beat that does not end on a hold,
  keys not reaching the end): add the key it names, e.g.
  `{ t: 3000, …, hold: true }`.
- **"state leaks between frames"**: something in `scene.ts` reads the clock,
  `Math.random` or keeps state between seeks. Set everything from `t`. The
  lines under it say where the draws differ: look at what the scene shows
  there.
- **A software renderer is refused**: the machine has no usable GPU for
  WebGL 2 (CI, a virtual machine). Run where there is one, or pass
  `--allow-software` and expect it to be far slower.
- **"Frame N of M (… ms) did not draw within … s"**, **"The GPU reset while
  drawing (WebGL context lost)"** or **"Chrome's scene page crashed"**: the
  GPU stopped answering during the capture, most often because the computer
  slept during a long render. Run it again with the computer kept awake. If
  it always stops at the same frame, a texture or clip of that frame never
  loads: check the screens and images that frame shows.
- **"Missing screen"**, **"Missing image"** or **"Missing file: … set.glb"**:
  the message names the file to add or the command to run (`scene screens`,
  `scene assets`).
- **A baked set shows almost black**: it was built with `--no-bake` and the
  scene adds no lights. Bake it.
- **An app screen or a picture looks too dark or too bright**: it keeps its
  file's colours whatever the `look`; change the file, not the exposure.
