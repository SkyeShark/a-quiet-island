// The forest's test page (pages/forest.html): the planted stand on a stand-in island, or one design alone.
//
//   ?view=stand             the stand on an analytic island of the piece's size (a test aid: the real ground is the island's)
//   ?view=species&d=pineOld one individual at the origin, as SeedThree's own ladder; &level=auto|LOD0|LOD1|LOD2|BB  &dist=25
//   ?view=empty             the stand-in island alone, to know what the forest adds to a frame
//   ?seed= ?trees= ?shrubs= ?heath= ?quality=high|low ?cardres=512 ?fullcards=0|1 ?crossed=0|1 (the card rung, over the quality's)
//   ?wind=0.5 ?winddir=20 ?windspeed=1      the wind; ?prevailing=20 the wind that shaped the trees
//   ?shadow=0               no sun shadow  ?shadowmap=4096    ?post=0  without the piece's finishing chain (src/post.js)
//   ?lift=4 ?turn=30 ?breathe=1             move what carries the forest, to see it follow
//   ?assets=<url>&assetsext=webp            read the species' maps from another copy (the published build's)
import { bootWorld, THREE } from '../world.js';
import { makeForest, makeSpecimen, setupSunShadow, useAssets, DESIGNS, QUALITY } from './index.js';

// the stand-in ground's own maps: SeedThree's grass and rock, straight from the checkout
const groundMaps = new THREE.TextureLoader();
async function groundMap(name, srgb) {
  const tex = await groundMaps.loadAsync(new URL(`../../seedthree/assets/ground/${name}`, import.meta.url).href);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 8;
  return tex;
}

const canvas = document.getElementById('view'), veil = document.getElementById('veil');
const say = (s) => { veil.textContent = s; };

// A stand-in for the island: a cap about 110 m by 90 m and 35 m high with two crests, a saddle and a hollow.
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function standInHeight(x, z) {
  const r = Math.hypot(x / 55, z / 45);
  const cap = Math.max(0, 1 - r * r);
  const crests = 0.8 * Math.exp(-((x + 15) ** 2 + (z - 5) ** 2) / 380) + 0.55 * Math.exp(-((x - 22) ** 2 + (z + 9) ** 2) / 260)
    - 0.22 * Math.exp(-((x - 4) ** 2 + (z + 16) ** 2) / 150);
  const lumps = Math.sin(x * 0.23 + 1.3) * Math.cos(z * 0.19 - 0.4) + 0.6 * Math.sin(x * 0.51 - z * 0.43);
  return r < 1 ? 35 * Math.pow(cap, 0.7) * (0.3 + 0.7 * Math.min(1, crests + 0.2)) + 0.9 * lumps * cap - 0.3 : -3 * Math.min(1, (r - 1) * 4) - 0.3;
}
const standInMask = (x, z) => 1 - smooth(0.8, 0.95, Math.hypot(x / 55, z / 45));

async function standInGround(heightAt, maskAt, { half = 75, step = 1 } = {}) {
  const n = Math.round((2 * half) / step);
  const geo = new THREE.PlaneGeometry(2 * half, 2 * half, n, n);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const soil = new Float32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    pos.setY(i, heightAt(x, z));
    soil[i] = maskAt(x, z);
  }
  geo.setAttribute('aSoil', new THREE.BufferAttribute(soil, 1));
  geo.computeVertexNormals();
  const [grass, grassR, rock, rockR] = await Promise.all([groundMap('grass_albedo.png', true), groundMap('grass_roughness.png', false), groundMap('rock_albedo.png', true), groundMap('rock_roughness.png', false)]);
  const { texture, positionWorld, attribute, mix, normalWorld } = THREE;
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0 });
  const k = attribute('aSoil', 'float').mul(normalWorld.y.smoothstep(0.72, 0.9));
  const uvG = positionWorld.xz.div(3.5), uvR = positionWorld.xz.div(8);
  mat.colorNode = mix(texture(rock, uvR).rgb.mul(0.8), texture(grass, uvG).rgb.mul(0.75), k);
  mat.roughnessNode = mix(texture(rockR, uvR).g, texture(grassR, uvG).g, k);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  return mesh;
}

async function boot() {
  const world = await bootWorld({ canvas });
  const { scene, camera, renderer, params } = world;
  const num = (k, d) => (params.has(k) && params.get(k) !== '' && isFinite(+params.get(k)) ? +params.get(k) : d);
  const view = params.get('view') || 'stand';
  if (params.get('shadow') !== '0') setupSunShadow(world, { radius: view === 'species' ? 40 : 80, mapSize: num('shadowmap', undefined) });
  if (params.get('assets')) useAssets(new URL(params.get('assets'), location.href).href, { ext: params.get('assetsext') || 'png' });
  const quality = { ...QUALITY[params.get('quality') || 'high'] };
  if (params.has('cardres')) quality.cardRes = num('cardres', quality.cardRes);
  if (params.has('fullcards')) quality.fullCards = params.get('fullcards') === '1';
  if (params.has('crossed')) quality.crossedCards = params.get('crossed') === '1';

  const carrier = new THREE.Group(); // what the piece will move: the island's cap
  scene.add(carrier);
  let part, info;
  const tour = []; // camera stops for a run of stills: __sfp.next() moves to the next one
  if (view === 'species') {
    const name = params.get('d') || 'pineOld';
    say(`growing ${name}`);
    // &p= &f= &look= : JSON merged over the design's params, foliage and look, for trying a shape without editing it
    const json = (k) => (params.get(k) ? JSON.parse(params.get(k)) : null);
    const base = DESIGNS[name];
    const design = base && (json('p') || json('f') || json('look') || params.has('seed'))
      ? { ...base, seed: num('seed', base.seed), params: { ...base.params, ...json('p') }, foliage: { ...base.foliage, ...json('f') }, look: (base.look || json('look')) ? { ...base.look, ...json('look') } : undefined }
      : name;
    part = await makeSpecimen(world, { design, quality, level: params.get('level') || 'auto' });
    scene.add(part.group);
    carrier.add(await standInGround(() => 0, () => 1, { half: 60, step: 4 }));
    const h = part.entry.height, r = part.entry.boxRadius, dist = num('dist', 25), az = (num('az', 35) * Math.PI) / 180;
    const from = (d, y, ty, a = az) => [Math.cos(a) * d, y, Math.sin(a) * d, 0, ty, 0];
    // the whole plant from two sides, then its stem from close, then its foliage from close
    if (h > 2.5) tour.push(from(dist, 1.7 + h * 0.1, h * 0.5), from(dist, 1.7 + h * 0.1, h * 0.5, az + 2.2), from(Math.max(2.2, r * 0.9), 1.6, 1.5), from(Math.max(4, r * 1.6), h * 0.55, h * 0.72, az + 0.6));
    else tour.push(from(dist, 0.35 * dist, h * 0.5), from(dist, 0.35 * dist, h * 0.5, az + 2.2), from(Math.max(0.9, r * 1.1), h * 0.45, h * 0.25), from(Math.max(1, r * 1.3), h * 1.6, h * 0.8, az + 0.6));
    info = part.stats();
  } else {
    const sea = new THREE.Mesh(new THREE.CircleGeometry(6000, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardNodeMaterial({ color: 0x0b2030, roughness: 0.18, metalness: 0 }));
    scene.add(sea);
    carrier.add(await standInGround(standInHeight, standInMask));
    part = view === 'empty' ? { group: new THREE.Group(), update() {}, setWind() {}, stats: () => ({}) } : await makeForest(world, {
      heightAt: standInHeight, mask: standInMask, bounds: { minX: -55, maxX: 55, minZ: -45, maxZ: 45 },
      seed: num('seed', 1), trees: num('trees', undefined), shrubs: num('shrubs', undefined), heath: num('heath', undefined),
      windDeg: num('prevailing', 20), quality,
      onStage: (name, i, of) => say(`growing ${name}  ${i + 1} / ${of}`),
    });
    carrier.add(part.group);
    const az = (num('az', 68) * Math.PI) / 180, around = (d, y) => [Math.cos(az) * d, y, Math.sin(az) * d, 0, 15, 0];
    tour.push(around(150, 30), around(400, 60), around(600, 80), around(85, 9), around(260, 190));
    part.setWind({ dirDeg: num('winddir', num('prevailing', 20)) });
    info = part.stats();
  }
  let stop = 0;
  const go = (i) => { const c = tour[i % tour.length]; camera.position.set(c[0], c[1], c[2]); camera.lookAt(c[3], c[4], c[5]); return i % tour.length; };
  if (!world.hasFixedCamera) go(num('stop', 0));
  part.setWind({ strength: num('wind', 0.5), speed: num('windspeed', 1) });

  carrier.position.y = num('lift', 0);
  carrier.rotation.y = (num('turn', 0) * Math.PI) / 180;
  const breathe = num('breathe', 0);
  world.onFrame((dt, t) => {
    if (breathe) carrier.position.y = num('lift', 0) + breathe * Math.sin(t * 0.9);
    part.update(dt, t);
  });

  if (params.get('post') !== '0') { // as the piece itself draws: through its finishing chain unless told not to
    const { makePost } = await import('../post.js');
    const post = await makePost(world);
    world.draw = () => post.render();
  }
  say('');
  await world.frame(0.016);
  veil.style.opacity = '0';
  world.start();
  // frames drawn one after another, the GPU drained after each: what a whole frame costs (its CPU work and its GPU
  // work, end to end) when nothing paces it
  const bench = async (n = 120) => {
    world.stop();
    await new Promise((r) => setTimeout(r, 50));
    const queue = renderer.backend.device.queue;
    await world.frame(1 / 60); await queue.onSubmittedWorkDone();
    const t0 = performance.now();
    for (let i = 0; i < n; i++) { await world.frame(1 / 60); await queue.onSubmittedWorkDone(); }
    const ms = (performance.now() - t0) / n;
    // one frame's own counts (three clears them on every animation tick, not per draw): the sun's shadow pass included
    renderer.info.autoReset = false;
    renderer.info.reset();
    await world.frame(1 / 60);
    const counts = { drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles, passes: renderer.info.render.frameCalls };
    renderer.info.autoReset = true;
    world.start();
    return { msPerFrame: +ms.toFixed(2), fps: +(1000 / ms).toFixed(0), ...counts };
  };
  const measured = [];
  // One frame at a chosen moment of the wind, for runs of stills at an even pace: the page's own loop stops, and the
  // clock three's shader time runs on (its node frame, stepped by the browser's animation ticks) is held at `seconds`.
  let held = null;
  const step = async (seconds) => {
    world.stop();
    const clock = renderer._nodes?.nodeFrame;
    if (clock && !held) { held = clock.time; clock.update = function update() { this.frameId++; }; }
    if (clock) clock.time = held + seconds;
    await world.frame(1 / 30);
    return seconds;
  };
  window.__sfp = {
    ready: true, world, part, bench, info, stats: () => ({ ...world.stats(), measured, forest: part.stats() }),
    next: () => go(++stop),                                  // the next camera stop
    step,
    // what a frame costs from the present stop, kept for stats(): the frames the page's own loop finishes in two
    // seconds (the browser's animation ticks pace it), then the unpaced cost and one frame's counts
    measure: async (n = 60) => {
      const f0 = world.frames, t0 = performance.now();
      await new Promise((r) => setTimeout(r, 2000));
      const loopFps = +((world.frames - f0) / ((performance.now() - t0) / 1000)).toFixed(0);
      const f = part.stats();
      measured.push({ stop: stop % tour.length, loopFps, ...(await bench(n)), lod2Now: f.lod2Now, impostors: f.impostorSlots });
    },
    hour: async (h) => { world.sky.setTime(h); world.sky.update(world.t); await world.sky.bakeEnv(); return h; },
  };
}

boot().catch((e) => {
  console.error(e);
  say(String(e && e.message || e));
  veil.style.opacity = '1';
  window.__sfp = { ready: false, error: String(e && e.stack || e) };
});
