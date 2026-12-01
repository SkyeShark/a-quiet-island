# A Quiet Island

A **short form playable**: a small piece of real-time 3D that sits in a social feed and plays like a short video,
until you touch it.

**Play it:** https://skyeshark.github.io/a-quiet-island/

A small forested island rests on an open sea. Left alone, it is a calm shot that loops: a slow orbit, swell on the
shore, a music box somewhere. Touch it, and an eye opens at the waterline. The island is the back of a sleeping sea
creature, the island-fish of the medieval bestiaries (the aspidochelone, Jasconius, the zaratan). It lifts its head,
calls, and swims where you hold your finger on the water. Let go, and it settles back to sleep.

- The sky runs on **your clock and date**: the sun and moon stand where they stand for you, and the moon keeps its
  phase. Open it at night and the water it disturbs glows.
- **Every island is different.** Each visit grows one from a new seed; `?seed=7` brings a particular one back.
- **Sound starts with your first touch** and is made on the spot: sea, wind, birds, the creature's call, and one
  theme in D Lydian that is a music-box lullaby while the island sleeps and a full melody while it swims. There are
  no audio files.
- On a phone, opened at its own address, **tilting** leans the view while the horizon stays level, and a shake wakes it.

## What a short form playable is

1. It **plays by itself** like a video the moment it starts: a directed camera, timed events, sound.
2. It **answers touch at any moment**, and what is on screen really changes.
3. It **returns to the cut** when you let go.
4. It is **one address**: it runs inside a post, full screen on a phone, or anywhere a frame goes.
5. It is **computed where you are**, so it can know your clock, be seeded so no two are alike, and be remixed.
6. It is **short and light**: this one is about 0.4 MB over the wire and has no loading screen to speak of.

Hands off, it is a video. Hands on, it is a game. In this piece that switch is the story: asleep is the video,
awake is the playable.

## How it is made

- [three.js](https://threejs.org) r184: the WebGPU renderer, with its WebGL 2 backend where WebGPU is missing. All
  materials are TSL node materials, so both backends draw the same piece.
- **The creature** is a whale from the [eidoverse-video](https://github.com/SkyeShark/eidoverse-video) creature
  builder (`makeCreature`, fish stance, aquatic mammal), scaled up a hundred and fifty times and flattened into a
  broad back. `vendor/eidoverse/` holds that module and the loft helper it uses, unmodified. This piece adds the
  lids, the painted eye that follows a point, and a neck that lifts the eyes into the air.
- **The sea** (`src/ocean.js`) is a sum of Gerstner waves on a polar grid that follows the camera. Normals, foam and
  colour are worked out per pixel from the same waves; each wave fades out before it gets finer than a pixel. It
  mirrors the sky function it is given, so the clouds in the water are the clouds in the sky.
- **The sky** (`src/sky.js`) places the sun and moon from the clock, keys its colours to the sun's height, and
  drifts one layer of cloud.
- **The land** (`src/island.js`) is a seeded heightfield with a beach rim, rock on the steep ground and a few
  hundred trees.
- **The director** (`src/director.js`) is the whole grammar: asleep, waking, awake, settling, and the camera for each.
- **The score** (`src/audio.js`) is WebAudio: filtered noise, a few oscillators, one generated room.

## Address switches

| | |
|---|---|
| `?seed=7` | which island |
| `?time=17.5` | the hour of day, instead of your clock (`&day=172` for the day of the year) |
| `?webgl=1` | use the WebGL 2 backend even where WebGPU exists |
| `?tier=0` | the lighter settings phones get (`1` = desktop) |
| `?manual=1` | no loop of its own; frames are stepped from outside through `window.__sfp` |

## Run it yourself

`node tools/serve.mjs` serves this folder at http://127.0.0.1:8994/play.html (any static file server does the same).
Nothing needs building to run it.

`node tools/build.mjs https://<you>.github.io/<repo>` writes `dist/`: the player, plus an `index.html` that carries
the card tags for a post. The workflow in `.github/workflows/pages.yml` does this on every push and publishes the
result with GitHub Pages.

`tools/shoot.mjs` walks the piece through its states in headless Chrome and saves stills; `tools/audio_render.mjs`
renders the score to a WAV. Both need `playwright-core` (point `PLAYWRIGHT_CORE` at it) and Chrome.

## Putting a playable in a post

On X, a link whose page carries player-card tags is shown as a frame onto the player page:

```html
<meta name="twitter:card" content="player">
<meta name="twitter:player" content="https://<you>.github.io/<repo>/play.html">
<meta name="twitter:player:width" content="480">
<meta name="twitter:player:height" content="480">
<meta name="twitter:image" content="https://<you>.github.io/<repo>/poster.jpg">
<meta name="twitter:title" content="...">
```

What the frame gives a page, as X's web client builds it today: sound may start and fullscreen is allowed; pop-ups
are allowed; motion sensors, pointer lock, dialogs and downloads are not; and the frame is never taller than square.
A platform can also decide to show such a card as a plain link, so the link page here is the whole piece too.

`node tools/card_test.mjs` runs the built player inside a frame with those same limits and checks that it starts and
answers a tap.
