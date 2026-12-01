# A Quiet Island

A **short form playable**: a piece of real-time 3D that sits in a social feed and plays like a short video, until
you touch it.

**Play it:** https://skyeshark.github.io/a-quiet-island/

A small island of red granite rests on an open northern sea, Scots pines and birches on it, under a sky that runs on
your own clock. Left alone it is a quiet shot: a slow circle round the island, the swell, a fiddle over a drone.
The island is the back of a kraken asleep just under the surface, and two rocks off its bow are its eyes. Touch it,
and colour runs through the rock; on the note the music has kept back all through the sleep, an eye opens at the
waterline and the head lifts; arms rise out of the sea around the island. Hold a finger on the sea and it reaches
for you. Let go, and it settles back to sleep.

## What a short form playable is

1. It **plays by itself** like a video from the moment it starts: a directed camera, timed events, sound.
2. It **answers touch at any moment**, and what is on screen really changes.
3. It **returns to the cut** when you let go.
4. It is **one address**: it runs inside a post, full screen on a phone, or anywhere a frame goes.
5. It is **computed where you are**: it knows your clock, and the light is the light of your hour.

Hands off, it is a video. Hands on, it is a game.

## How it is made

Every part comes from an open-source project of ours, running live in the page on three.js r184 (WebGPU, TSL):

- **The sky** is the [eidoverse-video](https://github.com/SkyeShark/eidoverse-video) engine's own Earth sky:
  volumetric clouds, the sun and the moon where they stand for your hour, stars, weather. The engine's modules were
  written for its renderer under Deno; `src/host.js` gives them what they expect in a page (three and TSL on one
  global, their file reads answered from fetched files), so they run unchanged.
- **The sea** (`src/ocean/`) is new: a directional wind sea and a long swell synthesised by FFT on the GPU in four
  wavelength bands, each read through a warped lattice with random offsets so it never repeats; normals, glitter
  and foam are worked out per pixel from the same waves and filtered by distance, and the horizon meets the sky's
  own colour. Two more layers know the bodies in it. Over the bottom (the island's rock, the animal's head and back)
  the waves feel the depth and die on the shore, the shallows take the colour of what is under them, and broken foam
  laces the waterline after each surge. A small sea of its own round the animal gives every arm a collar, a wake and
  the heave of what rises or sinks. And water pours white off whatever comes out of the sea (GPU spray particles,
  after the engine's shallow-water spray). At night the animal's lights pool on the water.
- **The island** was made with the terrain tool of eidoverse-video's Blender edition: its coast, erosion and
  breakup stages shaped the granite; its scan-based surface material, shore zonation and masks came out with the
  meshes (`src/island/`).
- **The trees** are grown by [SeedThree](https://github.com/SkyeShark/SeedThree) and shaped through its own controls:
  Scots pines, a few Norway spruces in the hollows, birches, rowan and alder, and juniper, crowberry and bilberry
  closing the heath. They are baked once with SeedThree's tools into the files the page loads, drawn with its card
  material, impostors and wind, and planted where the terrain tool left soil (`src/forest/`).
- **The kraken** is the octopus of eidoverse-video's creature creator (`eidoverse/bestiary`), loaded through its
  own runtime at 450 times life size. `src/kraken/` poses its arms through their rise and their reach, gives it an
  eye with a slit pupil that follows the light, turrets that are rock while it sleeps, small movements in its sleep,
  and lights in its skin at night.
- **The music** was composed for the piece (D Dorian, 6/8) and rendered with eidoverse-video's synthesis kit: an
  asleep state and an awake state of one theme, and the passages between them, joined on bar lines
  (`src/direct/score.js` plays them; the waking keeps time with the music).
- **The sound of the place** under the music is made of real field recordings, each CC0 or in the public domain: a
  sea loop for each state, sample-aligned and crossfaded as the animal wakes and sleeps, and single sounds for a
  touch, the head breaking the surface, an arm coming up or going under, a bird (`src/sound/`).
- **The direction** (`src/direct/director.js`) is the whole grammar: asleep, waking, awake, settling, and the
  camera for each. The finishing chain (`src/post.js`) is the engine's: N8AO ambient occlusion, bloom, FXAA.

It needs a browser with WebGPU (Chrome or Edge, Safari 26). Sound starts with your first touch.

## Address switches

| | |
|---|---|
| `?time=17.5` | the hour of day, instead of your clock |
| `?clouds=stratus` | `cumulus` (the default), `stratus`, `cirrus`, `clear`; `?weather=rain` for a weather state |
| `?wake=1` | wake at once |
| `?hold=orbit` | keep one shot: `orbit`, `eye` or `wide` |
| `?tone=agx` | AgX instead of ACES tone mapping |
| `?words=0` | no words on screen |
| `?post=0` | no finishing chain |
| `?parts=ocean,island` | draw only some parts: `ocean`, `kraken`, `island`, `forest` |

## This repository

- `stage.html` and `src/` are the piece. `site/` is the published piece: `tools/build.mjs` builds it from the
  page and the exact list of files the page loaded in a recorded run, taking every engine and SeedThree file as
  their public repositories have it. `play.html` is the player a post's card frames; `index.html` is the same page
  with the card's tags.
- `tools/look.mjs` opens a page in headless Chrome and saves stills; every request is answered from disk (this
  folder, an eidoverse-video checkout and a SeedThree checkout found beside it), so nothing is served.
- `tools/card_test.mjs` runs the published player inside a frame with the limits a post's card has.
- `assets/` holds what the parts' own tools exported, packed for the page (the terrain tool's island, the baked
  trees); it is not committed, since `site/` carries every file of it the page loads.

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
