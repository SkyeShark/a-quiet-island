// A QUIET ISLAND, on the eidoverse engine: the world, its parts, and the piece's own direction.
import { bootWorld, THREE } from './world.js';
import { makeInput } from './direct/input.js';
import { makeDirector, makeWords } from './direct/director.js';
import { makeScore } from './direct/score.js';
import { makeSound } from './sound/index.js';

// the piece's origin is the animal's middle; the island's own middle sits behind it, over the mantle
const ISLAND_AT = new THREE.Vector3(0, 0, -38);
const canvas = document.getElementById('view'), veil = document.getElementById('veil'), line = document.getElementById('line');
// the loading line under the title; each change also closes a stage in the boot's timing (__sfp.info.stages, seconds)
const stages = [];
let stageName = 'the page', stageAt = performance.now();
// how far along each stage is, for the bar under the line (the order they come in; a stage with a count moves within
// its own share)
const ORDER = ['the sky', 'the light', 'the sea', 'the island', 'the trees', 'the shaders', 'the first frames'];
const bar = document.getElementById('bar');
const say = (s) => {
  const name = s.replace(/\s+\d+ \/ \d+$/, '') || 'the first frames';
  if (name !== stageName) { const now = performance.now(); stages.push([stageName, +((now - stageAt) / 1000).toFixed(2)]); stageName = name; stageAt = now; }
  // always something to read while the still is up: "loading", then what is being fetched or built
  if (line) line.textContent = s ? `loading  ·  ${s}` : 'loading';
  const at = ORDER.indexOf(name), count = /(\d+) \/ (\d+)$/.exec(s);
  if (bar && at >= 0 && s) bar.style.width = `${(100 * (at + (count ? +count[1] / +count[2] : 0.5))) / ORDER.length}%`;
};

async function boot() {
  // what is being fetched or built, in a few plain words under the title while the veil is up
  const world = await bootWorld({
    canvas,
    onStage: (name, done, of) => say(name === 'sky files' ? `the sky  ${done} / ${of}` : name === 'sky' ? 'the sky' : ''),
  });
  // the hour where the viewer is, said once under the title (?words=0: no words at all, for posters and stills)
  if (world.params.get('words') === '0') for (const e of document.querySelectorAll('.words')) e.style.display = 'none';
  const words = makeWords();
  const h = Math.floor(world.hours), m = Math.floor((world.hours - h) * 60);
  words.text('clock', `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}, where you are`);

  // ---- the parts. ?parts=ocean,island,... draws only those (for looking at one thing at a time) ----
  const want = new Set((world.params.get('parts') ?? 'ocean,kraken,island,forest').split(',').filter(Boolean));
  // the trees' pictures are fetched and decoded while the sea and the island load (?forest=full|light|auto)
  const forestQuality = world.params.get('forest') || 'auto';
  const forestModule = want.has('forest') ? import('./forest/index.js').then((m) => { m.prefetchForest({ quality: forestQuality }); return m; }) : null;
  let ocean = null, island = null, kraken = null, post = null;

  // The finishing chain and the sun's shadow come first, so that one frame of the sky alone makes their render
  // contexts. From then on each part's pipelines are built in the background (post.compile) the moment the part is
  // made, while the next one downloads, instead of one after another on the first frames once everything has loaded
  // (?precompile=0 does that, for comparing; measured 12-01: 17-23 s to a moving picture against 20-27 s).
  if (world.params.get('post') !== '0') {
    say('the light');
    const { makePost } = await import('./post.js');
    post = await makePost(world);
    world.draw = () => post.render();
  }
  if (want.has('forest') && want.has('island')) (await forestModule).setupSunShadow(world);   // the forest's light: its crowns shade themselves
  const ahead = !!post && world.params.get('precompile') !== '0';
  const compiling = [];
  const compileAhead = (object) => {
    if (ahead && object) compiling.push(post.compile(object).catch((e) => console.warn('compile ahead failed', e)));
  };
  if (ahead) await world.frame(1 / 60);

  if (want.has('ocean')) {
    say('the sea');
    const { makeOcean } = await import('./ocean/index.js');
    ocean = await makeOcean(world, { tier: world.params.get('sea') || 'auto' });   // auto: light where the main pointer is a finger
    world.onFrame((dt, t) => ocean.update(dt, t));
    compileAhead(ocean.group);
  }
  // The animal loads after everything else is drawing (loadKraken, below). Until it is in, the island rests on a
  // carrier where the animal's mount rests (the origin, unturned), so nothing moves when it changes hands.
  const carrier = new THREE.Group();
  carrier.name = 'carrier';
  world.scene.add(carrier);
  if (want.has('island')) {
    say('the island');
    const { makeIsland } = await import('./island/index.js');
    island = await makeIsland(world, { sea: ocean });     // the sea's waves wet the rock at the waterline
    island.group.position.copy(ISLAND_AT);                 // the island rides the animal's mantle, behind its eyes
    carrier.add(island.group);
    // the sea knows the island is there: waves die on its shore, the shallows over its skirt, the foam line
    if (ocean) ocean.setDepth({ island });
    compileAhead(island.group);
  }
  async function loadKraken() {
    const { makeKraken } = await import('./kraken/index.js');
    // built out of the scene and its shaders compiled before it joins, so the moving piece does not stall for it
    const holder = new THREE.Group();
    holder.name = 'kraken_holder';
    // the creature file: the lighter copy made from the public one (meshopt geometry, WebP maps) unless the address
    // names another (?creature=<path under the engine's checkout>, e.g. work/bestiary/octopus/octopus.glb)
    const k = await makeKraken(world, { scale: 450, parent: holder, glb: world.params.get('creature') || '../assets/kraken/octopus.glb', seaHeight: ocean?.heightAt });
    // posed asleep before anything sees it: its first frame in the scene must not be the file's bind pose
    for (let i = 0; i < 3; i++) k.update(1 / 60, world.t);
    holder.updateMatrixWorld(true);
    // its pipelines built in the background, for the target the frames really draw into and including the arms out
    // of view now: built on its first frame instead, they held the piece still for about 8 s
    try { await (post ? post.compile(holder) : world.renderer.compileAsync(holder, world.camera, world.scene)); }
    catch (e) { console.warn('kraken: compile ahead failed', e); }
    world.scene.add(holder);
    if (island) {
      k.mount.add(island.group); carrier.removeFromParent();
      k.setShore({ heightAt: island.heightAt, at: [ISLAND_AT.x, ISLAND_AT.z] });   // the arms keep clear of the real shore
    }
    // its lights in the skin show only in the dark
    const night = k.oct?.uniforms?.night;
    world.onFrame((dt, t) => { k.update(dt, t); if (night) night.value = Math.max(0, Math.min(1, (-world.sky.sunDir.y - 0.04) / 0.14)); });
    return k;
  }
  let forest = null;
  if (want.has('forest') && island) {
    say('the trees');
    const { makeForest } = await forestModule;
    // plants stand where the terrain tool left soil: trees in its tree-root pockets, scrub and heath on soil and heath
    // (the sun's shadow was set up above: the forest holds its frame on its plants)
    forest = await makeForest(world, {
      heightAt: island.heightAt, cover: island.cover, bounds: island.bounds, seed: 7, quality: forestQuality,
      onStage: (name, i, of) => say(`the trees  ${i} / ${of}`),
    });
    island.group.add(forest.group);
    world.onFrame((dt, t) => forest.update(dt, t));
    compileAhead(forest.group);
  }

  const input = makeInput(canvas);
  const score = makeScore();
  const place = makeSound();                               // the place's own sound under the music (named so: `sound` is the button)
  // both fetched and decoded now, behind the veil, into an audio context that waits for a touch: made from the touch
  // itself, the context held the page still for half a second, and the music came a moment after the wake began
  score.prepare();
  if (score.context) place.prepare({ context: score.context, output: score.output });
  const director = makeDirector(world, { input, words, score, sound: place, ocean, kraken: null, islandAt: ISLAND_AT });
  world.onFrame((dt) => place.update(dt));
  // the first touch starts the sound (browsers allow it no sooner) and, at the piece's own address, asks for tilt
  const sound = document.getElementById('sound');
  const startSound = () => { score.start(); place.start({ context: score.context, output: score.output }); };
  canvas.addEventListener('pointerdown', () => { startSound(); if (sound) sound.style.opacity = '0.8'; });
  canvas.addEventListener('pointerup', () => { if (window.top === window) input.askTilt(); }, { once: true });
  sound?.addEventListener('click', () => { startSound(); sound.textContent = score.mute() ? 'sound off' : 'sound on'; });

  // scrolled out of view in a feed, or the tab hidden: stop drawing and hush
  let seen = true, started = false;
  const rest = () => { const on = seen && !document.hidden; if (on) world.start(); else world.stop(); score.pause(!on); };
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => { seen = es[0].isIntersecting; if (started) rest(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => { if (started) rest(); });

  // A GPU that cannot keep up draws fewer pixels instead of fewer frames, and more again when it can. Frames are not
  // judged while parts are still arriving (the animal compiles in the background) or for a moment after a change.
  // (`ratio` is the share of the sharpest picture this screen is given, world.sharpest(): from all of it down to three quarters)
  let slow = 0, quick = 0, ratio = 1, calm = 0;
  world.onFrame((dt) => {
    if (!window.__sfp?.ready) return;
    if ((calm -= dt) > 0) return;
    slow = slow * 0.97 + (dt > 0.034 ? 0.03 : 0);
    quick = dt < 0.02 ? quick + dt : 0;
    let next = ratio;
    if (slow > 0.6 && ratio > 0.75) next = Math.max(0.75, ratio - 0.125);   // never under three quarters: below that it reads as coarse
    else if (quick > 4 && ratio < 1) next = Math.min(1, ratio + 0.125);
    if (next !== ratio) { ratio = next; slow = 0; quick = 0; calm = 2; world.renderer.setPixelRatio(world.sharpest() * ratio); dispatchEvent(new Event('resize')); }
  });

  if (compiling.length) { say('the shaders'); await Promise.all(compiling); }
  say('the first frames');
  const warm = await world.warmUp();
  veil.style.opacity = '0';
  world.start();
  started = true;
  say('the animal (moving already)');
  const shown = performance.now();
  // the animal, while the island already floats there; a touch meanwhile is kept until it is in
  if (want.has('kraken')) {
    kraken = await loadKraken();
    director.setKraken(kraken);
    place.watch({ kraken, camera: world.camera });         // an arm breaking the surface is heard, one going under too
    // and the sea knows the animal: its head and back in the shallows, a collar and wake round every arm that stands
    if (ocean) { ocean.setDepth({ island, kraken }); ocean.addLocal({ kraken }); }
  }
  say('ready');
  if (line) line.textContent = '';
  // ready: every part is in (what tests and stills wait for)
  window.__sfp = {
    ready: true, world, director, input, score, place, ocean, island, kraken, forest,
    info: { hours: world.hours, warmSeconds: +warm.toFixed(1), krakenAfterShown: +((performance.now() - shown) / 1000).toFixed(1), stages },
    stats: () => ({ ...world.stats(), mode: director.S.mode }),
  };
}

boot().catch((e) => {
  console.error(e);
  // no WebGPU: say so plainly, over the poster
  veil.classList.add('still');
  if (line) line.textContent = e && e.code === 'no-webgpu' ? 'this piece needs a browser with WebGPU (Chrome, Edge, or Safari 26)' : String(e && e.message || e);
  veil.style.opacity = '1';
  window.__sfp = { ready: false, error: String(e && e.stack || e) };
});
