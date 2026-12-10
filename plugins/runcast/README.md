# Runcast

Runcast turns a walk-through of your web app into a **finished demo video**,
and the same walk-through runs as an **automated end-to-end test**.

Describe the video you want to your AI assistant. It plans the video with you,
then writes a short Playwright scenario that drives a real Chrome browser
through your app. Runcast records the app's tab in a hidden browser (you keep
using your computer meanwhile), adds a smooth cursor and a calm, zooming
camera, and renders an MP4: landscape, or vertical for YouTube Shorts
and Instagram Reels. You can add captions, title cards, blurred
private fields, cube transitions between steps, animated scenes your assistant
designs (flat, or 3D scenes the camera moves through), the app's own sound
and a voice-over, and upload the result to YouTube. A product with no web
app to record gets a film of 3D scenes and title cards instead. You don't
edit video, use a screen recorder or click through the app yourself.

## Skills

| Skill              | What it does                                                                                                |
| ------------------ | ----------------------------------------------------------------------------------------------------------- |
| `runcast-setup`    | Adds Runcast to a project: studies the app, writes the login helper, a first scenario and `PROJECT.md`      |
| `runcast-plan`     | Interviews you about a new video (goal, audience, format, flow, captions, voice-over) and writes the plan   |
| `runcast-scenario` | Writes or fixes a scenario that runs as a fast test or is recorded as a video                               |
| `runcast-scene`    | Designs an animated scene (a concept, an architecture) for a video, previews it and changes it until you approve it |
| `runcast-scene-3d` | Designs a 3D scene (a place the camera moves through, built in code or in Blender, with the app's screens on its monitors) for a video or a film with no app, checks it with stills and a preview, and renders it after you approve it |
| `runcast-publish`  | Walks you through the one-time Google setup and uploads a rendered video to YouTube, after you approve it  |

Try: *"Set up Runcast for this app"*, then *"Plan a 60-second demo of creating
an order"*.

## Requirements

- Node 22.18 or newer, and Google Chrome (or Playwright's Chromium).
- `ffmpeg` for video and voice-over.
- Optional, only for 3D sets built in Blender (`scene assets`): Blender 4.2
  or later, which you install yourself.
- Video, test and rehearsal runs work on macOS, Linux, Windows 10/11 and CI:
  video records a headless Chrome tab, with no permission and no screen.
- Optional screen capture (`REC_CAPTURE=screen`, for flows that must show
  real OS dialogs): on macOS the app that runs the command needs the Screen
  Recording permission; on Linux Runcast uses Xvfb when there is no screen;
  on Windows it records the signed-in desktop.

## What Runcast installs, sends and stores

Runcast has no telemetry and no server of its own. Everything below runs on
your computer, only when you or your assistant run the command named.

**Installs (`setup`)**

- Copies the kit to a versioned folder, `~/.cache/runcast/<version>-<hash>/`
  (or `REC_KIT_HOME`), and runs `npm ci --omit=dev` there. That downloads
  six packages, at the exact versions in the runtime's lockfile, and their
  dependencies from the npm registry: `@playwright/test`, `@napi-rs/canvas`,
  `@types/node`, `three` (3D scenes in the browser), `@types/three` and
  `esbuild` (bundles a 3D scene's `scene.ts` on your computer). Your
  project installs nothing. Each runtime folder lists, in `.links.json`, the
  paths of the projects' `.kit` links that point at it. Runcast keeps the
  newest few runtime folders and any that a project still links to, and
  removes the others.
- Creates the recording folder in your project (default `tests/recording/`)
  from templates, links `tests/recording/.kit` to the runtime and adds `.kit`
  to that folder's `.gitignore`. `setup --no-app` (a film of scenes and
  title cards, for a product with no web app to record) writes no sign-in
  files: no login helper, step or scenario, and no account lines in
  `.env.example`. It deletes nothing: over an existing app project (only
  with `--force`) it names the sign-in files left for you to delete.
- Downloads nothing else. If you choose Playwright's Chromium instead of
  Chrome, you run Playwright's own install command, which downloads it.

**Connects to**

- **Your app**, at the base URL in `recording.config.ts`, if the project
  has one, in the browser that Playwright drives, signed in with the test
  account you put in `tests/recording/.env.local`, or with the saved session
  (`REC_SESSION=1`).
  `explore` opens only URLs under that base URL and follows only links
  under it (read-only: no clicks, typing or form submits); a page that
  redirects elsewhere (a sign-in provider) is recorded where it lands. With
  `explore --headed` and `session --manual`, you browse in a visible Chrome,
  and the kit records the pages you open there. As in any browser, the pages
  themselves load what they load.
  `scene screens <name>` opens only the routes that 3D scene lists in its
  `screens`, each joined under the base URL (routes starting with `//` or
  containing `..` are refused), in headless Chrome signed in with the saved
  session (`.auth/session.json`) when there is one; the session goes only
  to your app in that browser. It runs only the steps the scene lists
  (clicks, typing, key presses, waits) and stops when a page or a step lands
  on another origin or on the sign-in page (by then the browser may already
  have sent the request that took it there). A new window a step opens (a
  link to a new tab) is closed as soon as it opens, though it may already
  have sent its first request. The app's pages load what they normally
  load, as in recordings. No other command opens the app for a scene.
  A project with no app (no base URL, `setup --no-app`) opens no app:
  `explore`, `session` (also `session --manual`, and with a login scenario
  left from an app project; only `session --clear` runs) and
  `scene screens` refuse to run, and a scenario's `open` step fails before
  it loads any page.
- **The kit's own local pages**, in that same browser, in video mode and
  rehearsal (and, for scenes, `scene preview` / `scene render` /
  `scene check` / `scene still` / `scene screens`, test runs, and `render` when a video's
  scene is new or changed): the recorder (`core/recorder.html` in the runtime folder, opened as
  a `file://` page) records the app's tab and hands the video to the kit
  inside the browser; the stage (`core/stage/*.html`: a blank page, a
  file manager listing the files a step uploads, and a viewer showing a file
  the app downloaded) is a second recorded tab,
  where scenes from your recording folder (`scenes/<name>/index.html`,
  opened as `file://` pages) play too. During a take a scene is only opened
  in an unrecorded page to read its length and beats. A 3D scene (one with
  `seek`) is opened as a `file://` page in a separate headless Chrome with
  WebGL on the GPU (in software only with `--allow-software` or
  `REC_ALLOW_SOFTWARE=1`, which, when the GPU gives no WebGL at all, starts
  that Chrome once more with SwiftShader, Chrome's built-in software
  renderer; `scene screens` opens it only to read its list of
  screens); its own files are inlined in its
  `scene.bundle.js`, and like a 2D scene it may show your project's logo
  from a local file (`--runcast-logo`). The kit blocks every
  network request from the stage and scene pages; the recorder loads nothing. Files a step
  uploads are read from your recording folder and handed to your app in the
  browser only; a downloaded file the scenario opens is read from where the
  kit saved it and handed to the viewer page in the browser only.
- **ElevenLabs** (`api.elevenlabs.io`), only when you run
  `narration generate`. It sends each voice-over line's text, plus the lines
  just before and after it, with your `ELEVENLABS_API_KEY` from `.env.local`,
  and saves the returned audio in `tests/recording/narration/`.
- **Google** (`accounts.google.com`, `oauth2.googleapis.com`,
  `www.googleapis.com`), only when you run `youtube auth` or
  `youtube upload`. You sign in to Google in your own browser; the kit
  receives the sign-in on `127.0.0.1` and uploads the video file, its title,
  description, tags and privacy setting, and a thumbnail frame to your
  channel. Nothing is uploaded until you approve the details.

**Runs**

- **Blender**, only when you run `scene assets <name>`, and only a Blender
  you installed: Runcast never downloads or installs it. It is found
  through `BLENDER` (in the environment or `tests/recording/.env.local`;
  when set, nothing else is tried), else `blender` on your `PATH`, else
  where Blender installs (`/Applications/Blender.app` on macOS,
  `Blender Foundation\Blender <version>\blender.exe` under Program Files on
  Windows, `/snap/bin/blender`, `/usr/bin/blender` or
  `/opt/blender/blender` on Linux). It runs headless
  (`-b --factory-startup`: your Blender preferences and add-ons are not
  loaded) with the runtime's `blender/run.py`, from your recording folder.
  That script runs the set's `set/build.py` (Python in your recording
  folder, which you or your assistant write) inside Blender, bakes its light
  with Cycles (on the GPU when there is one) and writes the set to
  `assets/` (below). Runcast's own script reads and writes local files
  only, sends nothing over the network and writes no Python bytecode.
  `build.py` is your project's own code: Blender runs it as written, so it
  does whatever that code does. Blender itself may keep its usual caches
  (such as compiled GPU kernels) where it always does, and when it crashes
  it writes its crash log (`blender.crash.txt`) to your system's temp
  folder.
- `doctor` runs the Blender candidates above, in that order, with
  `--version` until one answers, to show which Blender `scene assets` would
  use. When the runtime is linked and its browser is installed, it also runs
  the runtime's `scripts/gpu.ts`, which starts headless Chrome on
  `about:blank` only to read the name of its WebGL renderer, and loads no
  page (run by hand with `--allow-software`, it may start Chrome a second
  time with SwiftShader, as a 3D scene would).

**Stores, in your project's recording folder (gitignored by the template, except `explore/site.json` and the `scenes/` and `worlds/` folders, whose `scene.bundle.js` files are gitignored)**

- `.env.local`: the test account, the optional ElevenLabs key and the
  optional `BLENDER` path (the Blender `scene assets` runs).
- `.youtube/`: the Google OAuth client file you download and the refresh token
  that `youtube auth` writes.
- `videos/`, `narration/`, `.results/`, `.report/`: renders, audio, test
  output and test reports. A failed test or rehearsal keeps a screenshot, an
  error report (`error-context.md`) and a trace (screenshots and the action
  log, no page snapshots); a failed video take keeps no trace. Values typed
  with `rec.typeSecret` are never typed through Playwright's keyboard, are
  blurred on screen, and are emptied and replaced by `•••••` before a
  failure is written; password fields are emptied too.
- Files your app downloads in a scenario (`rec.download`): with the video
  recording in `.captures/<scenario>/downloads/` (replaced by the next
  recording of that scenario), in tests and rehearsals under `.results/`
  (emptied by Playwright on every run). The browser's own temporary copy is
  deleted.
- `scenes/<name>/`: the animated scenes your assistant writes for your
  videos (local files only; committed with your project if you wish), and
  `worlds/<world>/`, a 3D set several scenes share. For a 3D scene the kit
  builds `scenes/<name>/scene.bundle.js` from its `scene.ts`, with the
  files under its `assets/`, `screens/` and `fonts/` (and its world's
  `assets/`) copied into it, on your computer only (gitignored).
  `scenes/<name>/assets/images/` (and `worlds/<world>/assets/images/`)
  holds images you supply to show in the world (a logo, photos,
  textures). `scenes/<name>/screens/` holds the pictures a 3D scene shows on
  its monitors: files you supply, or captured from your app by
  `scene screens` (`<id>.png` stills, `<id>.webm` clips without sound;
  what the app showed, not blurred or redacted). A capture removes that
  id's other files there (`<id>.png`, `.jpg`, `.webp`, `.webm`, `.mp4`)
  and prints each one. `scenes/<name>/reference/` (and
  `worlds/<world>/reference/`) holds images a set is modelled after: on
  your computer, and in your repository if you commit it; never inlined,
  uploaded or sent anywhere. `scenes/<name>/set/` (and
  `worlds/<world>/set/`) holds a set built in Blender: its `build.py` and
  `layout.json`. `scene assets` writes the built set to
  `scenes/<name>/assets/` (or `worlds/<world>/assets/`): `set.glb`,
  `lightmaps.json` and `lightmaps/*.png`, replacing the set.glb and
  lightmaps of its last build (`--no-bake` removes the old lightmaps and
  writes none). The built set is committed with your project if you wish,
  so the scene renders where Blender is not installed.
- `.explore/` (`explore`): per page the structure (controls, links,
  headings, test hooks, brand colours), the accessibility tree with control
  values and displayed data removed, localStorage, sessionStorage and cookie
  names without values, screenshots (not redacted), and each run's settings
  (base URL and options). The last ten runs are kept.
- `explore/site.json` (`explore --accept`): the site's structure only (no
  data, values or screenshots), meant to be committed so `explore --diff`
  works anywhere. Not gitignored.
- `.auth/session.json` (`session`): the saved sign-in session (cookies,
  localStorage, sessionStorage and IndexedDB), readable by you only. It is
  a credential: never printed or sent anywhere; `session --clear` removes it.
- `.captures/<scenario>/`: the latest video recording of each scenario (the
  tab or screen recording, its event log and step times), kept until that scenario
  is recorded again. Each render also writes `render-report.json` there (how
  each step was fitted to its voice-over, and where it starts in the video),
  and `render --check` one picture per step to `check/`. `render --draft`
  and `--steps` write `videos/<name>.draft.mp4` and
  `videos/<name>.steps-<a>-<b>.mp4` (vertical videos:
  `videos/<name>-vertical.draft.mp4`, `videos/<name>-vertical.steps-<a>-<b>.mp4`). `scene preview <name>` records a scene
  alone to `.captures/scene-<name>/`, and so does `render` when a video
  shows a scene that is new or changed since its last recording (with a
  hash of the scene's files in `scene.json`); `scene render` writes
  `videos/scene-<name>.mp4` (and `.gif`). A 3D scene shown with its
  headlines is recorded to `.captures/scene-<name>@headlines/` (and
  rendered to `videos/scene-<name>@headlines.mp4`, `.gif` with `--gif`,
  `.draft.mp4` from `scene preview`). `scene still` writes one frame to
  `.captures/scene-<name>/still-<ms>.png` (with `--headlines`:
  `.captures/scene-<name>@headlines/still-<ms>.png`), replaced with the
  folder by the scene's next recording.

**Records**

- In video mode, and when you run `scene preview` or `scene render` (a scene
  alone) or `render` records a new or changed scene: by default the app's
  tab (or the scene) in the headless browser,
  with Chrome's own tab capture (nothing else on your screen is recorded),
  picture and the tab's sound. While it records, the sound is kept off your
  speakers; before the recording starts (preparation steps) and after it
  stops, an app that plays sound can be heard. The sound goes into the video
  only when the scenario asks for it (`appAudio`). With
  `REC_CAPTURE=screen`, with ffmpeg: on macOS the screen, cropped to the
  browser's page area; on Linux the display (Xvfb when there is no screen),
  limited to the page area; on Windows the page area of the main screen
  (Desktop Duplication, or GDI as a fallback). The capture stays on your computer. Fields you
  list as private are blurred in the rendered video.
- A 3D scene (one with `seek`) is recorded frame by frame instead: each
  frame is a screenshot of the scene page in headless Chrome, piped to
  ffmpeg into `capture/screen.mp4`, with no sound. Nothing on your screen is
  recorded. `scene check` draws five frames to compare them and keeps none.
- `scene screens <name>`: a still is a screenshot of your app's page in
  headless Chrome; a clip is that page's tab, recorded with Chrome's tab
  capture (picture only, no sound) into a temporary folder in your system's
  temp folder (`runcast-screen-*`), deleted when the clip is done or fails,
  and encoded by ffmpeg to `screens/<id>.webm` (through a temporary
  `<id>.webm.part` beside it). Nothing on your screen is recorded.

## Learn more

- Full guide: <https://github.com/datafloem/runcast#readme>
- Technical reference: [kit README](skills/runcast-setup/kit/README.md)
- Report a problem: <https://github.com/datafloem/runcast/issues>
- Security: <https://github.com/datafloem/runcast/security/advisories/new>

## License

MIT © Datafloem
