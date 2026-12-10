# Runcast

Turns Playwright flows through a web app into **finished demo videos** and,
from the same code, **end-to-end tests**. No video editing: the app's tab in
a headless Chrome is recorded while a virtual cursor works at a person's
pace (nothing opens on screen, so the computer stays free), then the kit
renders an MP4 with a calm camera, a drawn cursor with click ripples, a
framed 1920×1080 layout (or 1080×1920 for YouTube Shorts and Instagram
Reels), and optionally captions, title cards, blurred fields and an
ElevenLabs voice-over fitted to the steps when rendering.

It is app-agnostic. An app adds a **recording folder** (default
`tests/recording/`) with its own config, helpers, steps, scenarios and
`PROJECT.md`; AI assistants plan and write scenarios with the kit's skills.
A product with no web app to record gets a film of scenes and title cards
instead (see Projects with no app).

> **AI assistants:** if the project has no `recording.config.ts` yet, follow
> the `runcast-setup` skill.

## Contents

| Path                                | What                                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `cli.ts`                            | The one command line: `setup`, `doctor`, `test`, `rehearsal`, `video`, `render`, `scene`, `explore`, `session`, `narration`, `youtube` |
| `core/`                             | The engine: `rec` (cursor, capture, modes), `scenario()`, project and Playwright config                 |
| `scripts/video/`                    | Recording run (`run.ts`), renderer (`render.ts`), camera (`timeline.ts`)                                |
| `scripts/scene.ts`                  | A scene alone: `scene preview` (draft + beats sheet), `scene render` (MP4, GIF), and for 3D scenes `scene check`, `scene still`, `scene screens` and `scene assets` |
| `scripts/scene-assets.ts`           | `scene assets`: finds your Blender and runs `blender/run.py` headless to build and bake a set into `assets/` |
| `blender/`                          | Python helpers for 3D sets built in Blender (`build.py` uses them), and `run.py`, which `scene assets` runs |
| `scripts/gpu.ts`                    | The WebGL renderer of headless Chrome, for `doctor`                                                     |
| `core/scene3d/`                     | The browser runtime of 3D scenes (three.js, camera, look, effects); see 3D scenes                       |
| `examples/scene-3d/`                | Complete 3D scenes to copy into a project's `scenes/`: `order-journey` (built in code) and `shop-floor` (a set built and baked in Blender) |
| `scripts/explore/`                  | `explore`: read-only snapshots of the app's pages, the structure baseline and `--diff`                  |
| `scripts/session.ts`                | `session --manual` / `--clear`: the saved sign-in session                                               |
| `scripts/narration.ts`              | Voice-over tools: plan, generate (ElevenLabs), measure, single-take script and split                    |
| `scripts/youtube.ts`                | YouTube upload: sign-in (OAuth) and resumable upload with metadata                                      |
| `templates/project/`                | The recording folder a project starts from                                                              |
| `templates/session/`                | `start.spec.ts` for projects whose sign-in a person does                                                |
| `test/linux/`                       | Self-test on Linux in a container                                                                       |
| `../../` (`skills/` in the runtime) | AI skills: `runcast-setup`, `runcast-plan`, `runcast-scenario`, `runcast-scene`, `runcast-scene-3d`, `runcast-publish` |

## Requirements

- Node 22.18+ (runs TypeScript directly) and Google Chrome (or Playwright's
  Chromium with `REC_CHANNEL=chromium`). Playwright, canvas, three.js and
  esbuild come with the kit's runtime; the project installs nothing.
- Optional, only for `scene assets` (3D sets built and baked in Blender):
  Blender 4.2 or later, found through `BLENDER` (`.env.local`), `PATH` or
  where it installs. Runcast never downloads it.
- Video mode and the narration tools: `ffmpeg` (`brew install ffmpeg`,
  `apt install ffmpeg`, `winget install Gyan.FFmpeg`). Video records a
  headless Chrome tab (`REC_CAPTURE=tab`, the default): no permission, no
  display, the same on macOS, Linux, Windows and CI.
- Screen capture (`REC_CAPTURE=screen`, only for flows that must show real OS
  dialogs) records a visible Chrome window with ffmpeg instead:
  - **macOS:** Screen Recording permission for the app that runs the command
    (System Settings > Privacy & Security > Screen Recording).
  - **Linux:** `xvfb` too (e.g. `apt install ffmpeg xvfb`). Without a
    screen (CI, servers, containers) the kit starts an Xvfb display of
    `REC_XVFB_SIZE` (default 1920x1080) itself, at `REC_XVFB_SCALE` (1, or
    2 for Retina-sharp video at four times the pixels); with a desktop session it
    records `DISPLAY` (X11; under Wayland run it with `xvfb-run`). On ARM
    Linux there is no Google Chrome: `REC_CHANNEL=chromium` and
    `node <recording folder>/.kit/node_modules/@playwright/test/cli.js install chromium`.
  - **Windows 10/11:** ffmpeg 6 or newer.
    Screen capture records the page area of the main screen with ffmpeg's `ddagrab`
    (Desktop Duplication, physical pixels, so display scaling is fine) and
    falls back to `gdigrab` when that can't start; `REC_WIN_GRABBER` picks
    one. Keep the desktop signed in and unlocked while it records.
- Test and rehearsal modes run anywhere, CI included.

## Adding it to a project

Install the plugin (see the repository's README for Claude Code, Codex and
Antigravity), or copy the plugin folder (`plugins/runcast/`) somewhere
and use its `skills/runcast-setup/kit/cli.ts`. Then ask your AI assistant to **set up recordings** (the
`runcast-setup` skill), or run setup yourself from the project root:

```bash
node <plugin>/skills/runcast-setup/kit/cli.ts setup --dir tests/recording --name "My App" --base-url http://localhost:3000
```

Setup:

1. builds the **runtime** once per kit version: the kit, its skills and its
   npm dependencies in `~/.cache/runcast/<version>-<hash>/`
   (`REC_KIT_HOME` moves it);
2. creates the **recording folder** from `templates/project/`, keeping files
   that exist;
3. links `<recording folder>/.kit` to the runtime and adds `.kit` to the
   folder's `.gitignore`;
4. runs `doctor`: what is installed, what is missing.

Without the plugin, add `--skills .claude/skills,.agents/skills` to copy the
skills where Claude Code, Codex and other Agent Skills tools find them.
`--no-app` instead of `--base-url` sets up a film project with no app (see
Projects with no app).

The AI then reads the app's code and fills in `recording.config.ts`, the login
helper and step, and `PROJECT.md` (screen map, forms, selectors, known
behaviours), and runs the login scenario. Plan the first video with "plan a
new demo video" (`runcast-plan`).

Everything else runs through the link: `node tests/recording/.kit/cli.ts <command>`.
A project may add npm scripts for these, but needs none.

### Projects with no app

For a product with no web app to record (a service, a device, an API), a
project is a film of scenes and title cards. Set it up with `--no-app`:

```bash
node <plugin>/skills/runcast-setup/kit/cli.ts setup --no-app --dir tests/recording --name "Orders Film"
```

- **What it writes.** The recording folder as above, with no-app versions
  of some files: `recording.config.ts` with the name and brand only (no
  `baseURL`, `locale` or `localStorage`); `steps/index.ts` exporting
  `scene` and `hold`; an empty `helpers/index.ts`; a `PROJECT.md` about the
  product (brand, words, audience, claims true today, scene catalog), not
  screens; `README.md` and `AGENTS.md` for films; `.env.example` without the
  account, base URL, session or app-only settings. There are no sign-in
  files (`helpers/auth.ts`, `steps/auth.ts`, `scenarios/login.spec.ts`).
  The starter film, `scenarios/film.spec.ts`, is an intro card, the 3D
  scene `scenes/opening/` (blocks in the brand colour rising, with the
  product's name as its headline: `steps.scene({ name: "opening", headlines: true })`)
  and an outro card. `node tests/recording/.kit/cli.ts video film --render`
  writes `videos/film.mp4`.
- **Refused.** `--no-app` with `--base-url`. `--no-app` in a folder whose
  `recording.config.ts` has a `baseURL`, unless `--force`: setup keeps a
  project's own files, so without it the project would stay an app project.
  With `--force` the no-app files are written over the project's, and setup
  (which deletes nothing) names the sign-in files left to delete; the old
  login scenario fails once `steps/index.ts` no longer exports `login`.
- **What runs:** `test` (each scene's contract; a 3D scene's bundle is built
  and checked, no frames drawn), `rehearsal`, `video`, `render`, every
  `scene` command except `scene screens`, `narration` and `youtube`.
- **What needs the app** fails with "This project has no app
  (recording.config.ts has no baseURL): …" and what to do instead:
  `steps.open()` (even with an absolute URL; as the first step it fails
  before the recording starts), `explore`, `session` and `session --manual`
  (`session --clear` still works) and `scene screens` (put the pictures in
  `scenes/<name>/screens/`, or draw the screen in `scene.ts`). `session`
  refuses even when a login scenario is left from an app project
  (`setup --no-app --force` names it for you to delete). Whether
  `recording.config.ts` has a baseURL is read from its code (comments and
  string contents left out) and leans to "app": a `baseURL` anywhere, a
  spread at the top of the exported object, or an exported config built
  elsewhere counts as one. There is no
  start-up `localStorage` and no saved session: `REC_SESSION=1` is ignored.
  `doctor` prints `✓ No app: scenes and cards only` and does not ask for
  `.env.local` (it is optional: settings, an ElevenLabs key). In an app
  project, an `APP_BASE_URL` that is set but empty would make it a project
  with no app at run time: `doctor` marks it ✗.
- **Full-bleed.** A project with no app renders without the video's
  background and rounded frame: scenes fill the frame (as `scene render
  --bare`), and so do `scene preview` and `scene render`, so a preview looks
  like the render. Title cards look the same either way; captions stay
  where they are.
- **Headlines or captions.** A 3D scene's headline sits in the bottom safe
  area, where a landscape caption sits too: a film uses one or the other
  (headlines for a film with no voice-over), not both.
- **Project code.** `ProjectConfig.baseURL` is optional (`string |
  undefined`): a project helper that reads `project.baseURL` as a string
  needs a guard. Steps get the address from Playwright's `baseURL`, which is
  not set with no app.

### Updating the kit

Update the plugin (or replace the copied folder) and run `setup` again: it
builds the new runtime, relinks `.kit`, keeps the newest three runtimes and
every runtime another project's `.kit` still links to (listed in the
runtime's `.links.json`), and never overwrites the project's own files. After a fresh clone of a project,
`setup` restores the `.kit` link.

What changes for existing projects when they update to the version with
tab capture:

- **Video records a headless tab** (`REC_CAPTURE=tab`): the page is
  `REC_PAGE_SIZE` (1920×1080, drawn at `REC_SCALE` 1.5) instead of the
  screen's size, in tests too.
  Set `REC_CAPTURE=screen` to keep recording the screen.
- **Browser dialogs are accepted by default** in every mode (Playwright used
  to dismiss them when nothing listened). A test that relied on a dismissed
  `confirm()` sets `scenario({ dialogs: "dismiss" })` or
  `rec.onDialog({ accept: false })` before the action; a step that listens
  for dialogs itself (`page.on("dialog")`) still answers them itself.
- **`steps.scene`**: add `scene` to the `export { hold } from "../kit.ts"`
  line of `steps/index.ts` (new projects have it). Scenes are now added when
  rendering, not played during the take (`live: true` keeps playing them);
  a take recorded before this renders as it was.
- **Coming from 0.1.x:** since 0.2.0 every step factory takes `show` (the
  camera's focus). A project step that has its own `show` option no longer
  type-checks; rename it (e.g. `options: StepOptions & { browse?: string[] }`)
  or leave the kit's out (`Omit<StepOptions, "show"> & { show?: string[] }`).
- **Page size:** the default page is now 1920×1080 at 1.5 (a 2880×1620
  video); set `REC_PAGE_WIDTH` / `REC_SCALE` to match an old screen, e.g.
  `REC_PAGE_WIDTH=1800` and `REC_SCALE=1.68` (`doctor` prints the values
  from the newest screen recording).

Projects with no app made `ProjectConfig.baseURL` optional: project code
that reads `project.baseURL` as a string needs a guard now (see Projects
with no app).

## Project layout

```
tests/recording/
  recording.config.ts   app name, base URL (none with no app), locale, start-up localStorage, colour scheme, brand
  playwright.config.ts  definePlaywrightConfig(project), nothing else
  kit.ts                re-exports the kit (and Playwright types) from .kit
  .kit                  link to the kit's runtime, made by setup (gitignored)
  PROJECT.md            what scenarios need to know about the app
  AGENTS.md, CLAUDE.md  entry point for AI assistants
  helpers/              screen operations (selectors, the app's quirks)
  steps/                reusable steps that check their result
  scenarios/            <name>.md (text), <name>.spec.ts (test), <name>.narration.json
  .env.local            settings and secrets (gitignored); .env.example lists them
  .captures/            latest video recording per scenario (gitignored)
  .results/ videos/ narration/   output (gitignored)
```

`recording.config.ts`:

```ts
import { defineProject, loadProjectEnv } from "./.kit/core/project.ts";

loadProjectEnv(import.meta.dirname); // .env.local first

export default defineProject({
  dir: import.meta.dirname,
  name: "My App",
  baseURL: process.env.APP_BASE_URL ?? "http://localhost:3000",
  locale: "en-US", // scenarios find controls by labels in this locale
  localStorage: { theme: JSON.stringify("dark") }, // written before the first page load
  colorScheme: "dark",
  brand: { color: "#f97316", logo: "../../public/logo.svg" }, // logo relative to this folder
});
```

The CLI takes the recording folder from `--dir`, else `REC_PROJECT`, else
`tests/recording` under the working directory.

## Modes

| Mode      | Command                                      | What                                                                                    |
| --------- | -------------------------------------------- | --------------------------------------------------------------------------------------- |
| Video     | `node tests/recording/.kit/cli.ts video`     | Records the app's tab in a headless Chrome, then checks the take (`render --check`); `--render` (or `REC_RENDER=full`) renders `videos/<scenario>.mp4` right away. Any OS and CI |
| Rehearsal | `node tests/recording/.kit/cli.ts rehearsal` | The video's pace, headless and not recorded. Measures step lengths before the first video |
| Test      | `node tests/recording/.kit/cli.ts test`      | Headless, Playwright's own clicks, no pauses. Any OS and CI; HTML report in `.report/`  |

`REC_MODE` selects the mode (the CLI sets it). Scenarios, steps and
helpers are the same in all modes; only `rec` behaves differently.

Add a scenario name to run one: `node tests/recording/.kit/cli.ts test login`.

## Video

1. A headless Chrome runs the scenario with the page at a fixed size,
   `REC_PAGE_SIZE` (default 1920×1080; format `"vertical"`: 540×960), drawn
   at `REC_SCALE` (default 1.5, so 2880×1620 video pixels for the camera to
   zoom into; a vertical page gives 810×1440, `REC_SCALE=2` makes it
   1080×1920). A second tab, the kit's recorder (`core/recorder.html`, a local
   page), records the app's tab with Chrome's own tab capture at up to 30 fps
   (`.captures/<scenario>/capture/screen.mp4`, or `.webm`); nothing opens on
   screen and the real cursor is never in it. Tests and rehearsals use the
   same page sizes. With `REC_CAPTURE=screen` Chrome instead fills the
   screen's usable area (format `"vertical"`: its full height, as wide as
   makes the page 9:16) and ffmpeg records that area at screen resolution
   (`capture/screen.mkv`). A virtual cursor moves inside the page, and every click,
   keystroke, hover and navigation is logged (`capture/events.json`).
   Recording runs fast: viewer pauses and cursor rests are cut short, cursor
   moves run three times faster and typing at 40 ms per character, each
   logged with its natural length, which the renderer plays them at
   (`REC_RECORD_PACE=natural` records at the viewer's pace).
2. `video` ends with `render --check` (below): one picture per step and the
   narration fit, in seconds, so a take that needs redoing costs no render.
   It prints the render command; `video --render` (or `REC_RENDER=full`)
   renders right away. The renderer produces the MP4:
   - **Camera:** calm. Actions on the same page without a long pause form a
     scene, framed once and held. Clustered actions get a gentle zoom (at most
     1.5×); spread-out or short scenes stay full view. `rec.show(locator)`, or
     a step's `show: "<selector>"`, frames an element without touching it
     (what the step wants the viewer to see) tightly, filling the frame (at
     most 3×), until the next action. The camera gets there by a `pan`
     (default), `slide`, `fade`, `cube` or `cut`: `scenario({ showTransition })`,
     or `show: { target, transition }` on one step. Tuning:
     `defaultCameraOptions` in `scripts/video/timeline.ts`.
   - **Cursor:** a drawn arrow, a ripple in the brand colour on clicks.
   - **Look:** 1920×1080, dark background with a brand glow, rounded framed
     page with a shadow (a project with no app is full-bleed: see Projects
     with no app).
   - **Format (optional):** `scenario({ format })` picks the video's shape:
     - `"landscape"` (default): 1920×1080, for YouTube, websites, slides.
     - `"vertical"`: 1080×1920. The page itself is 9:16 in every mode
       (540×960; a narrow window with screen capture), so the app shows its
       mobile layout. For apps that have one.
     - `"vertical-crop"`: 1080×1920 from a desktop recording. The camera
       shows a 9:16 slice of the page and follows the action.
     - `"vertical-fit"`: 1080×1920 with the whole desktop recording across
       the middle; captions and cards in the space around it.

     Vertical videos go to `videos/<scenario>-vertical.mp4`, so a landscape
     render is kept. Captions sit above the bottom fifth, which Shorts and
     Reels cover with their own title and buttons. One landscape recording
     gives both: `REC_FORMAT=vertical-crop node tests/recording/.kit/cli.ts render <scenario>`.
   - **Captions (optional):** `scenario({ captions: true })` shows each step's
     message while it lasts.
   - **App sound (optional):** `scenario({ appAudio: { volume, duckTo } })`
     mixes the app's own sound (games, media) under the voice-over: `volume`
     0–1 (default 1), lowered to `duckTo` of it (default 0.3) while a voice
     clip plays, with 200 ms ramps. Tab capture always records the tab's
     sound (kept off the speakers while recording); only 1:1 stretches of the video play it,
     held frames are silent and every join fades over 100 ms. The recording
     runs at the viewer's pace (sound cannot be stretched) and loading waits
     fitted to narration are cut, never sped up. `REC_APP_AUDIO=0/1`
     overrides the scenario.
   - **Title cards (optional):** `scenario({ intro: { title, subtitle }, outro: { ... } })`
     adds an opening card (cross-fades into the recording) and a closing card
     (fades in over the last frame) with the brand logo. Defaults 3 s / 4 s.
   - **Blur (optional):** `scenario({ blur: ['[name="email"]'] })` blurs
     matching fields in every mode once they hold a value: empty fields stay
     readable, the blur starts with the first typed character and covers
     prefilled values on later screens.
   - **Cube transition (optional):** a step created with
     `transition: "cube"` (every step factory takes it) is replaced in the
     video by a 3D cube turning from the page as the step starts to the page
     as the next one starts. Meant for steps that only move elsewhere, such as
     opening another area while it loads. The step lasts at least 1.2 s in
     video and rehearsal; tests ignore it.
   - **Voice-over:** fitted to the steps here, not while recording (see
     Voice-over).
   - **Scenes (optional):** `steps.scene({ name, transition, back })` shows an
     animation the AI designed (`scenes/<name>/index.html`, the
     `runcast-scene` skill) like the app: same frame and captions, reached
     by `transition` and left by `back` (each `fade` (default), `slide`,
     `cube`, `cut` or `lift`; `back` defaults to `transition`), no cursor
     over it; in `vertical-crop` it is shown whole, fitted across the
     middle, not cropped. **Scenes are added when rendering:** the take
     only checks the scene's contract in a page the video never shows and
     leaves a placeholder of its length, taking no recording time.
     `render` records the scene on its own into `.captures/scene-<name>/`
     when that recording is missing, the scene's files changed (a hash of
     its folder) or the page size differs, and uses the scene's current
     length and beats; so after changing or swapping a scene you only
     render again. A scene that opens the video, or follows another scene,
     starts straight on it (less than 0.6 s of app between them is
     dropped). Rehearsal counts the scene's length without playing it.
     `scene({ name, live: true })` plays it on the stage tab during the
     take instead (the earlier behaviour); takes recorded that way render
     as before. The page keeps a small contract
     (`window.runcastScene = { duration, beats: [{ id, at }], start() }`,
     no autoplay with `?record`, deterministic, local files, brand from
     `--runcast-brand` / `--runcast-logo`). Each beat is a step
     `<step id>.<beat id>` for the voice-over; a longer voice holds the
     beat's last frame and the scene is never shortened. Test mode checks
     the contract. On its own: `node tests/recording/.kit/cli.ts scene preview <name>`
     (a draft and a contact sheet of the beats, `.captures/scene-<name>/check/sheet.png`)
     and `scene render <name> [--gif] [--bare]` (`videos/scene-<name>.mp4`, a
     960 px GIF; `--bare`: the scene alone, without the video's background
     and frame, for articles and websites; a page whose shape differs from
     the frame's is cropped to it, not stretched). Scene and stage pages cannot
     reach the network: the kit blocks every request they make. A scene
     with `seek(ms)` is a 3D scene, captured frame by frame (see 3D scenes).
3. Re-render without recording again: `node tests/recording/.kit/cli.ts render <scenario>`.
   Actions the camera does not show (a vertical crop too narrow for a
   scene) are printed as "Out of frame" and listed in `render-report.json`.
   - `--check`: no video. Each step's last frame, drawn as the video shows
     it, goes to `.captures/<scenario>/check/NN-<id>.png` and into one contact
     sheet, `check/sheet.png`, in seconds; the narration fit table is
     printed. Look here first.
   - `--draft`: half size, quick encode, to `videos/<name>.draft.mp4`.
   - `--steps 3-5` (or `--steps 4`): only those recorded steps, with their
     voice-over, no cards, to `videos/<name>.steps-3-5.mp4` (or the draft
     file with `--draft`).
   - Vertical videos keep their `-vertical` in these names:
     `videos/<name>-vertical.draft.mp4`, `videos/<name>-vertical.steps-3-5.mp4`.

While a tab is recorded you can go on using the computer: nothing of it
reaches the video. Screen capture is different: keep other windows off
Chrome and the mouse away from it; with several screens the window opens on
the main one, and `REC_SCREEN` picks the screen ffmpeg records.

## 3D scenes

A scene whose page offers `seek(ms)` is a 3D scene: built with three.js,
drawn by WebGL on the GPU and captured frame by frame, so every frame is
exact however long it takes to draw. In a scenario it is a scene like any
other (`steps.scene({ name })`), always added when rendering (`live: true`
is refused). `steps.scene({ name, headlines: true })` shows its headlines,
for a 3D film without voice-over; that is a separate capture,
`.captures/scene-<name>@headlines/`.

**Files** in `scenes/<name>/`:

| File                            | What                                                                                     |
| ------------------------------- | ---------------------------------------------------------------------------------------- |
| `index.html`                    | The page: `<script src="scene.bundle.js"></script>`                                      |
| `scene.ts`                      | The scene, with `defineScene3d` (below)                                                  |
| `assets/images/`                | Images shown in the world (a logo, photos, illustrations, surface textures), read with `imageTexture`; inlined into the bundle |
| `reference/`                    | Images the set is modelled after (an asset sheet, concept art, photos of a real place or product): a guide for shapes, proportions, colours and props, never drawn into the frame. Never inlined into the bundle, not part of the scene's hash (changing one records nothing again) |
| `screens/`                      | Pictures for monitors, read with `screenTexture`: captured from the app by `scene screens`, or supplied; inlined into the bundle |
| `set/`                          | A set built in Blender: `build.py` and `layout.json` (see Sets built in Blender). Not inlined |
| `assets/`, `fonts/`             | Other files the scene reads, inlined into the bundle; `scene assets` writes a Blender set's `set.glb`, `lightmaps.json` and `lightmaps/` here |
| `scene.bundle.js`               | Built by the kit from `scene.ts` before each check, still, capture or `scene screens`; gitignored (`*.bundle.js`) |

A set shared by several scenes lives in `worlds/<world>/` (`assets/`, and
`set/` and `reference/` as above). A scene names it with a string literal,
`world: "<world>"`, and reads its files as `world/assets/…` (images as
`world/assets/images/…`). The world's files are part of the scene's hash:
changing them records every scene that uses it again.

**The contract with `seek`.** `defineScene3d` sets
`window.runcastScene = { duration, beats, start, seek }`: `seek(ms)` draws
exactly the frame at `ms` and resolves when it is on screen; `start()` still
plays the scene for a person. Each frame is a function of its time alone:
no `Math.random`, `Date.now()` or `performance.now()` in `scene.ts` (use
`rng(seed)` from the context, or `mulberry32`), and no state kept from one
seek to the next. Every beat ends on a camera key with `hold: true`, so a
longer voice line can hold the beat's last frame; the contract check names
a beat that does not. Local files, no sound and the brand as for 2D scenes.
The page takes `?record` (the kit drives it), `?headlines`, `?ss=<n>`
(supersampling) and `?t=<ms>`: once a command has built the bundle,
`scenes/<name>/index.html?t=1500` in a browser shows that frame.

**The runtime.** A scene imports one module and never `three` itself
(three.js is `THREE` there):

```ts
import { block, daylight, defineScene3d, floor, lightLine } from "../../.kit/core/scene3d/index.ts";

defineScene3d({
  duration: 6000,
  beats: [
    { id: "order", at: 0 },
    { id: "shelf", at: 3000 },
  ],
  camera: [
    { t: 0, pos: [4, 2, 5], look: [0, 0.5, 0], fov: 40, hold: true },
    { t: 3000, pos: [1.6, 1.3, 2.6], look: [0, 0.4, 0], fov: 34, hold: true },
    { t: 6000, pos: [1.2, 1.1, 2.1], look: [0, 0.4, 0], fov: 32, hold: true },
  ],
  build({ scene, brand }) {
    daylight(scene);
    scene.add(floor({ size: 20 }));
    scene.add(block({ size: [1, 0.6, 0.8], color: brand.color, at: [0, 0.3, 0] }));
    scene.add(lightLine({ path: [[-3, 0.05, 1], [-1, 0.05, 0.6], [0, 0.05, 0.4]], color: brand.color, from: 500, to: 2500 }).object);
  },
  headlines: [{ from: 0, to: 2800, title: "A new order" }],
});
```

A complete scene in code alone, with a counter and its monitor (a drawn
order list), a shelf, a travelling order, tags and headlines, is in
`.kit/examples/scene-3d/order-journey/`: copy the folder to
`scenes/order-journey/` and run `scene check order-journey`.

| Export                                                         | What                                                                                   |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `defineScene3d({ duration, beats, camera, build, update?, headlines?, screens?, world?, background?, look? })` | Sets the contract; `build(ctx)` once before the first frame, `update(t, ctx)` on every frame; `screens` lists the app screens `scene screens` captures (below) |
| `THREE`                                                        | three.js                                                                               |
| `cameraAt`, `span`                                             | Camera keys `{ t, pos, look, fov, focus?, aperture?, hold? }` on a smooth path; `span(t, a, b)` eases from 0 to 1 between two times |
| `room`, `floor`, `block`, `desk`, `screen`, `rack`, `daylight` | A set in code and soft daylight                                                        |
| `glowPoints`, `braid`, `arc`, `lightLine`                      | Effects, each `{ object, update }` (add `object` to the scene). `glowPoints`, `braid` and `arc` take `show: [from, to]`; `lightLine` takes `from` and `to` |
| `tag`                                                          | A label in the scene, turned to the camera                                             |
| `screenTexture`, `drawnScreen`                                 | A picture for `screen({ texture })`: a file in `screens/`, or a canvas drawn from t (below) |
| `imageTexture`, `picture`                                      | A supplied image as a texture, and hung on a wall as a poster, sign or logo (below)    |
| `keepColours(mesh, alpha?)`                                    | Shows a mesh of your own in its texture's colours, as screens and pictures are (below) |
| `loadSet`, `parseSet`                                          | A set built in Blender: `await loadSet()` gives `{ root, anchors, nodes }` (below)      |
| `fileBytes`, `hasFile`, `imageBitmap`, `blobUrl`               | The bundled files: `fileBytes("assets/shelf.png")`, a world's as `world/assets/…`      |
| `mulberry32`                                                   | Seeded random numbers (also `rng(seed)` in the context)                                |
| `LAYER_SOLID`, `LAYER_GLASS`, `LAYER_FX`                       | Layers: solids (ambient occlusion, depth of field), glass, effects (bloom)             |

A font in `fonts/` is loaded under its file's base name:
`fonts/Display-Bold.woff2` is `font-family: "Display-Bold"`. `look`
tunes the finish (exposure, ambient occlusion, depth of field from the
camera keys, bloom, grain, vignette). Headlines (`{ from, to, title, sub? }`)
show with `?headlines`, inside the format's safe area.

**Screens.** A monitor shows a picture with `screen({ width, height,
texture })`, stretched to its face (give the face the picture's
proportions). The picture comes from one of three places:

- **The app**, captured by the kit. The scene lists the screens in its
  contract, and `scene screens <name>` records them into `screens/`:

  ```ts
  defineScene3d({
    // …
    screens: [
      { id: "orders", route: "/orders" },
      { id: "new-order", route: "/orders/new", size: { width: 1280, height: 800 }, clip: 4,
        steps: [{ fill: '[name="email"]', value: "ada@example.com" }, { click: 'button[type="submit"]' }] },
    ],
  });
  ```

  `id` is a word (letters, digits, `-`, `_`) and names the file; `route` is
  a path in the app starting with `/`, joined under the project's base URL
  (`//…` and `..` are refused); `size` is the page size in CSS pixels
  (default the project's page size; headless Chrome cannot make a window
  narrower than about 500 pixels); `steps` run in order before the capture:
  `{ click }` and `{ fill, value }` take a selector, `{ press }` a key,
  `{ wait }` milliseconds. Without `clip` the screen is a still,
  `screens/<id>.png`, at device scale 2, taken once the page has settled
  after the steps. With `clip` (seconds, up to 20) it is that many seconds
  of the page **after** the steps, recorded with tab capture and saved as
  `screens/<id>.webm` (VP9, 30 fps, no sound). A clip starts as soon as the
  steps are done (with none, once the page has loaded and settled), without
  waiting for the page to settle again, so it shows what the steps set off;
  end the steps with `{ wait }` to start it later.
- **A file you supply**: put `screens/<id>.png`, `.jpg`, `.webp`, `.webm`
  or `.mp4` in the scene's folder (for a project without an app, or a
  screen the kit cannot reach).
- **Drawn in the scene**: `drawnScreen({ width, height, draw(ctx, t) })` is
  a canvas of that many pixels, cleared and drawn again from t on every
  frame, for a screen that moves with the story (the example's order list).

`await screenTexture("orders")` in `build()` looks for `screens/orders.png`,
`.jpg`, `.webp`, `.webm` and `.mp4`, in that order (a still wins over a
clip), and fails with the file to add, or the `scene screens` command to
run, when there is none. A clip never plays: before every frame it is
seeked to the centre of its frame at scene time t, and holds its last frame
past its end, so frames stay the same on every run; its frame rate is
`screenTexture(id, { fps })`, default 30 (the browser cannot read it from
the file). Use `.webm` (VP9): an `.mp4` (H.264) plays only in Google
Chrome, not in Playwright's Chromium.

**Own colours.** Screens and pictures show the colours of their files:
they are left out of `look`'s exposure, grade and grain and of tone
mapping, so an app screen or a logo looks as it does in the app. What lies
over them (glass, effects, tags, a solid in front) and the glow of bloom
are finished as anywhere else, and a defocused screen's edge blurs like
its picture. For a screen mesh of your own (a monitor in a world's model,
say, given `map: await screenTexture("orders")`), `keepColours(mesh)` does
the same; `keepColours(mesh, texture)` keeps only the opaque parts of a
PNG.

**Images.** Two folders hold pictures, for different jobs:

- `assets/images/` (or `worlds/<world>/assets/images/`): images **shown in
  the world**, such as the project's logo on a wall, product or team
  photos, illustrations, or a wood, concrete or fabric texture. PNG, JPEG
  or WebP (PNG for transparency); SVG is refused, so export it as a PNG
  (2048 pixels wide is plenty). `await imageTexture("assets/images/logo.png")`
  in `build()` gives a texture for any material's `map`;
  `imageTexture(path, { repeat: [4, 2] })` tiles it across a surface, and
  `color: false` reads data such as a roughness map. `picture({ texture,
  width, at?, turn?, frame? })` hangs it as a poster, sign or logo: a plane
  `width` metres wide at the image's own proportions, transparent areas
  clear, with an optional thin frame. A picture is unlit: light and shadow
  do not change it, and it keeps its file's colours (above). Images are
  inlined into the bundle.
- `reference/` (or `worlds/<world>/reference/`): images the set is
  **modelled after**, never drawn into the frame. They guide the shapes,
  proportions, colours, materials and props of the set in code. They stay
  out of the bundle and the scene's hash.

**Sets built in Blender.** A set can also be modelled by a Python script
run in Blender, with its light baked: soft daylight, bounce light and
contact shadows that real-time light cannot give. Blender (4.2 or later) is
optional; without it, build the set in code with the parts above.

| File (in `scenes/<name>/` or `worlds/<world>/`) | What                                                                  |
| ----------------------------------------------- | --------------------------------------------------------------------- |
| `set/build.py`                                  | Defines `build(layout)`: models the set and returns its static groups |
| `set/layout.json`                               | Data `build` reads (sizes, time of day, seeds); optional, default `{}` |
| `assets/set.glb`                                | The set, written by `scene assets`                                    |
| `assets/lightmaps.json`, `assets/lightmaps/`    | Its baked light: one PNG per static group                             |

`build(layout)` models the set with the kit's helpers (`blender/common.py`:
`box`, `cylinder`, `plane`, `mat`, `empty`, `join`; `blender/bake.py`:
`add_sky`, `add_sun`) in the runtime's coordinates (metres, +Y up, the front
toward +Z), and returns a list of static groups: each is one mesh made with
`join(name, objects)` and gets one lightmap (`obj["lightmap_size"] = 2048`
sets its size; default about 48 texels per metre). A mesh in a group keeps
one UV map; one with two or more is refused (the lightmap becomes its
second). `empty("anchor_<name>", at)` marks a point the scene reads by name.
`add_sky(time)` lights the set from every side (`morning`, `noon`,
`afternoon`, `evening`, `overcast` or `night`); `add_sun(direction, energy,
angle=1.5)` adds direct light and shadows along `direction`, softer with a
larger `angle` in degrees. Only when the build adds no sky and no light at
all does the bake use an afternoon sky and a default sun (a build with just
a sun gets no sky light; one with just a sky gets no sun). Neither is exported: the light lives in the lightmaps.

```python
from bake import add_sky, add_sun
from common import box, empty, join, mat, plane

def build(layout):
    add_sky("afternoon")
    add_sun((1, -0.7, 0.25), 4.5)
    floor = plane("floor", 8, 6, (0, 0, 0), mat("floor", "#c4b29a"), facing="+Y")
    counter = box("counter", (2.6, 1.0, 0.7), (-1.7, 0, 0.7), mat("wood", "#a27a55"), bevel=0.01)
    empty("anchor_counter", (-1.25, 1.0, 0.7))
    return [join("static_shop", [floor, counter])]
```

The kit's helper folder comes first on Blender's module path: a set
folder's own `common.py`, `bake.py` or `export.py` is never imported (give
your own modules other names).

`scene assets <name>` runs your Blender headless (`--factory-startup`: your
preferences and add-ons are not loaded) on `scenes/<name>/set/`, or
`worlds/<name>/set/` (`--world` when a scene and a world share the name),
and writes `assets/`. It bakes each group with Cycles on the GPU when there
is one (96 samples): minutes, about 2 for the `shop-floor` example on an
Apple M1 Pro, and longer on a CPU or for a bigger set. `--no-bake` takes
seconds to check shapes and anchors, but writes no lightmaps and removes
the last bake's (the new build's UVs may not fit them; it prints a `BUILD`
line when it does): the light is
not final until you bake (a scene that adds no lights shows the set almost
black). Blender is found through `BLENDER` (in `.env.local`; when
set, nothing else is tried), `blender` on `PATH`, then where it installs
(`/Applications/Blender.app` on macOS, `C:\Program Files\Blender
Foundation\Blender <version>` on Windows, `/snap/bin`, `/usr/bin` or
`/opt/blender` on Linux); `doctor` shows which. Runcast never downloads it.
`BLENDER` must name the program itself (`blender.exe` on Windows, not a
`.cmd` or `.bat` file, which cannot start without a shell).
Commit `assets/` with the scene if you wish, so the scene renders where
Blender is not installed; the scene is recorded again when its files
change.

In `scene.ts`, `await loadSet()` in `build()` reads the scene's `assets/`
(a world's when the scene names one; `loadSet("scene")` for its own) and
gives `root` (add it to the scene), `anchors` (each `anchor_<name>` as a
point, `anchors.counter`) and `nodes` (every object by its Blender name).
The baked light is in the set's materials, so a baked set needs no lights:
lights you add light it a second time. Light what moves with an environment
map instead, the baked set itself seen from the middle of the room
(`new THREE.PMREMGenerator(renderer).fromScene(scene, 0, 0.1, 30, { position })`):
baked surfaces take almost none of it. Nothing that moves casts a shadow on
a baked set; lay a soft dark disc under it (the example does). A monitor
modelled in the set shows a screen when you give its face's mesh (from
`nodes`) `map: await screenTexture("orders")` and `keepColours(mesh)`. The
set must be one glTF Binary (`.glb`) with its buffers and textures inside
(one that needs an outside file is refused) and without compression: Draco,
KTX2 and meshopt are not supported, so export without them (the kit's export
uses none).

`.kit/examples/scene-3d/shop-floor/` is a complete example: a shop with a
counter, shelves and a doorway to a back room, lit by an afternoon sky and a
sun through its window, and a parcel (in code) that crosses it from the
counter to a shelf. It comes without `assets/`: copy the folder to
`scenes/shop-floor/`, run `scene assets shop-floor`, then
`scene check shop-floor`.

**Commands** (on a 2D scene, `check` and `still` say it is one and stop):

```bash
node tests/recording/.kit/cli.ts scene screens orders          # capture the app screens the scene lists into screens/
node tests/recording/.kit/cli.ts scene assets orders           # build and bake its Blender set into assets/ (minutes)
node tests/recording/.kit/cli.ts scene check orders            # the same frame three times, time per frame
node tests/recording/.kit/cli.ts scene still orders --at 1500  # one frame: .captures/scene-orders/still-1500.png
node tests/recording/.kit/cli.ts scene preview orders          # draft capture, beats sheet, draft MP4
node tests/recording/.kit/cli.ts scene render orders           # full quality: videos/scene-orders.mp4
```

- `scene screens <name> [--only a,b]` opens the running app at the base
  URL in headless Chrome, signed in from the saved session (`session`) when
  there is one, and captures the screens the scene lists (or only those
  named) into `screens/`. It opens only the listed routes, under the base
  URL, and stops when a page or a step lands outside the app (on another
  origin, or on the sign-in page: save the session first); the request may
  already have been sent by then. A window a step opens (a link to a new
  tab) is closed at once, with a line saying so: the screen is captured
  from the route's page. The pages load what they normally load. A screen
  with a key it does not take (`clips: 4`) fails the contract check.
  A captured id's other files in `screens/` (`<id>.png`, `.jpg`, `.webp`,
  `.webm`, `.mp4`) are removed, so the new capture is the one shown; each
  is printed. Screens captured before a failing one stay. Only this command
  opens the app for a scene: a scene does not change when the app does
  until you capture again (a new capture changes the scene's files, so its
  next render records it again). Commit `screens/` with the scene if you wish;
  the pictures show what the app showed (nothing is blurred).
- `scene check <name>` draws the frame in the middle of the longest beat
  three times, with other frames between, and fails unless all three are
  identical (`state leaks between frames: …`, then how the draws differ:
  how many pixels, by how much, and where). It prints the renderer, the
  time per frame and how long a render takes: run it first.
- `scene still <name> --at <ms>`: one full-quality frame, for when a
  browser cannot open the page at `?t=<ms>`. The scene's next capture
  replaces its folder, stills included.
- `scene preview <name>`: a draft capture (half the size and frame rate,
  1x supersampling), then the beats sheet and the draft MP4 as for 2D. The
  draft replaces a full-quality capture, so the next `scene render` or
  video render records the scene at full quality again (minutes).
- `scene render <name> [--gif] [--bare]`: full quality, captured again only
  when the scene, its world, the page size, frame scale, supersampling,
  frame rate, headline setting or the kit's runtime changed.
- `--headlines` (preview, render, still): the scene with its headlines, as
  `<name>@headlines` (`.captures/scene-<name>@headlines/`,
  `videos/scene-<name>@headlines.mp4`).
- `--allow-software`: lets WebGL run in software for this run (see GPU).
- `<name>` comes right after the command and is the scene's folder name in
  `scenes/` (or the world's in `worlds/`). A path (`/`, `\`, a name
  starting with `.`) or a flag in its place is refused.

**Frames.** Every frame is drawn at the video's output size (1920×1080,
vertical 1080×1920), whatever the page size: the device scale is set to
reach it (`REC_FRAME_SCALE` overrides it), with 2x supersampling inside
WebGL (`REC_FRAME_SS`; a draft uses 1x). The frame rate is the video's,
`REC_VIDEO_FPS` (default 30); a 3D film looks smoother with
`REC_VIDEO_FPS=60`. Each frame is screenshotted in headless Chrome and
piped to ffmpeg (a near-lossless `capture/screen.mp4`); nothing on your
screen is recorded.

**GPU.** WebGL runs on the GPU (Metal on macOS, Direct3D 11 on Windows,
Vulkan on Linux), and every capture prints the renderer (`WebGL: …`). A
software renderer (SwiftShader, llvmpipe) fails the capture unless
`--allow-software` or `REC_ALLOW_SOFTWARE=1` is given; it works, far more
slowly. With software allowed, a Chrome whose GPU flags give no WebGL 2 at
all (no GPU or no driver: a virtual machine, WSL, CI) is started once more
with SwiftShader. On an Apple M1 Pro a 1080p frame takes about 0.5 s at 2x
supersampling (about 350 ms at 1x), so a 20 s scene at 60 fps (1200 frames)
renders in about 10 minutes. `scene check` prints the estimate for the
scene and computer at hand. `node .kit/scripts/gpu.ts [--allow-software]`
prints the renderer a capture would get.

**A frame that does not draw fails the capture.** The first frame may take
up to 5 minutes (it also builds the set and compiles the shaders), every
other frame up to 2 minutes; past that the capture stops with the frame's
number and time (`Frame 412 of 601 (13700 ms) did not draw within 120 s`),
instead of waiting forever. That happens when the GPU stops answering
(the computer slept during a long render, the GPU driver restarted) or a
texture or clip never loads: run it again, with the computer kept awake. A
GPU reset during a capture (WebGL context lost) and a crashed page fail it
the same way, so no blank frames are written. A screen clip must load, and
show each frame, within 30 s.

## Starting from a step

Steps are numbered. `REC_FROM` / `REC_TO` (number or id) record only part of
a scenario; earlier steps run quickly and silently before the recording:

```bash
REC_FROM=7 node tests/recording/.kit/cli.ts video demo
REC_FROM=8 REC_TO=8 node tests/recording/.kit/cli.ts test demo   # try one step
```

A step in the middle can stay out of the video: `offCamera: true` (every step
factory takes it) runs it fast and silently, as before `REC_FROM`, and cuts
its time out; the video goes on with the next step after a short cross-fade.
For long waits and repeated work. Tests run it as usual.

Each step's time and message go to `steps.json`: in video mode next to the
recording, `.captures/<scenario>/`, which Playwright leaves alone (it empties
`.results/` on every run), so a recording stays until that scenario is
recorded again; rehearsals write `.results/<test>/steps.json`.

## Voice-over

A narration file next to the scenario, `scenarios/<name>.narration.json`, has
one text segment per recorded step (example:
`skills/runcast-plan/narration.example.json` in the runtime). It never changes
the recording: the renderer fits it, so a changed text needs new audio and a
new render, never a new recording. Each segment starts with its step; a voice
longer than its step (plus `gapMs`) holds the step's last frame; a step longer
than its voice loses time from its loading waits (each keeps at least 0.6 s,
sped up at most 4×, beyond that its middle is cut with a cross-fade), and what
is left is silence. Pauses, cursor moves and typing are never shortened.
`scenario({ compressWaits: false })` keeps real waiting time
(`REC_COMPRESS_WAITS=0/1` overrides it when rendering). The AI writes the text
to fit each step's word budget.

Every clip fades in (10 ms) and out (30 ms), so none starts or stops on a
click. Given the next segment as context, ElevenLabs sometimes starts saying
it at the end of a clip: after a pause, a cut-off piece of the next word. The
render plays such a clip only up to 80 ms after its speech, and
`narration measure` / `generate` store that length as `durationMs`.

1. Steps' own lengths (writes to the backend): record once,
   `node tests/recording/.kit/cli.ts video <name>`, or, before any video,
   `node tests/recording/.kit/cli.ts rehearsal <name>`.
2. Fit report and word budgets: `node tests/recording/.kit/cli.ts narration plan <name>`
   (from the newest video, else the newest rehearsal).
3. Audio, one of:
   - **By command:** `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID` in
     `.env.local`, then `node tests/recording/.kit/cli.ts narration generate <name>` (only changed
     segments; `--force` all, `--only=<step>` one).
   - **By hand:** save each segment as `narration/<name>/<NN>-<step id>.mp3`,
     then `node tests/recording/.kit/cli.ts narration measure <name>`.
   - **Single take** (voices the API cannot use, e.g. library voices on a free
     plan): `node tests/recording/.kit/cli.ts narration script <name>` writes
     `narration/<name>/full-text.txt`; generate it in the ElevenLabs web app
     with **Eleven Multilingual v2**, save `narration/<name>/full.mp3`, then
     `node tests/recording/.kit/cli.ts narration split <name>`.
4. Each audio command prints the voice's measured speaking rate; put it in
   the file's `wordsPerMinute` if it differs, so later budgets fit.
5. Check: `node tests/recording/.kit/cli.ts render <name> --check`. It
   prints a fit table per step (natural length, voice, frame held, wait
   shortened, silence left), also in `.captures/<name>/render-report.json`,
   and draws each step's last frame into `check/sheet.png`. Lengthen
   segments with long silence, shorten ones that hold a frame for long, then
   `render <name>` for the video.

Segments with step `intro` / `outro` are spoken over the title cards.

## Publishing to YouTube

Ask your AI assistant to upload a video (the `runcast-publish` skill): it
guides the one-time Google Cloud setup and drafts the metadata. By hand:

1. In Google Cloud: a project, **YouTube Data API v3** enabled, an OAuth
   consent screen (External; your account as a test user), and an OAuth
   client of type **Desktop app**. Save its JSON as
   `<recording folder>/.youtube/client_secret.json` (gitignored).
2. `node tests/recording/.kit/cli.ts youtube auth`: sign in in the browser once; the refresh token
   goes to `.youtube/token.json`. Apps left in Testing status must sign in
   again every 7 days.
3. Write `scenarios/<name>.youtube.json`:

   ```json
   {
     "title": "Create your first order in Example App",
     "description": "How to add a customer and place an order.",
     "tags": ["orders", "tutorial"],
     "categoryId": "28",
     "privacyStatus": "unlisted",
     "madeForKids": false,
     "language": "en",
     "thumbnailAt": 1.5
   }
   ```

4. `node tests/recording/.kit/cli.ts youtube upload <name>` uploads `videos/<name>.mp4` (else
   `videos/<name>-vertical.mp4`, or `video` in the file; a vertical video of
   at most 3 minutes becomes a Short), prints the link and stores it in the file as `result`. A
   second upload of the same scenario needs `--force`.

`node tests/recording/.kit/cli.ts youtube check` shows what is missing. YouTube allows about 100
uploads per day per Google Cloud project.

## Exploring a site (`explore`)

For an app whose code is not at hand (a customer's or partner's site), or to
see the rendered labels of your own. `explore` opens pages in a headless
Chrome with the project's settings (base URL, locale, colour scheme, seeded
`localStorage`, the saved session with `REC_SESSION=1`) and writes what it
finds to `.explore/`:

```bash
node tests/recording/.kit/cli.ts explore /customers/new      # one page
node tests/recording/.kit/cli.ts explore --crawl --mobile    # from /, two links deep, max 30 pages
node tests/recording/.kit/cli.ts explore /orders --crawl=1 --max 10   # one link deep from /orders
node tests/recording/.kit/cli.ts explore --headed            # you browse; every page you reach is taken
```

- **Read-only.** It only opens URLs: no clicks, typing or form submits. A
  crawl follows same-origin links inside the base URL and skips links that
  look like actions (`logout`, `delete`, `remove`, ...; add your own with
  `--skip <text>`, repeatable: a link whose address or text contains it,
  case ignored), downloads and `mailto:`/`tel:`; each skipped link is
  listed (a link inside displayed data without its address, once per kind). A page that lands on another origin or shows a password field is
  reported as a sign-in page and not followed. Pages whose network or DOM
  never settles (polling, streams) are taken after 10 s + 5 s and marked.
- **Per page** (`.explore/pages/<page>/`): `page.json` (controls with role,
  accessible name, label, `name`, type, required, limits, `<select>`
  options and test hooks; links by landmark; headings; localStorage,
  sessionStorage and cookie *names*; brand colours and logo; same-origin
  frames; ids a framework makes up, like `:r1:` or `mat-input-12`, are left
  out), `aria.yml` (the accessibility tree), `screenshot.png` and, with
  `--mobile`, `mobile.png` and a 540×960 overflow check. `.explore/summary.md`
  is the overview. Record ids in URLs become `:id` and query values `:v`,
  so a list of 500 records is one page.
- **Redaction.** No control value, storage value or cookie value is written.
  Displayed data is shown as `…`: table cells and data rows, repeated list
  items in `main`, definitions, custom listbox options, and the title and
  main heading of a record's page (`/customers/:id`). Column headers, menus,
  buttons, labels and `<select>` options stay. **Screenshots are not
  redacted**; `.explore/` is gitignored.
- **Runs.** Each run is kept in `.explore/runs/<time>/` (the last ten), with
  `run.json` (paths, settings, kit version); `.explore/pages/` holds the
  newest snapshot of every page explored, so a one-page run does not hide
  the rest. A page that answers 404 or 410 leaves it (its run keeps it);
  `--forget <path>` drops a page by hand.
- **Baseline and changes.** `explore --accept`, on its own after you have
  reviewed a run or its diff, writes the newest run's structure (pages,
  headings, menus, controls, test hooks; no data, values or screenshots) to
  `explore/site.json`, which you commit.
  `explore --diff` explores the baseline's pages again (or the paths given)
  and writes `.explore/diff.md`: pages added, gone or redirecting, controls
  added, removed or changed, test hooks removed, headings and menu links
  changed. Pages a run did not reach are "not checked", not "gone", unless
  it crawled from the same start.

## Saved sessions (`session`)

For sign-ins a scenario cannot do (SSO, two-factor, a captcha), and for
`explore` behind a sign-in:

```bash
node tests/recording/.kit/cli.ts session            # runs the login scenario, saves its session
node tests/recording/.kit/cli.ts session --manual   # a Chrome window opens: sign in, close it
node tests/recording/.kit/cli.ts session --clear
```

The session (cookies, localStorage, IndexedDB and sessionStorage) is saved to
`.auth/session.json` (owner-only, gitignored): a credential, never printed.
The sign-in page is learnt while saving. With `REC_SESSION=1` in
`.env.local`, every scenario and `explore` start from it (the project's
seeded `localStorage` wins); the `session` command itself always signs in.
Scenarios of such projects start with `steps.open({ path })` instead of
`steps.login()`; a project without a login scenario starts from
`templates/session/start.spec.ts`. When a run lands on the sign-in page it
stops with "the saved session has expired": save it again. A project with
no app has nothing to sign in to: `session` refuses to run there (except
`--clear`).

## Writing scenarios

Code has three layers; each job is written once:

| Layer    | Where                      | What                                                           |
| -------- | -------------------------- | -------------------------------------------------------------- |
| Scenario | `scenarios/<name>.spec.ts` | The order of steps and scenario-specific values. No other code |
| Step     | `steps/`                   | Reusable unit of work; checks its result                       |
| Helper   | `helpers/`                 | One screen operation; selectors live here                      |

```ts
import { scenario, test } from "../kit.ts";
import * as steps from "../steps/index.ts";

test(
  "demo: new customer",
  scenario({
    require: ["APP_USERNAME", "APP_PASSWORD"],
    steps: [
      steps.login({ note: "Sign in" }),
      steps.createCustomer({
        name: "Northwind Traders",
        email: "orders@northwind.example",
        note: "A new customer",
      }),
      steps.hold(),
    ],
  }),
);
```

Steps and helpers move through `rec`, never `page.click`:

- `rec.click`, `rec.hover`, `rec.doubleClick`, `rec.rightClick`,
  `rec.drag(from, to)`: the cursor travels there; the camera sees it.
- `spot(locator, x, y)`: a point inside an element (0–1), e.g. on a canvas.
- `rec.type`: clicks the field and types; `rec.typeSecret` for passwords,
  tokens and other secrets: set in the page (not through Playwright's
  keyboard, whose actions traces record), blurred on screen, and kept out
  of failure reports (`error-context.md`, traces). Secrets come from
  `.env.local`, never from the scenario's text.
- `rec.select(locator, label)`, `rec.pickDate(locator, "YYYY-MM-DD")`: a native
  select or date input (`datetime-local` takes `"YYYY-MM-DDTHH:MM"`; time,
  month and week inputs are refused with a message). The browser draws their lists outside the page, so
  in video and rehearsal the kit draws its own under the field (a list, a
  month grid; `core/native-ui.ts`) and the cursor clicks the entry; the
  value is set with Playwright. Test mode sets it directly. Never click a
  native select.
- `rec.chooseFiles(trigger, ["fixtures/orders.csv"], { transition })`: an
  upload through the app's file chooser. The click on `trigger` opens it; in
  video and rehearsal the **stage** (a second recorded tab of the same size)
  shows a file manager with the files, the cursor picks them and clicks
  Open, and the video goes back to the app (`transition`: `fade` default,
  `slide`, `cube`, `cut`, `lift`). Test mode sets the files directly.
- `rec.dropFiles(zone, ["fixtures/orders.csv"], { transition })`: a drag and
  drop from the desktop. The cursor grabs the files in the stage's file
  manager; the video draws their icon at the cursor while it carries them
  to the zone and goes back to the app with `transition` (default `lift`: the
  file manager shrinks and fades back, like a window going behind). The zone
  gets `dragenter`, `dragover` on the way and a `drop` with real `File`s.
  Test mode sends the three events. Relative paths are from the recording
  folder. With screen capture there is no stage: `chooseFiles` shows the
  click and sets the files, `dropFiles` carries the files from where the
  cursor is (no file manager, no icon).
- `rec.onStage(async (stage, mouse) => { ... }, transition)`: anything else
  the app's tab cannot show, played on the stage with its own cursor.
- `rec.onDialog({ accept, text })`: how a dialog opened by the next `rec`
  action is answered (it lapses, with a warning, if that action opens none);
  otherwise `scenario({ dialogs: "accept" | "dismiss" })` (default accept).
  A step that listens for dialogs itself (`page.once("dialog", ...)`) answers
  them itself, and the video draws its answer.
  The video holds the frame 1.5 s and draws the dialog (message, buttons)
  with the cursor clicking the answer; dialogs off camera add nothing.
- `scenario({ permissions })`: decided before the first page load, so a test
  never waits on a prompt: `["geolocation", ...]` allows them (Playwright's
  names), `{ geolocation: "allow", notifications: "block" }` picks each
  answer; a blocked request fails as Chrome fails it (location error 1,
  `"denied"`, `NotAllowedError`, `permissions.query` says `denied`). The
  kit wraps the APIs that make Chrome ask (geolocation, Notification,
  getUserMedia, clipboard reads; `core/permissions.ts`): the first request
  per permission and origin holds the frame 1.5 s on camera and the video
  draws Chrome's prompt ("<host> wants to", "Know your location", Allow
  while visiting the site / Allow this time / Never allow, or Block /
  Allow) with the cursor pressing the answer. Permissions the scenario does
  not name are left to the browser. Location needs a secure page
  (https or localhost), as in Chrome.
- `rec.download(target, { open, timeoutMs })`: clicks `target`, waits for
  the download (15 s) and returns the saved file's path, so the test can
  check what is in it: `.captures/<scenario>/downloads/` with the take, else
  the test's output folder (`.results/`, emptied by Playwright each run).
  On camera the video shows Chrome's download bubble at the top right (file
  icon, name, size, "Done", a tick) for about 3 s, while it goes on.
  `open: true` (or `{ ms }`, default 3000) then shows the file on the stage
  with `lift` both ways (`core/stage/file.html`): CSV/TSV as a table, text
  and JSON (pretty-printed) as text, images, PDF in Chrome's viewer, other
  files as their icon, name and size. Screen capture has no stage and skips
  `open` with a warning; test mode ignores it.
- `rec.pause(ms)`: time for the viewer to read (skipped in tests). Video
  mode records it short and holds the last frame; if the page still changes
  then (an animation, a video, a canvas) the pause is recorded in real time
  and a warning names the step. It compares two page screenshots taken at
  device pixels: one scaled to CSS pixels (`page.screenshot({ scale: "css" })`,
  `toHaveScreenshot`) makes Chrome redraw the tab at a device scale above 1,
  and tab capture records a blank grey frame of it (a white blink in a dark
  video), so scenarios take none of those during a video take.
- `rec.watch(ms)` (or `rec.pause(ms, { live: true })`): a pause while
  something moves on the page, always recorded in real time.
- `rec.show(locator, { ms, transition })`: points the camera at an element
  without touching it, until the next action (checks it is visible in tests).

Before every one of these, in every mode, `rec` scrolls the target into view
and checks that it can be shown: inside the visible page, not covered by
another element (a toast, a dialog, a sticky header), not animating in and
not moving. It waits up to 5 s for that, then fails the step naming the
problem ("covered by div.toast"), so a test run catches what would spoil the
video. Tests and rehearsals run at the video's page size (`REC_PAGE_SIZE`,
default 1920×1080; with screen capture, the newest landscape recording's,
printed at the start), so the app lays out as it will on camera.

The full rules are in the `runcast-scenario` skill (`skills/runcast-scenario/SKILL.md` in the runtime).

## Settings (`.env.local`)

| Setting                                     | Default            | What                                                           |
| ------------------------------------------- | ------------------ | -------------------------------------------------------------- |
| `REC_MODE`                                  | `test`             | `video`, `rehearsal` or `test` (the CLI commands set it)       |
| `REC_PROJECT`                               | `tests/recording`  | The recording folder, when `--dir` is not given                |
| `REC_KIT_HOME`                              | `~/.cache/runcast` | Where setup builds the kit's runtime                           |
| `REC_FROM`, `REC_TO`                        | first, last        | Recording starts / ends at this step (number or id)            |
| `REC_NARRATION`                             | `1`                | `0` ignores the narration file (warnings and render)           |
| `REC_RECORD_PACE`                           | `fast`             | Video: `fast` records pauses, rests and cursor moves short and the render restores their pace; `natural` records at the viewer's pace |
| `REC_COMPRESS_WAITS`                        | scenario           | `1` / `0`: shorten loading waits to fit narration when rendering (scenario `compressWaits`, default on) |
| `REC_CAPTIONS`                              | scenario           | `1` / `0` turns captions on / off when rendering               |
| `REC_APP_AUDIO`                             | scenario           | `1` / `0`: the app's own sound in the video on / off (scenario `appAudio`; tab capture) |
| `REC_FORMAT`                                | scenario           | Overrides the scenario's video format (recording and rendering) |
| `REC_END_HOLD_MS`                           | `2000`             | How long the last frame stays (video, rehearsal)               |
| `REC_AIM_MS`                                | `400`              | Cursor rest on a target before clicking (video, rehearsal)     |
| `REC_CAPTURE`                               | `tab`              | Video: `tab` records the app's tab in a headless Chrome; `screen` records a visible window with ffmpeg (for real OS dialogs) |
| `REC_PAGE_SIZE`                             | `1920x1080`        | Landscape page size in CSS pixels, in every mode (vertical: 540x960). Screen capture: tests take the newest landscape recording's |
| `REC_PAGE_WIDTH`                            | —                  | Instead of `REC_PAGE_SIZE`: that width at 16:9                  |
| `REC_SCALE`                                 | `1.5`              | Tab capture: video pixels per CSS pixel, 1 to 3 (1.5: 2880x1620 for 1920x1080; 2 for sharp vertical videos) |
| `REC_VIDEO_FPS`, `REC_SCREEN`               | `30`, auto         | Output frame rate (and a 3D scene's capture rate: `60` for a 3D film); screen capture: ffmpeg's screen index (macOS; Windows `ddagrab`: `0` = main screen) |
| `REC_FRAME_SCALE`                           | output size        | 3D scenes: device scale of the frames (default: the scale that makes them 1920x1080, vertical 1080x1920; halved for a draft) |
| `REC_FRAME_SS`                              | `2`                | 3D scenes: WebGL supersampling (a draft uses `1`)              |
| `REC_ALLOW_SOFTWARE`                        | —                  | `1`: 3D scenes may render with software WebGL, slowly (as `--allow-software`) |
| `REC_WIN_GRABBER`                           | auto               | Screen capture on Windows: `ddagrab` or `gdigrab`; auto tries `ddagrab` first |
| `REC_CAPTURE_OFFSET`                        | `0,0`              | Screen capture: moves the recorded area by `x,y` screen pixels, when a window frame shifts the page |
| `REC_CHANNEL`                               | `chrome`           | Browser: `chrome` (Google Chrome) or `chromium` (Playwright's) |
| `REC_SESSION`                               | —                  | `1`: every scenario and `explore` start from the saved session (`.auth/session.json`); ignored with no app |
| `REC_XVFB_SIZE`                             | `1920x1080`        | Screen capture on Linux without a screen: the Xvfb page area, in CSS pixels |
| `REC_XVFB_SCALE`                            | `1`                | Screen capture on Linux without a screen: `2` draws the page at 2x, like Retina |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | —                  | For `node tests/recording/.kit/cli.ts narration generate`      |

The project adds its own (account, base URL, scenario values).

## Self-test on Linux

`test/linux/` checks the kit on Linux in a container: a sample app, a fresh
install from the templates, a narration split with ffmpeg, test mode, then
video mode twice, recording a headless tab and recording the screen on Xvfb,
with captions, blur, title cards, a `show`, an off-camera step and a cube
transition. From the
Runcast repository root:

```bash
docker build -f plugins/runcast/skills/runcast-setup/kit/test/linux/Dockerfile -t runcast-linux plugins/runcast
docker run --rm -v "$PWD/kit-linux-out:/out" runcast-linux
```

It ends with "Linux self-test passed"; each video with three of its frames
(`screen/`, `tab/`) and the captures land in `kit-linux-out/`. The same script runs outside a container:
`APP_DIR=<empty folder> PLUGIN_DIR=<plugin folder> OUT=<folder> bash <plugin folder>/skills/runcast-setup/kit/test/linux/run.sh`.

## Limits

- Tab capture needs Google Chrome (or Chromium) with tab capture by title
  (`--auto-select-tab-capture-source-by-title`); if a Chrome update drops
  it, `REC_CAPTURE=screen` still records. It cannot record popups or new
  tabs the app opens, nor real OS dialogs. Heavy WebGL pages can lose frames
  in headless Chrome's software rendering.
- Screen capture runs on macOS (ffmpeg avfoundation), Linux (ffmpeg x11grab,
  Xvfb when there is no screen) and Windows 10/11 (ffmpeg ddagrab or
  gdigrab, main screen only). Windows support is new and checked in CI with
  test and rehearsal runs; a CI video run is a smoke test only. On Linux the
  Xvfb display records at 1x by default. `REC_XVFB_SCALE=2` gives Retina-sharp
  text (same layout, four times the pixels); on a 4-CPU VM it delivered about
  29 instead of 30 frames per second (the drawn cursor stays smooth, page
  content can stutter briefly), and rendering takes longer.
- Screen capture: Chrome opens on the main screen at 100% zoom. Format
  `"vertical"` records a window as tall as the screen: about 560×990
  CSS pixels on a laptop. A Retina or 4K screen gives a sharp 1080×1920
  video; a 1x screen is upscaled about two times. On Linux without a screen use
  `REC_XVFB_SCALE=2`.
