// The island's test page: the island under the engine's sky, on the sea, where the piece puts it.
// Address switches (beside the world's own: time, clouds, weather, cam, fov, freeze):
//   ?sea=0                no sea (the island alone; its rock is wetted as if the sea stood at rest at y = 0)
//   ?at=x,y,z             where the island's middle is (the piece's: 0,0,-38)
//   ?lift=4 ?pitch=3 ?roll=0      the island raised (metres) and tilted (degrees, nose up / to the right), held
//   ?rise=6,2.3           ... reached from rest over 2.3 s starting 6 s after the page is ready (else at once)
//   ?shadows=1            the sun casts shadows (as the piece sets them up when its trees are in)
//   ?post=1               the piece's finishing chain (ambient occlusion, bloom, anti-aliasing)
//   ?pools=0 ?boulders=0  leave those out
//   ?orbit=deg            the piece's asleep orbit (290 m round the island, 30 m up) at that bearing, when no ?cam
//   ?debug=albedo|base|detail|normal|layers|steep|wet     one part of the ground's material by itself (ground.js)
//   ?tone=none            no tone curve: with ?debug=albedo the picture is the ground's colour as stored (sRGB)
import { bootWorld, THREE } from '../world.js';
import { makeIsland } from './index.js';

const canvas = document.getElementById('view'), veil = document.getElementById('veil');

async function boot() {
  const world = await bootWorld({ canvas });
  const { camera, scene, params } = world;
  if (params.get('tone') === 'none') world.renderer.toneMapping = THREE.NoToneMapping;
  const num = (k, d) => (params.has(k) && params.get(k) !== '' && isFinite(+params.get(k)) ? +params.get(k) : d);
  const vec = (k, d) => { const a = (params.get(k) || '').split(',').map(Number); return a.length === 3 && a.every(isFinite) ? new THREE.Vector3(...a) : d; };

  let ocean = null;
  if (params.get('sea') !== '0') {
    const { makeOcean } = await import('../ocean/index.js');
    ocean = await makeOcean(world, { tier: params.get('seaTier') || 'full' });
    world.onFrame((dt, t) => ocean.update(dt, t));
  }
  if (params.get('shadows') === '1') {
    const { renderer, sun } = world;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0003;
    sun.shadow.normalBias = 0.04;
    Object.assign(sun.shadow.camera, { left: -80, right: 80, top: 80, bottom: -80, near: 1, far: 280 });
    sun.shadow.camera.updateProjectionMatrix();
  }

  const t0 = performance.now();
  const island = await makeIsland(world, { sea: ocean, pools: params.get('pools') !== '0', boulders: params.get('boulders') !== '0', debug: params.get('debug') || null });
  const loadSeconds = (performance.now() - t0) / 1000;
  // the stand-in for the animal under it: a carrier that lifts and tilts, the island on it
  const carrier = new THREE.Group();
  const home = vec('at', new THREE.Vector3(0, 0, -38));
  carrier.position.copy(home);
  carrier.add(island.group);
  scene.add(carrier);
  const lift = num('lift', 0), pitch = num('pitch', 0) * Math.PI / 180, roll = num('roll', 0) * Math.PI / 180;
  const rise = (params.get('rise') || '').split(',').map(Number);
  let tReady = null;
  world.onFrame((dt, t) => {
    let k = 1;
    if (rise.length === 2 && rise.every(isFinite)) {
      // timed from the moment the page is ready (the warm-up's frames advance the clock too)
      if (tReady == null && window.__sfp?.ready) tReady = t;
      const u = tReady == null ? 0 : Math.min(1, Math.max(0, (t - tReady - rise[0]) / rise[1]));
      k = u * u * (3 - 2 * u);
    }
    carrier.position.set(home.x, home.y + lift * k, home.z);
    carrier.rotation.set(-pitch * k, 0, -roll * k);
    carrier.updateMatrixWorld(true);
  });

  if (!world.hasFixedCamera) {
    const a0 = num('orbit', 30) * Math.PI / 180;
    world.onFrame((dt, t) => {
      const a = a0 + t * (Math.PI * 2) / 150;
      camera.position.set(home.x + Math.sin(a) * 290, 30, home.z + Math.cos(a) * 290);
      camera.lookAt(home.x, 13, home.z);
      if (camera.fov !== 33 && !params.has('fov')) { camera.fov = 33; camera.updateProjectionMatrix(); }
    });
  }
  if (params.get('post') === '1') {
    const { makePost } = await import('../post.js');
    const post = await makePost(world);
    world.draw = () => post.render();
  }
  const warm = await world.warmUp();
  veil.style.opacity = '0';
  world.start();
  window.__sfp = {
    ready: true, world, island, ocean, carrier, THREE,
    info: { hours: world.hours, loadSeconds: +loadSeconds.toFixed(2), warmSeconds: +warm.toFixed(1), triangles: island.ground.geometry.index.count / 3 },
    stats: () => ({ ...world.stats(), shoreMs: island.shore.ms }),
  };
}

boot().catch((e) => {
  console.error(e);
  veil.textContent = String(e && e.message || e);
  veil.style.opacity = '1';
  window.__sfp = { ready: false, error: String(e && e.stack || e) };
});
