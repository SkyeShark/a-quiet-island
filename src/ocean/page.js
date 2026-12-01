// The sea's test page: the ocean alone under the engine's sky.
// Address switches (beside the world's own: time, clouds, weather, cam, fov, freeze):
//   ?ocean=0                 no sea (the sky's own cost)
//   ?otier=full|light        the sea's quality tier
//   ?wind=60,7               the heading the wind blows toward (degrees from +Z toward +X) and its speed (m/s)
//   ?swell=325,0.7,10        the swell's heading, significant height (m) and period (s)
//   ?sea=0.5                 the sea state, 0..1
//   ?choppy=1                horizontal displacement, 0..1
//   ?look=normal|variance|held|foam|level|height|sunlit   show one quantity instead of the shaded sea
//   ?shadows=0               the sky's clouds do not shade the sea
//   ?tiling=plain            every patch read once, repeating (to compare with the lattice that hides the repeat)
//   ?buoys=1                 a line of floats riding the sea through heightAt
//   ?post=1                  draw through the piece's finishing chain (src/post.js); &ao=0 without its ambient
//                            occlusion, &bloom=0.25 its bloom strength
import { bootWorld } from '../world.js';
import { makeOcean } from './index.js';

const canvas = document.getElementById('view'), veil = document.getElementById('veil');

async function boot() {
  const world = await bootWorld({ canvas });
  const { camera, params } = world;
  const list = (k) => (params.get(k) || '').split(',').filter((s) => s !== '').map(Number);
  const num = (k, d) => (params.has(k) && isFinite(+params.get(k)) ? +params.get(k) : d);

  let ocean = null;
  if (params.get('ocean') !== '0') {
    const wind = list('wind'), swell = list('swell');
    ocean = await makeOcean(world, {
      tier: params.get('otier') || 'full',
      wind: { ...(wind.length > 0 && { dirDeg: wind[0] }), ...(wind.length > 1 && { speed: wind[1] }) },
      swell: { ...(swell.length > 0 && { dirDeg: swell[0] }), ...(swell.length > 1 && { height: swell[1] }), ...(swell.length > 2 && { period: swell[2] }) },
      seaState: num('sea', 0.5),
      choppy: num('choppy', 1),
      plainTiling: params.get('tiling') === 'plain',
      cloudShadows: params.get('shadows') !== '0',
      debug: params.get('look'),
    });
    world.onFrame((dt, t) => ocean.update(dt, t));
    // ?buoys=1: a line of floats kept on the surface by heightAt (half of each ball should always show)
    if (params.get('buoys') === '1') {
      const { THREE } = world;
      const ball = new THREE.SphereGeometry(0.35, 20, 12), paint = new THREE.MeshStandardNodeMaterial({ color: 0xd9541e, roughness: 0.5 });
      const floats = Array.from({ length: 24 }, (_, i) => { const m = new THREE.Mesh(ball, paint); m.position.set(6 + i * 2.5, 0, 9 + i * 1.7); world.scene.add(m); return m; });
      world.onFrame(() => { for (const m of floats) m.position.y = ocean.heightAt(m.position.x, m.position.z); });
    }
  }
  let orbit = !world.hasFixedCamera;                       // a slow circle until the address or a call places the camera
  world.onFrame((dt, t) => { if (!orbit) return; const a = t * 0.02; camera.position.set(Math.sin(a) * 120, 14, Math.cos(a) * 120); camera.lookAt(0, 2, 0); });

  if (params.get('post') === '1') {
    const { makePost } = await import('../post.js');
    const post = await makePost(world, { ao: { enabled: params.get('ao') !== '0' }, ...(params.has('bloom') && { bloom: { strength: num('bloom', 0.25) } }) });
    world.draw = () => post.render();
  }
  await world.frame(0.016);
  veil.style.opacity = '0';
  world.start();

  const queue = world.renderer.backend.device.queue;
  const halt = async () => { world.stop(); await new Promise((r) => setTimeout(r, 150)); };
  // One frame stepped by hand. Passes that redraw once per animation frame (a finishing chain's scene pass) are
  // told a new frame has begun, or they would hand back the picture of the last frame the browser itself began.
  const frame = (dt) => { world.renderer._nodes?.nodeFrame?.update(); return world.frame(dt); };
  const adapter = world.renderer.backend.adapter?.info ?? world.renderer.backend.device?.adapterInfo ?? {};
  window.__sfp = {
    ready: true, world, ocean,
    info: {
      hours: world.hours, tier: ocean?.tier, triangles: ocean?.triangles, sea: ocean?.describe(),
      adapter: `${adapter.vendor ?? '?'} ${adapter.architecture ?? ''} ${adapter.description ?? ''}`.trim(),
    },
    stats: world.stats,
    // advance the world by exact steps with the page's own clock stopped (for runs of evenly spaced stills)
    async step(seconds, frames = Math.max(1, Math.round(seconds * 60))) {
      await halt();
      for (let i = 0; i < frames; i++) await frame(seconds / frames);
      return +world.t.toFixed(3);
    },
    // Put the camera somewhere and / or change the hour (the sky's environment is baked again), then let it settle.
    // cam: [x, y, z, tx, ty, tz]. aim: { height, turn, down, at: [x, z] } places the eye at that height and looks
    // `turn` degrees round from the key light's bearing (0 toward the sun or moon, 180 away) and `down` degrees
    // below level.
    async set({ cam, aim, time, frames = 24 } = {}) {
      await halt();
      if (cam || aim) orbit = false;
      if (time !== undefined) { world.sky.setTime(time); await frame(1 / 60); await world.sky.bakeEnv(); }
      if (cam) { camera.position.set(cam[0], cam[1], cam[2]); camera.lookAt(cam[3], cam[4], cam[5]); }
      if (aim) {
        const key = world.sun.position, bearing = Math.atan2(key.z, key.x) + (aim.turn ?? 0) * Math.PI / 180, down = (aim.down ?? 6) * Math.PI / 180;
        camera.position.set(aim.at?.[0] ?? 0, aim.height ?? 3, aim.at?.[1] ?? 0);
        camera.lookAt(camera.position.x + Math.cos(bearing) * Math.cos(down) * 100, camera.position.y - Math.sin(down) * 100, camera.position.z + Math.sin(bearing) * Math.cos(down) * 100);
      }
      for (let i = 0; i < frames; i++) await frame(1 / 60);
      await queue.onSubmittedWorkDone();
      return { t: +world.t.toFixed(2), sun: world.sky.sunDir.toArray().map((v) => +v.toFixed(3)), moon: world.sky.moonDir.toArray().map((v) => +v.toFixed(3)) };
    },
    // Milliseconds a frame takes with the GPU's work finished, clock stopped: the whole frame, the frame without
    // the sea, and the sea's compute alone. Each is the quickest of several batches, because the GPU is shared and
    // another job's burst lengthens a batch.
    async bench(frames = 40, batches = 6) {
      await halt();
      const time = async (fn) => {
        for (let i = 0; i < 20; i++) await fn();
        let best = Infinity;
        for (let b = 0; b < batches; b++) {
          await queue.onSubmittedWorkDone();
          const t0 = performance.now();
          for (let i = 0; i < frames; i++) await fn();
          await queue.onSubmittedWorkDone();
          best = Math.min(best, (performance.now() - t0) / frames);
        }
        return +best.toFixed(2);
      };
      const out = { frame: await time(() => frame(1 / 60)) };
      if (ocean) {
        out.compute = await time(async () => ocean.update(1 / 60, world.t));
        ocean.group.visible = false;
        out.frameSeaHidden = await time(() => frame(1 / 60));
        ocean.group.visible = true;
      }
      out.fps = +(1000 / out.frame).toFixed(1);
      return out;
    },
  };
}

boot().catch((e) => {
  console.error(e);
  veil.textContent = String(e && e.message || e);
  veil.style.opacity = '1';
  window.__sfp = { ready: false, error: String(e && e.stack || e) };
});
