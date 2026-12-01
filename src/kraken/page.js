// The kraken's test page: the animal alone under the engine's sky.
// Address switches (beside the world's own: time, clouds, weather, cam, fov, freeze):
//   ?scale=450            the uniform scale (life size is 1; the module's own default when absent)
//   ?pose=asleep|up|bind  a held pose: asleep (the default), arms up (awake, flushed), or the glb's own bind pose
//   ?wake= ?rise= ?flush= ?lift=    each 0..1, over what ?pose sets       ?eye=0..1  the lids, held (else they follow wake)
//   ?tint=r,g,b           the skin's tint as multipliers, held (else it follows flush)
//   ?display=dark:1,spots:0.5       the skin's display keys, straight
//   ?reach=x,y,z          a point on the sea one raised arm reaches for       ?look=x,y,z  a point the eyes hold
//   ?night=1              the skin's photophores are told it is dark (they glow only then)
//   ?glb=<path>           another creature file than the default (a path in the engine's tree)
//   ?tone=agx|neutral     another tone curve than the world's, on this page only
//   ?hide=sucker,head     leave out the meshes whose material name holds one of these words
//   ?shadows=1            the world's key light casts shadows on the animal (the world's light casts none by itself)
//   ?plane=1              a flat translucent sheet at y = 0, the waterline (a test aid; the sea is another module)
//   ?runtime=1            instead of the kraken: the creature as its own runtime moves it, at life size on y = 0
//                         (?coat=<path> a coat file on it)
import { bootWorld, THREE, host } from '../world.js';
import { makeKraken } from './index.js';

const canvas = document.getElementById('view'), veil = document.getElementById('veil');

async function boot() {
  const world = await bootWorld({ canvas });
  const { camera, scene, params } = world;
  const has = (k) => params.has(k) && params.get(k) !== '';
  // ?tone=agx|neutral : another tone curve than the world's, to compare the skin's colour under each
  const TONE = { agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping, aces: THREE.ACESFilmicToneMapping };
  if (TONE[params.get('tone')] != null) world.renderer.toneMapping = TONE[params.get('tone')];
  const num = (k, d) => (has(k) && isFinite(+params.get(k)) ? +params.get(k) : d);
  const vec = (k) => { const a = (params.get(k) || '').split(',').map(Number); return a.length === 3 && a.every(isFinite) ? new THREE.Vector3(...a) : null; };

  let kraken = null, oct = null;
  const pose = params.get('pose') || 'asleep';
  if (params.get('runtime') === '1') {
    // the bestiary runtime by itself: its resting pose on the ground, its arms' life, its breath and its saccades
    const glb = params.get('glb') || 'work/bestiary/octopus/octopus.glb', coat = params.get('coat');
    await host.prime(coat ? [glb, coat] : [glb]);
    const Bestiary = await host.loadModule('eidoverse/bestiary/runtime/bestiary.js');
    oct = await Bestiary.create({ ...(has('glb') ? { path: glb } : { species: 'octopus' }), seed: 3, auto: false, ...(coat ? { coat: { path: coat } } : {}) });
    scene.add(oct.group);
    if (has('display')) oct.setDisplay(Object.fromEntries(params.get('display').split(',').map((s) => s.split(':')).map(([k, v]) => [k, +v])));
    world.onFrame((dt, t) => oct.update(t));
  } else {
    kraken = await makeKraken(world, { scale: has('scale') ? num('scale') : undefined, glb: params.get('glb') || undefined });
    const base = pose === 'up' ? { wake: 1, rise: 1, flush: 1 } : pose === 'bind' ? { bind: true, wake: 1, flush: 1 } : { wake: 0, rise: 0, flush: 0 };
    for (const k of ['wake', 'rise', 'flush', 'lift', 'eye']) if (has(k)) base[k] = num(k, 0);
    if (has('display')) base.display = Object.fromEntries(params.get('display').split(',').map((s) => s.split(':')).map(([k, v]) => [k, +v]));
    if (has('tint')) base.tint = params.get('tint').split(',').map(Number);
    if (has('reach')) base.reach = vec('reach');
    if (has('look')) base.look = vec('look');
    kraken.set(base);
    if (params.get('night') === '1') kraken.oct.uniforms.night.value = 1;
    world.onFrame((dt, t) => kraken.update(dt, t));
  }
  // ?hide=sucker,head : leave out the meshes whose material name holds one of these words (to time each shader)
  if (has('hide')) {
    const words = params.get('hide').split(',');
    (kraken ? kraken.group : oct.group).traverse((o) => { if (o.isMesh && words.some((w) => o.material.name.includes(w))) o.visible = false; });
  }

  if (params.get('plane') === '1') {
    // the waterline: a translucent disc 1 km across with a ring every 100 m (the first at 100 m from the middle)
    const flat = (geo, color, opacity, order) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide }));
      m.rotation.x = -Math.PI / 2;
      m.renderOrder = order;
      scene.add(m);
    };
    flat(new THREE.CircleGeometry(500, 128), 0x1d4a66, num('planeOpacity', 0.42), 5);
    for (let r = 100; r <= 500; r += 100) flat(new THREE.RingGeometry(r - 0.6, r + 0.6, 192), 0xdfeaf0, 0.55, 6);
  }

  // ?shadows=1 : the world's key light casts shadows on the animal (a test: the world's light casts none by itself).
  // The creature's runtime fits the light's shadow frustum to the animal; that has to happen after the sky has placed
  // the light and before the draw, so here it rides the world's draw hook.
  if (params.get('shadows') === '1' && kraken) {
    world.renderer.shadowMap.enabled = true;
    world.sun.castShadow = true;
    world.sun.shadow.mapSize.set(4096, 4096);
    world.draw = async () => { kraken.oct.fitShadow(world.sun, 1.05); await world.renderer.renderAsync(scene, camera); };
  }

  if (!world.hasFixedCamera) world.onFrame((dt, t) => { const a = t * 0.05; camera.position.set(Math.sin(a) * 600, 220, Math.cos(a) * 600); camera.lookAt(0, 0, 0); });
  // how long each of the first frames took (milliseconds between one frame's start and the next): the long ones are
  // the shaders being compiled
  const long = [];
  let before = performance.now();
  world.onFrame(() => { const now = performance.now(); if (now - before > 250 && long.length < 40) long.push(Math.round(now - before)); before = now; });
  await world.frame(0.016);
  veil.style.opacity = '0';
  world.start();

  // frames really drawn per second of wall clock: one sample a second since boot (a still being saved stalls a
  // sample, so the middle sample is the fair number), and the seconds it took for the rate to pass 30
  const samples = [], booted = performance.now();
  let mark = [booted, world.frames], warm = null;
  setInterval(() => {
    const now = performance.now(), rate = (world.frames - mark[1]) * 1000 / (now - mark[0]);
    samples.push(rate);
    if (warm == null && rate > 30) warm = (mark[0] - booted) / 1000;
    mark = [now, world.frames];
  }, 1000);
  const stats = () => {
    const s = samples.slice(Math.ceil((warm ?? 0) + 1)).sort((a, b) => a - b);
    return { ...world.stats(), drawnMedian: s.length ? +s[s.length >> 1].toFixed(1) : null, drawnLeast: s.length ? +s[0].toFixed(1) : null, warmSeconds: warm == null ? null : +warm.toFixed(1), seconds: samples.length, longFramesMs: long };
  };
  window.__sfp = { ready: true, world, kraken, oct: oct || kraken.oct, THREE, info: { hours: world.hours, scale: kraken ? kraken.scale : 1, pose: kraken ? pose : 'runtime' }, stats };
}

boot().catch((e) => {
  console.error(e);
  veil.textContent = String(e && e.message || e);
  veil.style.opacity = '1';
  window.__sfp = { ready: false, error: String(e && e.stack || e) };
});
