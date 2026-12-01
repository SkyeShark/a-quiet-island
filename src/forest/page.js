// The forest's test page (pages/forest.html): the forest planted on the island, one design alone, or the bake.
//
//   ?view=island            the island (src/island/) with the forest planted from its cover masks (the default)
//   ?view=empty             the island alone, to know what the forest adds to a frame
//   ?view=species&d=pineOld one individual at the origin, grown in the page, as SeedThree's own ladder;
//                           &level=auto|LOD0|LOD1|LOD2|BB  &dist=25  &p= &f= &look= (JSON over the design's params,
//                           foliage, look)
//   ?view=bake&quality=full[&designs=a,b]   grow and bake each design and hand its record to the bake driver
//                           (window.__bakeOut(name, base64), set by the driver), one design at a time
//   ?quality=full|light|auto   the forest's tier        ?live=1  grow and bake in the page instead of loading the bake
//   ?seed= ?trees= ?scrub= ?shrubs= ?heath=   ?wind=0.5 ?winddir=0 ?windspeed=1   ?prevailing=0 (the wind that shaped the trees)
//   ?at=x,y,z               where the island's middle stands (the piece: 0,0,-38)   ?shadow=0  ?post=0
//   ?lift=4 ?pitch=3 ?turn=30 ?breathe=1    move what carries the island, to see the forest follow
//   ?stop=0..                the camera stops (next()): the asleep orbit, the eye shot, the wide shot, a near look
//   ?assets=<url>&assetsext=webp   read the species' maps (live) from another copy
import { bootWorld, THREE } from '../world.js';
import { makeForest, makeSpecimen, setupSunShadow, useAssets, bakeDesign, DESIGNS, SKERRY_MIX } from './index.js';

const canvas = document.getElementById('view'), veil = document.getElementById('veil');
const say = (s) => { veil.textContent = s; };

// A plain ground for one design: SeedThree's grass, straight from the checkout.
async function plainGround() {
  const tex = await new THREE.TextureLoader().loadAsync(new URL('../../seedthree/assets/ground/grass_albedo.png', import.meta.url).href);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.95 });
  mat.colorNode = THREE.texture(tex, THREE.positionWorld.xz.div(3.5)).rgb.mul(0.75);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(120, 120).rotateX(-Math.PI / 2), mat);
  mesh.receiveShadow = true;
  return mesh;
}

// bytes -> base64, through the browser's own encoder
const base64 = (bytes) => new Promise((resolve) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).slice(String(r.result).indexOf(',') + 1));
  r.readAsDataURL(new Blob([bytes]));
});

async function boot() {
  const world = await bootWorld({ canvas });
  const { scene, camera, renderer, params } = world;
  const num = (k, d) => (params.has(k) && params.get(k) !== '' && isFinite(+params.get(k)) ? +params.get(k) : d);
  const view = params.get('view') || 'island';
  const quality = params.get('quality') || 'auto';
  if (params.get('assets')) useAssets(new URL(params.get('assets'), location.href).href, { ext: params.get('assetsext') || 'png' });

  if (view === 'bake') {
    const ids = (params.get('designs') || Object.keys(DESIGNS).join(',')).split(',').filter(Boolean);
    const baked = [];
    for (const [i, id] of ids.entries()) {
      say(`baking ${id}  ${i + 1} / ${ids.length}`);
      const b = await bakeDesign(world, id, { quality });
      if (window.__bakeOut) {
        await window.__bakeOut(`${id}/meta.json`, await base64(new TextEncoder().encode(JSON.stringify(b.record.meta))));
        for (const a of b.record.arrays) await window.__bakeOut(`${id}/${a.name}.rgba`, await base64(a.data));
      }
      baked.push(b.stats);
      b.dispose();
    }
    window.__sfp = { ready: true, world, info: { baked }, stats: () => ({ baked }) };
    return;
  }

  if (params.get('shadow') !== '0') setupSunShadow(world, { radius: view === 'species' ? 40 : 80, mapSize: num('shadowmap', undefined) });
  const carrier = new THREE.Group(); // what the piece moves: the animal's mount
  scene.add(carrier);
  let part, info, later = null, post = null;
  const tour = []; // camera stops: [x, y, z, tx, ty, tz, fov]
  if (view === 'species') {
    const name = params.get('d') || 'pineOld';
    say(`growing ${name}`);
    const json = (k) => (params.get(k) ? JSON.parse(params.get(k)) : null);
    const base = DESIGNS[name];
    const design = base && (json('p') || json('f') || json('look') || params.has('seed'))
      ? { ...base, seed: num('seed', base.seed), params: { ...base.params, ...json('p') }, foliage: { ...base.foliage, ...json('f') }, look: (base.look || json('look')) ? { ...base.look, ...json('look') } : undefined }
      : name;
    part = await makeSpecimen(world, { design, quality, level: params.get('level') || 'auto' });
    scene.add(part.group);
    carrier.add(await plainGround());
    const h = part.entry.height, r = part.entry.boxRadius, dist = num('dist', 25), az = (num('az', 35) * Math.PI) / 180;
    const from = (d, y, ty, a = az) => [Math.cos(a) * d, y, Math.sin(a) * d, 0, ty, 0, 42];
    if (h > 2.5) tour.push(from(dist, 1.7 + h * 0.1, h * 0.5), from(dist, 1.7 + h * 0.1, h * 0.5, az + 2.2), from(Math.max(2.2, r * 0.9), 1.6, 1.5), from(Math.max(4, r * 1.6), h * 0.55, h * 0.72, az + 0.6));
    else tour.push(from(dist, 0.35 * dist, h * 0.5), from(dist, 0.35 * dist, h * 0.5, az + 2.2), from(Math.max(0.9, r * 1.1), h * 0.45, h * 0.25), from(Math.max(1, r * 1.3), h * 1.6, h * 0.8, az + 0.6));
    info = part.stats();
  } else {
    say('the island');
    const { makeIsland } = await import('../island/index.js');
    const island = await makeIsland(world);
    const at = (params.get('at') || '0,0,0').split(',').map(Number);
    island.group.position.set(at[0] || 0, at[1] || 0, at[2] || 0);
    carrier.add(island.group);
    const c = island.group.position;
    const grow = () => makeForest(world, {
      heightAt: island.heightAt, cover: island.cover, bounds: island.bounds,
      seed: num('seed', 7), trees: num('trees', undefined), scrub: num('scrub', undefined), shrubs: num('shrubs', undefined), heath: num('heath', undefined),
      windDeg: num('prevailing', 0), quality, live: params.get('live') === '1', nightFill: params.get('nightfill') !== '0',
      // ?mix=pineOld,juniper: only those designs (their weights as in the skerry's mix)
      mix: params.get('mix') ? SKERRY_MIX.filter((m) => params.get('mix').split(',').includes(m.design)) : undefined,
      onStage: (name, i, of) => say(`${name}  ${i} / ${of}`),
    });
    const none = { group: new THREE.Group(), update() {}, setWind() {}, stats: () => ({}), gpuMemory: () => ({}) };
    part = view === 'empty' ? none : await grow();
    island.group.add(part.group);
    // the forest made once everything else is drawn and warm: what it adds alone (its load, then the frames that
    // compile its materials, each drained on the GPU). compile: 'ahead' builds its pipelines first as the piece does
    // (post.js compile: `buildMs` is the part that holds the main thread, `compileMs` the whole wait), true through
    // three's own compileAsync.
    later = async (frames = 8, { compile = false } = {}) => {
      const a = performance.now();
      const f = await grow();
      const made = performance.now() - a;
      island.group.add(f.group);
      part = f;
      world.stop();
      const programs0 = renderer.info.memory.programs;
      let compileMs = null, buildMs = null;
      if (compile === 'ahead' && post) {
        const b = performance.now();
        const done = post.compile(f.group);
        buildMs = Math.round(performance.now() - b);
        await done;
        compileMs = Math.round(performance.now() - b);
      } else if (compile) { const b = performance.now(); await renderer.compileAsync(scene, camera); compileMs = Math.round(performance.now() - b); }
      const times = [];
      for (let i = 0; i < frames; i++) {
        const b = performance.now();
        await world.frame(1 / 60);
        await renderer.backend.device.queue.onSubmittedWorkDone();
        times.push(Math.round(performance.now() - b));
      }
      world.start();
      return { madeMs: Math.round(made), buildMs, compileMs, frames: times, programs: [programs0, renderer.info.memory.programs], stats: { ...f.stats(), designs: undefined }, gpu: f.gpuMemory() };
    };
    // the piece's three shots, about this island: the asleep orbit (290 m round it, 30 m up, a 33 degree lens), the
    // eye shot (low over the water 140 m off its bow, a 20 degree lens), the wide shot (640 m out, 96 m up, 36 degrees);
    // then a look along the bow from 60 m
    const az = (num('az', 200) * Math.PI) / 180;
    const round = (d, y, ty, fov, a = az) => [c.x + Math.sin(a) * d, y, c.z + Math.cos(a) * d, c.x, ty, c.z, fov];
    tour.push(round(290, 30, 13, 33), [c.x - 31, 9, c.z + 192, c.x + 11, 4, c.z + 67, 20], round(640, 96, 42, 36), [c.x - 20, 6, c.z + 115, c.x, 6, c.z + 30, 30]);
    part.setWind({ dirDeg: num('winddir', num('prevailing', 0)) });
    info = part.stats();
  }
  let stop = 0;
  const go = (i) => {
    const s = tour[i % tour.length];
    camera.position.set(s[0], s[1], s[2]);
    camera.lookAt(s[3], s[4], s[5]);
    if (!params.has('fov')) { camera.fov = s[6]; camera.updateProjectionMatrix(); }
    return i % tour.length;
  };
  if (!world.hasFixedCamera) go(num('stop', 0));
  part.setWind({ strength: num('wind', 0.5), speed: num('windspeed', 1) });

  // what carries the island: lifted, pitched and turned as the animal under it moves
  const lift = num('lift', 0), pitch = (num('pitch', 0) * Math.PI) / 180, breathe = num('breathe', 0);
  carrier.rotation.y = (num('turn', 0) * Math.PI) / 180;
  const pose = (t) => {
    const k = breathe ? 0.5 - 0.5 * Math.cos(t * 0.9) : 1;
    carrier.position.y = lift * k;
    carrier.rotation.x = pitch * k;
  };
  pose(0);
  world.onFrame((dt, t) => {
    pose(t);
    part.update(dt, t);
  });

  if (params.get('post') !== '0') { // as the piece itself draws: through its finishing chain unless told not to
    const { makePost } = await import('../post.js');
    post = await makePost(world);
    world.draw = () => post.render();
  }
  say('');
  const t0 = performance.now();
  // ?probe=6: the first frames one by one, each drained on the GPU, before the warm-up: what compiling costs
  const firstFrames = [];
  for (let i = 0; i < num('probe', 0); i++) {
    const a = performance.now();
    await world.frame(1 / 60);
    await renderer.backend.device.queue.onSubmittedWorkDone();
    firstFrames.push(Math.round(performance.now() - a));
  }
  const warm = await world.warmUp();
  info = { ...info, warmSeconds: +warm.toFixed(1), bootSeconds: +(t0 / 1000).toFixed(1), firstFrames };
  veil.style.opacity = '0';
  world.start();
  // frames drawn one after another, the GPU drained after each: what a whole frame costs (its CPU work and its GPU
  // work, end to end) when nothing paces it
  const bench = async (n = 120) => {
    world.stop();
    await new Promise((r) => setTimeout(r, 50));
    const queue = renderer.backend.device.queue;
    await world.frame(1 / 60); await queue.onSubmittedWorkDone();
    const t1 = performance.now();
    for (let i = 0; i < n; i++) { await world.frame(1 / 60); await queue.onSubmittedWorkDone(); }
    const ms = (performance.now() - t1) / n;
    renderer.info.autoReset = false;
    renderer.info.reset();
    await world.frame(1 / 60);
    const counts = { drawCalls: renderer.info.render.drawCalls, triangles: renderer.info.render.triangles };
    renderer.info.autoReset = true;
    world.start();
    return { msPerFrame: +ms.toFixed(2), ...counts };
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
    ready: true, world, part, bench, info, carrier, addForest: (...a) => later?.(...a),
    stats: () => ({ ...world.stats(), measured, forest: part.stats(), gpu: part.gpuMemory?.(), mem: renderer.info.memory }),
    next: () => go(++stop),
    go: (i) => go((stop = i)),
    step,
    measure: async (n = 60) => {
      const f = part.stats();
      measured.push({ stop: stop % tour.length, ...(await bench(n)), lod2Now: f.lod2Now, impostors: f.impostorSlots });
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
