// A QUIET ISLAND, on the eidoverse engine: the world, its parts, and the piece's own direction.
import { bootWorld, THREE } from './world.js';
import { makeInput } from './direct/input.js';
import { makeDirector, makeWords } from './direct/director.js';
import { makeScore } from './direct/score.js';

// the piece's origin is the animal's middle; the island's own middle sits behind it, over the mantle
const ISLAND_AT = new THREE.Vector3(0, 0, -38);
const canvas = document.getElementById('view'), veil = document.getElementById('veil'), line = document.getElementById('line');
const say = (s) => { if (line) line.textContent = s; };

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
  let ocean = null, island = null, kraken = null;
  if (want.has('ocean')) {
    say('the sea');
    const { makeOcean } = await import('./ocean/index.js');
    ocean = await makeOcean(world, { tier: world.params.get('sea') || 'full' });
    world.onFrame((dt, t) => ocean.update(dt, t));
  }
  if (want.has('kraken')) {
    say('what sleeps under it');
    const { makeKraken } = await import('./kraken/index.js');
    kraken = await makeKraken(world, { scale: 450 });
    // its lights in the skin show only in the dark
    const night = kraken.oct?.uniforms?.night;
    world.onFrame((dt, t) => { kraken.update(dt, t); if (night) night.value = Math.max(0, Math.min(1, (-world.sky.sunDir.y - 0.04) / 0.14)); });
  }
  if (want.has('island')) {
    say('the island');
    const { makeIsland } = await import('./island/index.js');
    island = await makeIsland(world);
    island.group.position.copy(ISLAND_AT);                 // the island rides the animal's mantle, behind its eyes
    (kraken ? kraken.mount : world.scene).add(island.group);
  }
  let forest = null;
  if (want.has('forest') && island) {
    say('the trees');
    const { makeForest, setupSunShadow } = await import('./forest/index.js');
    setupSunShadow(world);
    // plants stand where the terrain tool left soil: deepest in its tree-root pockets, thinner on heath
    const c = island.cover;
    forest = await makeForest(world, {
      heightAt: island.heightAt,
      mask: (x, z) => Math.min(1, c.treeRoot(x, z) + 0.75 * c.soil(x, z) + 0.45 * c.heath(x, z)),
      bounds: island.bounds, seed: 7,
      onStage: (name, i, of) => say(`the trees  ${i} / ${of}`),
    });
    island.group.add(forest.group);
    world.onFrame((dt, t) => forest.update(dt, t));
  }

  const input = makeInput(canvas);
  const score = makeScore();
  const director = makeDirector(world, { input, words, score, ocean, kraken, islandAt: ISLAND_AT });
  // the first touch starts the sound (browsers allow it no sooner) and, at the piece's own address, asks for tilt
  const sound = document.getElementById('sound');
  canvas.addEventListener('pointerdown', () => { score.start(); if (sound) sound.style.opacity = '0.8'; });
  canvas.addEventListener('pointerup', () => { if (window.top === window) input.askTilt(); }, { once: true });
  sound?.addEventListener('click', () => { score.start(); sound.textContent = score.mute() ? 'sound off' : 'sound on'; });

  // scrolled out of view in a feed, or the tab hidden: stop drawing and hush
  let seen = true;
  const rest = () => { const on = seen && !document.hidden; if (on) world.start(); else world.stop(); score.pause(!on); };
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => { seen = es[0].isIntersecting; if (window.__sfp?.ready) rest(); }).observe(canvas);
  document.addEventListener('visibilitychange', () => { if (window.__sfp?.ready) rest(); });

  // a GPU that cannot keep up draws fewer pixels instead of fewer frames
  let slow = 0, ratio = 1;
  world.onFrame((dt) => {
    slow = slow * 0.97 + (dt > 0.034 ? 0.03 : 0);
    if (slow > 0.6 && ratio > 0.5) { ratio = Math.max(0.5, ratio - 0.125); slow = 0; world.renderer.setPixelRatio(ratio); dispatchEvent(new Event('resize')); }
  });

  if (world.params.get('post') !== '0') {
    say('the light');
    const { makePost } = await import('./post.js');
    const post = await makePost(world);
    world.draw = () => post.render();
  }
  say('');
  const warm = await world.warmUp();
  veil.style.opacity = '0';
  world.start();
  window.__sfp = { ready: true, world, director, input, score, ocean, island, kraken, forest, info: { hours: world.hours, warmSeconds: +warm.toFixed(1) }, stats: () => ({ ...world.stats(), mode: director.S.mode }) };
}

boot().catch((e) => {
  console.error(e);
  // no WebGPU: say so plainly, over the poster
  veil.classList.add('still');
  say(e && e.code === 'no-webgpu' ? 'this piece needs a browser with WebGPU (Chrome, Edge, or Safari 26)' : String(e && e.message || e));
  veil.style.opacity = '1';
  window.__sfp = { ready: false, error: String(e && e.stack || e) };
});
