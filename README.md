# Runcast

Runcast turns a walk-through of your web app into a **finished demo
video**, and the same walk-through also runs as an **automated end-to-end
test**.

You describe the video to your AI assistant (Claude Code, Codex, Antigravity
or another tool). The assistant writes a short script that drives a real
Chrome browser through your app. The kit then records it with a smooth cursor
and a calm, zooming camera, and renders an MP4. If you want them, you also get
captions, opening and closing title cards, blurred private fields, the
app's own sound, animated scenes the assistant designs (for what the app
itself cannot show, flat or in 3D) and a voice-over. The kit can upload the result to YouTube too.

You need no video editing and no screen-recording app. You don't click through
the app yourself, and you can keep using your computer while it records:
the browser runs hidden, in the background.

**See it:** [a demo video](https://www.youtube.com/watch?v=CDfmbpcxQlk) and
[a vertical short](https://www.youtube.com/shorts/6bkzNJN48do), both recorded
by Runcast.

---

## Contents

- [What you get](#what-you-get)
- [Examples](#examples)
- [How it works](#how-it-works)
- [Requirements](#requirements)
- [Install the plugin](#install-the-plugin)
- [Your first video, step by step](#your-first-video-step-by-step)
- [3D scenes and films](#3d-scenes-and-films)
- [Everyday commands](#everyday-commands)
- [Recording a site without its source](#recording-a-site-without-its-source)
- [What is added to your project](#what-is-added-to-your-project)
- [Updating and removing](#updating-and-removing)
- [Troubleshooting](#troubleshooting)
- [Glossary](#glossary)
- [This repository](#this-repository)
- [Contributing](#contributing)

---

## What you get

- **A 1920×1080 MP4** of your app in a framed browser window. A drawn cursor
  moves at a human pace and shows a ripple on each click. The camera zooms in
  gently where the action is, or on what a step wants you to see (the new
  row, a dashboard card), and holds still otherwise.
- **Or a vertical 1080×1920 MP4** for YouTube Shorts, Instagram Reels or
  TikTok. If your app has a mobile layout, the video shows it. If it doesn't,
  the camera follows the action across the desktop page, or the whole page
  sits in the middle of the frame. The assistant looks at your app's code
  and recommends one.
- **Optional extras**, each chosen when you plan the video:
  - captions at the bottom, one short message per step;
  - an opening card and a closing card with your logo and brand colour;
  - blur on fields the viewer must not read, such as e-mail addresses or
    server names;
  - a voice-over from ElevenLabs, timed so that each sentence plays while its
    step is on screen;
  - a 3D cube turn when the video moves to another part of the app, in place
    of the wait while the page loads;
  - animated scenes for what the app cannot show: a flat animation (a
    concept, an architecture), or a 3D scene where the camera moves through
    a place, such as a shop or a warehouse, with your app's screens on its
    monitors (see [3D scenes and films](#3d-scenes-and-films));
  - what the browser draws outside the page, shown in the video: select
    lists, date pickers, dialogs, permission prompts, file uploads (a file
    manager the cursor picks from), and downloads (Chrome's download bubble,
    and the downloaded file itself if you like);
  - steps that run off camera: a long import or repeated work still runs,
    but the video skips it and goes on from the next step.
- **An end-to-end test** made from the same script. It runs headless (no
  window) in seconds and works in CI.
- **A film with no app at all**, if your product has no web app to show:
  3D scenes between title cards, with headlines or a voice-over.
- **YouTube upload** with a title, description, chapters and privacy setting
  that you approve before anything is published.

## Examples

Both videos were made with Runcast, from a scenario like the ones described
below.

- **Demo video (1920×1080):** [watch on YouTube](https://www.youtube.com/watch?v=CDfmbpcxQlk)
- **Vertical video (1080×1920):** [watch on YouTube Shorts](https://www.youtube.com/shorts/6bkzNJN48do)

The voice-over was generated with the ElevenLabs API, as described in
[step 7](#7-add-a-voice-over-optional).

More examples: [youtube.com/@datafloem](https://www.youtube.com/@datafloem/videos)

## How it works

You mostly talk to your AI assistant. The plugin gives it six **skills**:
instructions it follows for each job.

| You say                            | Skill              | What the assistant does                                                                                                           |
| ---------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| "Set up recordings for this app"   | `runcast-setup`    | Installs the kit, reads your app's code (pages, forms, sign-in, brand) and writes the project's recording files and a login test  |
| "Plan a new demo video"            | `runcast-plan`     | Interviews you a few questions at a time (goal, audience, length, which screens, which data) and writes the agreed plan as a text |
| "Write the test for that scenario" | `runcast-scenario` | Turns the approved plan into a Playwright script and checks that it passes                                                        |
| "Add a scene that explains the order flow" | `runcast-scene` | Designs a short animation for what the app cannot show, shows you a preview of each moment and changes it until you approve |
| "Add a 3D scene of the shop where orders come in" | `runcast-scene-3d` | Builds a 3D world (in code, or as a set in Blender) with a moving camera, checks it with still frames and a preview, and renders it after your yes |
| "Upload the video to YouTube"      | `runcast-publish`  | Guides you through Google's one-time setup, drafts the title and description, and uploads after your yes                          |

Under the hood:

1. **A scenario is a Playwright script.** [Playwright](https://playwright.dev)
   is a browser-automation library. A scenario is a list of **steps**, for
   example "sign in", "create a customer" and "add an order". Each step does
   its work and checks the result.
2. **The same scenario runs in three modes:**
   - **test:** headless and as fast as possible, to check that the app works;
   - **rehearsal:** headless at video pace, to measure how long each step
     takes before the first video;
   - **video:** a hidden (headless) Chrome whose app tab is recorded by a
     second tab of the kit, then rendered into the final MP4. Nothing opens
     on your screen.
3. **The kit is installed once per computer**, not into each project. The
   first setup builds a shared **runtime** in `~/.cache/runcast/`: the
   kit plus Playwright, a few hundred MB. Each project gets only a small
   **recording folder** (default `tests/recording/`) with its own files and a
   link named `.kit` that points at the runtime. Your `package.json` is not
   touched.

## Requirements

| What                  | Why                                          | How to check / install                                                                              |
| --------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **Node.js 22.18+**    | Runs the kit (TypeScript runs directly)      | `node --version`; install from [nodejs.org](https://nodejs.org)                                     |
| **Google Chrome**     | The browser that is driven and recorded      | Install from [google.com/chrome](https://www.google.com/chrome/). On ARM Linux, see Troubleshooting |
| **ffmpeg**            | Rendering and voice-over                     | macOS: `brew install ffmpeg` · Debian/Ubuntu: `sudo apt install ffmpeg` · Windows: `winget install Gyan.FFmpeg` |
| **Xvfb** (Linux, screen capture only) | A virtual screen for `REC_CAPTURE=screen` on machines with no display | `sudo apt install xvfb`                                              |
| **Your app running**  | The kit opens it in the browser              | Start your dev server as usual (for example `npm run dev`). Not needed for a film with no app       |
| **A test account**    | For the sign-in step                         | A user name and password for your app. They go in a local file, never in the chat. Not needed for a film with no app |

Platforms:

- **macOS, Linux, Windows 10/11 and CI:** everything works the same way.
  Video records a hidden browser tab, so it needs no permission and no
  screen.
- **Screen capture** (`REC_CAPTURE=screen` in `.env.local`) is the older way,
  only for flows that must show real operating-system dialogs: a visible
  Chrome window is recorded with ffmpeg. macOS then asks for **Screen
  Recording** permission for the app that runs the command (System Settings >
  Privacy & Security > Screen Recording); Linux without a screen uses a
  virtual display (Xvfb); Windows needs the desktop unlocked and Chrome on the
  main screen. Don't touch the computer while it records.

After setup you can always run `node tests/recording/.kit/cli.ts doctor`. It
lists what is installed and what is missing.

Optional:

- **Blender** 4.2 or later, only for 3D sets modelled in Blender (see
  [3D scenes and films](#3d-scenes-and-films)); Runcast never downloads it;
- an **ElevenLabs** account for the voice-over (an API key, or the ElevenLabs
  website by hand);
- a **Google account with a YouTube channel** for uploads.

## Install the plugin

Install it once in each AI tool you use. The plugin is published from
[github.com/datafloem/runcast](https://github.com/datafloem/runcast).

### Claude Code

In Claude Code, add the Datafloem marketplace and install the plugin from it:

```text
/plugin marketplace add datafloem/runcast
/plugin install runcast@datafloem
```

### Codex

Add the marketplace:

```bash
codex plugin marketplace add datafloem/runcast
```

Then open the Codex app, go to the **Plugins** directory and install
**Runcast**.

### Antigravity

Clone this repository and install the plugin folder from it:

```bash
git clone https://github.com/datafloem/runcast.git
agy plugin install ./runcast/plugins/runcast
```

### Other tools (Cursor, Copilot, ...)

These tools have no plugin system the kit supports, so you copy the plugin
folder and run setup by hand:

1. Copy `plugins/runcast/` from this repository into your project, for
   example as `tools/runcast/`.
2. From your project's root folder, run:

   ```bash
   node tools/runcast/skills/runcast-setup/kit/cli.ts setup --skills .claude/skills,.agents/skills
   ```

   `--skills` copies the six skills into the folders where most AI tools
   look for them. Then continue with step 1 below. Setup is already done, so
   the assistant only studies the app.

## Your first video, step by step

Open your app's project in your AI tool and follow these steps. In each one
you either type a request to the assistant or run a command.

No web app to record? See [No app? Make a 3D film](#no-app-make-a-3d-film)
below.

### 1. Set up recordings

Tell your assistant:

> Set up recordings for this app.

The assistant:

- builds the runtime the first time. This downloads Playwright, takes a few
  minutes and happens once per kit version. It tells you before it starts;
- creates the recording folder (default `tests/recording/`);
- reads your code to find the sign-in page, the main screens and forms, and
  your logo and brand colour;
- writes a login helper, a login step and a login scenario, and fills in
  `PROJECT.md`, a map of your app that later scenarios use.

It asks you only for what it cannot find in the code, such as the dev URL.

### 2. Add your test account

Copy the example settings file and fill in the account:

```bash
cp tests/recording/.env.example tests/recording/.env.local
```

On Windows (PowerShell):

```powershell
Copy-Item tests/recording/.env.example tests/recording/.env.local
```

Open `tests/recording/.env.local` and set `APP_USERNAME` and `APP_PASSWORD`.
The file is ignored by git. Never paste passwords into the chat.

### 3. Check that it works

Start your app, then run the login scenario as a test:

```bash
node tests/recording/.kit/cli.ts test login
```

It should end with `1 passed`. If it fails, tell your assistant. It reads the
error report and fixes the selectors, the instructions that find buttons and
fields.

### 4. Plan the video

Tell your assistant:

> Plan a new demo video.

It interviews you one topic at a time and suggests an answer for each
question:

- what the video shows, who watches it, and how long it should be;
- the language of on-screen messages;
- landscape or vertical (Shorts, Reels), and for vertical, which layout. The
  assistant recommends one after checking whether your app has a mobile
  layout;
- captions, title cards, blurred fields, voice-over, cube transitions;
- which records to use: existing data, or new records created during the
  video (and their form values);
- the flow, screen by screen, and from which step the recording starts.
  Sign-in can happen off camera, and so can slow or repeated steps in the
  middle;
- what the viewer should look at after each step. The camera goes there,
  and you choose how it moves between those areas: a pan, a slide, a fade, a
  cube turn or a cut.

The plan is saved as `tests/recording/scenarios/<name>.md`, so your team can
read and approve it.

### 5. Write the scenario

When the plan is approved, the assistant writes
`tests/recording/scenarios/<name>.spec.ts` and any missing steps. It runs the
scenario as a test first, and it asks before running anything that writes to
your app's data.

### 6. Record the video

```bash
node tests/recording/.kit/cli.ts video <name>
```

A hidden Chrome runs through the flow by itself; nothing opens on your
screen, so you can keep working. Then the kit checks the take in seconds:
one picture per step in `tests/recording/.captures/<name>/check/sheet.png`
and how the voice-over fits each step. If it looks right, render the video
(a few minutes):

```bash
node tests/recording/.kit/cli.ts render <name>
```

```text
tests/recording/videos/<name>.mp4
```

`video <name> --render` records and renders in one go.

A vertical video goes to `videos/<name>-vertical.mp4`. To get a vertical
version of a landscape recording without recording again:

```bash
REC_FORMAT=vertical-crop node tests/recording/.kit/cli.ts render <name>
```

To change captions, title cards or the camera without recording again:

```bash
node tests/recording/.kit/cli.ts render <name>
```

Animated scenes are added at this step too: change a scene (or swap it for a
longer one) and just render again. The kit records the changed scene on its
own; the app's flow is not recorded again.

### 7. Add a voice-over (optional)

If you chose a voice-over in step 4, the assistant writes one sentence or two
per step, sized to how long each step really takes. Then it makes the audio,
in one of three ways:

- **with an ElevenLabs API key** (put it in `.env.local`, not in the chat):
  `node tests/recording/.kit/cli.ts narration generate <name>`;
- **by hand** in the ElevenLabs website, one file per step;
- **as a single take** in the ElevenLabs website, which the kit then cuts
  into steps.

Render again (`node tests/recording/.kit/cli.ts render <name>`); there is no
need to record again. The kit fits each sentence to its step: a longer
sentence holds the step's last frame, a shorter one shortens loading waits.
Change a sentence later and you only make its audio and render again.

### 8. Publish to YouTube (optional)

Tell your assistant:

> Upload the video to YouTube.

The first time, it walks you through Google's setup one step at a time:
creating a Google Cloud project, turning on the YouTube API and downloading a
small credentials file. You sign in yourself in your own browser. The
assistant drafts the title, description and tags for your approval, suggests
"unlisted" over "public", and uploads only after you say yes.

### No app? Make a 3D film

Your product may have no web app to show: a service, a device, an API. You
can still make a video of it, a film of animated 3D scenes between title
cards. Open the product's project (or an empty folder) and tell your
assistant:

> Set up a film project for this product. There is no app to record.

The assistant runs setup with `--no-app` (with a copied plugin folder, add
`--no-app` to the setup command yourself). There is no test account and no
sign-in, and you need no `.env.local`. The recording folder gets a starter
film, `scenarios/film.spec.ts`: an opening card with your product's name, a
short 3D scene (`scenes/opening/`) with the name as its headline, and a
closing card. Check it and render it:

```bash
node tests/recording/.kit/cli.ts doctor
node tests/recording/.kit/cli.ts test film
node tests/recording/.kit/cli.ts video film --render
```

```text
tests/recording/videos/film.mp4
```

3D scenes are drawn by your computer's graphics chip, frame by frame, so
rendering takes a minute or more; `doctor` shows which chip is used (with
none, set `REC_ALLOW_SOFTWARE=1` in `.env.local`: it works, far more
slowly). The scenes fill the whole frame. Then ask your assistant for the
scenes you want ("Add a scene that shows how an order travels from the shop
to the customer") and render again; a voice-over (step 7) and YouTube
(step 8) work as for an app. More on 3D scenes in the next section.

## 3D scenes and films

A 3D scene is a short piece of film in which the camera moves through a
place: a shop counter where a new order arrives, a line of light carrying it
to a warehouse shelf, a monitor on the counter showing your app's order
list. It has real depth and light (soft daylight, shadows, a blurred
background, glow), and short headlines if you want them. In a demo video it
sits between parts of the app, joined with a transition, for what the app
itself cannot show. Several 3D scenes between title cards make a **film**,
for a product with no app to record (see
[No app? Make a 3D film](#no-app-make-a-3d-film)). A scene also renders
alone, as an MP4 or GIF for an article or a website.

Ask your assistant for one, for example:

> Add a 3D scene that shows a new order travelling from the shop counter to
> the warehouse shelf, with our order list on the counter's monitor.

It suggests a scene that tells your story in a few moments (beats), shows
you one still picture per beat, then a quick preview, and changes it until
you approve. You can give it pictures: images to show in the scene (your
logo on a wall, product photos) and reference images to model the place
after (photos of a real shop, concept art). The monitors show your app's
real screens, captured from the running app, or pictures you supply.

**In code or in Blender.** The assistant builds most scenes in code, with
the kit's ready-made parts (floors, rooms, desks, shelves, monitors, light
effects) on top of [three.js](https://threejs.org); you install nothing.
For a richer place, it can model the set in
[Blender](https://www.blender.org), the free 3D program, if you have it
installed: Blender bakes soft, realistic light into the set, which takes a
few minutes per change. Runcast never downloads Blender; without it, the
scene is built in code.

**Your graphics chip draws it.** A 3D scene needs WebGL 2 on your
computer's graphics chip (GPU), and it is captured frame by frame, so every
frame is exact however long it takes to draw. On an Apple M1 Pro a
1920×1080 frame at full quality takes about 0.5 s, so a 20-second scene
(600 frames at 30 frames per second) renders in about 5 minutes. `doctor` shows which chip
headless Chrome uses. Where WebGL only runs in software (a computer or CI
machine without a usable GPU), rendering is refused unless you allow it
with `--allow-software` (or `REC_ALLOW_SOFTWARE=1` in `.env.local`): it
works, far more slowly. Keep the computer awake during a long render: if
the graphics chip stops answering (the computer slept), the render stops
with the frame it was drawing, and you run it again.

**Try it with an example.** The kit comes with two complete 3D scenes in
`.kit/examples/scene-3d/`: `order-journey`, built in code, and `shop-floor`,
a set built in Blender. Copy `order-journey` into your recording folder's
`scenes/` folder (in your file manager, or with the first two commands
below on macOS and Linux), then run the other three:

```bash
mkdir -p tests/recording/scenes
cp -R tests/recording/.kit/examples/scene-3d/order-journey tests/recording/scenes/
node tests/recording/.kit/cli.ts scene check order-journey
node tests/recording/.kit/cli.ts scene preview order-journey
node tests/recording/.kit/cli.ts scene render order-journey
```

`scene check` draws the same frame three times to make sure each frame is
the same on every run, and prints how long a full render takes on your
computer. `scene preview` makes a quick draft video and one picture per
beat. `scene render` makes the full-quality video,
`tests/recording/videos/scene-order-journey.mp4`. The `shop-floor` example
needs Blender: run `scene assets shop-floor` first, to build and bake its
set (about 2 minutes on an Apple M1 Pro).

## Everyday commands

Run these from your project's root folder. If your recording folder is not
`tests/recording`, use your folder's path instead.

| Command                                                  | What it does                                                   |
| -------------------------------------------------------- | -------------------------------------------------------------- |
| `node tests/recording/.kit/cli.ts doctor`                | Shows what is installed and what is missing                    |
| `node tests/recording/.kit/cli.ts test`                  | Runs every scenario as a fast headless test                    |
| `node tests/recording/.kit/cli.ts test <name>`           | Runs one scenario as a test                                    |
| `node tests/recording/.kit/cli.ts rehearsal <name>`      | Runs at video pace without recording, to measure step lengths  |
| `node tests/recording/.kit/cli.ts video <name>`          | Records, then shows one picture per step and the voice-over fit (`--render`: also renders the MP4) |
| `node tests/recording/.kit/cli.ts render <name>`         | Renders the last recording again (new captions, cards, camera) |
| `node tests/recording/.kit/cli.ts render <name> --check` | One picture per step and the voice-over fit, in seconds        |
| `node tests/recording/.kit/cli.ts render <name> --draft --steps 3-5` | A quick half-size video of steps 3 to 5 only       |
| `node tests/recording/.kit/cli.ts scene preview <name>`  | A quick draft of one scene and a picture of each of its beats  |
| `node tests/recording/.kit/cli.ts scene render <name>`   | One scene alone as a video (`--gif`: also a GIF)               |
| `node tests/recording/.kit/cli.ts scene check <name>`    | A 3D scene: checks that its frames are the same on every run, and how long it takes to render |
| `node tests/recording/.kit/cli.ts narration plan <name>` | Shows how many words of voice-over fit each step               |
| `node tests/recording/.kit/cli.ts youtube check`         | Shows what is missing for YouTube uploads                      |
| `node tests/recording/.kit/cli.ts explore <path>`        | Looks at a page (read-only) and writes what it finds to `.explore/` |
| `node tests/recording/.kit/cli.ts explore --diff`        | Lists what changed on the site since the saved baseline        |
| `node tests/recording/.kit/cli.ts session --manual`      | Opens Chrome so you can sign in by hand; saves the session     |

To record only part of a scenario, name the first and last step to record.
Earlier steps still run, quickly and off camera:

```bash
REC_FROM=3 node tests/recording/.kit/cli.ts video <name>
REC_FROM=3 REC_TO=3 node tests/recording/.kit/cli.ts test <name>
```

A few settings you may want, in `tests/recording/.env.local`:

- `REC_CAPTURE=screen`: record a visible Chrome window instead of a hidden
  tab (only for flows that must show real operating-system dialogs).
- `REC_SCALE=1`: record at the page's own size instead of 1.5 times as
  sharp (smaller files, less detail when the camera zooms); 1 to 3, default
  1.5 (the default page is 1920x1080, so the video is 2880x1620).
- `REC_PAGE_WIDTH=1800` (with `REC_SCALE`): another page size, e.g. to keep
  the layout of an old screen recording (`doctor` suggests the values).
- `REC_APP_AUDIO=1` / `0`: put the app's own sound in the video or leave it
  out, whatever the scenario says.

All settings are listed in `tests/recording/.env.example` and in the
[kit guide](plugins/runcast/skills/runcast-setup/kit/README.md#settings-envlocal).

## Recording a site without its source

Runcast also records apps whose code you do not have: a customer's site, a
partner's app. Ask your assistant to set up recordings in an empty folder (or
any folder you like). When it finds no app code there, it asks you:

1. **The site's address**, e.g. `https://app.example.com`, and whether it is
   the live site or a test environment.
2. **Whether you may record it** and publish videos of it. Runcast always
   asks, and stops without a yes.
3. **Where the recording folder should go.**

Instead of reading code, your assistant runs `explore`: it opens the site's
pages in a hidden browser, without clicking or typing anything, and writes
down the buttons, fields, menus and labels. What the site shows from its
records (names in tables, e-mail addresses) is hidden as `…` in those notes;
the screenshots it takes stay on your computer.

**Signing in.** If the site has a normal username and password form, your
assistant writes a login step as usual. If it uses single sign-on, a
two-factor code or a captcha, you sign in once yourself:

```bash
node tests/recording/.kit/cli.ts session --manual
```

A Chrome window opens; sign in, then close it. The session is saved in
`.auth/` (never committed) and `REC_SESSION=1` in `.env.local` makes every
scenario start from it. When it expires, a run says so; sign in again.

**Keeping videos up to date.** The site can change without notice. Your
assistant saves the site's structure in `explore/site.json` (commit it).
Later, `explore --diff` lists what changed (a renamed field, a removed
button, a moved page), your assistant fixes the scenarios, and the
baseline is updated with your OK.

## What is added to your project

Only the recording folder. Nothing else in your project changes.

```text
tests/recording/
  recording.config.ts   app name, URL, language, theme and brand for the videos
  PROJECT.md            the app's screens, forms and quirks (written by the assistant)
  AGENTS.md, CLAUDE.md  instructions for AI assistants working in this folder
  helpers/              how to do things on each screen (finding buttons and fields)
  steps/                reusable steps: sign in, create a customer, ...
  scenes/, worlds/      animated scenes, and 3D places several scenes share
                        (when you add them)
  scenarios/            <name>.md (the plan), <name>.spec.ts (the script),
                        <name>.narration.json (voice-over), <name>.youtube.json
  .env.example          every setting, with comments (commit this)
  .env.local            your account and keys (git-ignored)
  .kit                  link to the shared runtime (git-ignored, made by setup)
  .captures/            the latest video recording of each scenario (git-ignored)
  videos/ narration/ .results/   output (git-ignored)
```

A film project with no app (`--no-app`) has the same folder with a
`scenes/` folder for its scenes, and no sign-in helper, step or scenario.

Commit the recording folder. The ignored files stay on each person's
computer. After someone clones the project, setup recreates the `.kit` link
when they ask the assistant to set up recordings, or when they run the
plugin's `cli.ts setup` again.

## Updating and removing

**Update:** update the plugin in your AI tool, then ask the assistant to set
up recordings again (or run setup again). It builds the new runtime, re-links
`.kit`, and never overwrites your project's own files. The newest three
runtimes are kept, and so is any runtime another project still uses; older
ones are deleted.

**Remove from a project:** delete the recording folder.

**Remove from the computer:** delete `~/.cache/runcast/` and uninstall
the plugin in your AI tool. In Claude Code that is
`/plugin uninstall runcast@datafloem`.

## Troubleshooting

| Problem                                                | What to do                                                                                                                                                           |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.kit` is missing, or "is not set up: run setup first" | Run setup again (ask the assistant to set up recordings). This is normal after a fresh clone or a kit update                                                         |
| "Chrome could not record the app's tab"                | Update Google Chrome. If it still fails, record the screen instead: `REC_CAPTURE=screen` in `.env.local`                                                             |
| Screen capture: the video is black or shows the wrong screen | macOS: allow Screen Recording for the app that runs the command, then restart that app. With several screens, set `REC_SCREEN` in `.env.local`                 |
| Screen capture on Windows: the video is black, or the picture is shifted | Keep the desktop unlocked and Chrome on the main screen. Try `REC_WIN_GRABBER=gdigrab` in `.env.local`. If the page is cut off by a few pixels, set `REC_CAPTURE_OFFSET=x,y` (screen pixels) |
| "Google Chrome not found"                              | Install Chrome. On ARM Linux (no Chrome build): set `REC_CHANNEL=chromium` and run `node tests/recording/.kit/node_modules/@playwright/test/cli.js install chromium` |
| A test fails to find a button or field                 | Tell the assistant; it reads `.results/<test>/error-context.md` and the screenshot, then fixes the helper                                                            |
| "cannot be shown: it is covered by …" or "still animating" | Something sits over the target or it is still opening. The kit checks this in every mode, before recording; the assistant adds a wait to the helper           |
| The first page load times out                          | Your dev server may still be compiling. Open the app once in a browser, or ask the assistant to raise that timeout in the helper                                     |
| The voice-over leaves silences or holds a frame long   | Run `render <name>` and read its fit table (`render-report.json`): the assistant lengthens sentences with long silence and shortens ones that hold a frame. No new recording |
| A scenario created data you don't want                 | Scenarios write to your real app. Each scenario's plan lists what it creates and what to delete before recording again                                               |
| A 3D scene stops with "WebGL runs in software here"    | Chrome found no usable graphics chip (common in CI and some virtual machines). Run it on a computer with a GPU, or add `--allow-software` (or `REC_ALLOW_SOFTWARE=1` in `.env.local`) to render anyway, far more slowly. `doctor` shows the renderer |

## Glossary

| Term                 | Meaning                                                                                            |
| -------------------- | -------------------------------------------------------------------------------------------------- |
| **Scenario**         | One flow through the app, from start to finish: a plan (`.md`) and a script (`.spec.ts`)           |
| **Step**             | One reusable piece of a scenario, such as "sign in". It checks its own result                      |
| **Helper**           | The code that operates one screen: it finds the buttons and fields. Steps use helpers              |
| **Recording folder** | The folder in your project with the scenarios and settings (default `tests/recording/`)            |
| **Runtime**          | The kit plus Playwright, built once per computer in `~/.cache/runcast/` and shared by all projects |
| **Modes**            | `test` (fast, headless), `rehearsal` (video pace, headless), `video` (recorded)                    |
| **Format**           | The video's shape: `landscape` (16:9) or a vertical 9:16 layout (`vertical`, `vertical-crop`, `vertical-fit`) |
| **Scene**            | A short animation in the video for what the app cannot show: flat (an HTML page) or 3D (a three.js world captured frame by frame) |
| **Film**             | A video made of scenes and title cards only, for a product with no app to record                   |
| **Skill**            | Instructions that tell the AI assistant how to do one job (set up, plan, write, design a scene, publish) |

## This repository

The repository is a plugin marketplace for Claude Code, Codex and
Antigravity:

```text
.claude-plugin/marketplace.json     Claude Code marketplace
.agents/plugins/marketplace.json    Codex marketplace
plugins/runcast/
  README.md                         plugin summary, the Claude directory listing
                                    (what it installs, sends and stores)
  .claude-plugin/plugin.json        Claude Code manifest
  plugin.json                       Codex and Antigravity manifest
  skills/
    runcast-setup/                  the setup skill, and the kit itself in kit/
      kit/                          cli.ts, engine, video and voice-over scripts,
                                    project templates, Linux self-test
    runcast-plan/                   the planning interview
    runcast-scenario/               the rules for writing scenarios
    runcast-scene/                  designing animated scenes, with an example
    runcast-scene-3d/               designing 3D scenes (code or Blender)
    runcast-publish/                the YouTube upload
```

The kit is inside the setup skill because Antigravity installs only a
plugin's skills.

- **Full technical guide:** [kit README](plugins/runcast/skills/runcast-setup/kit/README.md)
  (modes, camera, voice-over, YouTube, all settings, limits).
- **Changing the kit:** read [AGENTS.md](AGENTS.md) first. The kit must stay
  app-agnostic: no app names, screens or URLs in it.

## Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md)
explains how to set up the repository, try a change against the sample app
and open a pull request. Report security problems privately, as described in
[SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE) © Datafloem
