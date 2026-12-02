// The world every page of this piece starts from: the renderer, a scene and camera, the key lights, and the engine's
// Earth sky (volumetric clouds, sun and moon, stars, weather), all on one clock.
//
//   const world = await bootWorld({ canvas, params });      // params: a URLSearchParams
//   world.onFrame((dt, t) => { ... });                      // your per-frame work, before the draw; may be async
//   world.start();
//
// Conventions: metres, y up, the sea's rest level is y = 0, the island's middle is the origin, the creature faces +Z.
// Address switches every page gets:
//   ?time=17.5            hour of day instead of the viewer's clock
//   ?clouds=cumulus       cumulus | stratus | cirrus | clear        ?weather=rain  (a weather state brings its own clouds)
//   ?tier=balanced|full   the sky's quality tier (balanced is the live default)
//   ?cam=x,y,z,tx,ty,tz   a fixed camera and its target, for stills   ?fov=42
//   ?freeze=12.5          hold the world's clock at that many seconds (stills that must match each other)
import { THREE, prime, env, loadScript, loadModule, libUrl } from './host.js';

export { THREE };
export const host = { prime, env, loadScript, loadModule, libUrl };

// onStage(name, done, of) is called as the world comes up (for a loading line): 'renderer', 'sky files' (per file), 'sky'.
export async function bootWorld({ canvas, params = new URLSearchParams(location.search), onStage = () => {} } = {}) {
  const num = (k, d) => (params.has(k) && params.get(k) !== '' && isFinite(+params.get(k)) ? +params.get(k) : d);
  if (!navigator.gpu) throw Object.assign(new Error('this piece needs WebGPU'), { code: 'no-webgpu' });
  onStage('renderer', 0, 1);
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  await renderer.init();
  if (!renderer.backend.isWebGPUBackend) throw Object.assign(new Error('this piece needs WebGPU'), { code: 'no-webgpu' });
  // A dense screen (a phone's, three device pixels to one) gets up to two device pixels a pixel, within about three
  // million pixels in all: at one, a phone's picture was soft. app.js draws fewer when the GPU cannot keep up.
  const sharpest = () => {
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    return Math.max(1, Math.min(devicePixelRatio || 1, 2, Math.sqrt(3.0e6 / Math.max(1, w * h))));
  };
  renderer.setPixelRatio(sharpest());
  // ?tone=agx renders through AgX (the creature creator's look-dev curve) instead of ACES, for comparing
  renderer.toneMapping = params.get('tone') === 'agx' ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  // The exposure follows the light, as a camera's would: under a high sun the picture takes in less. It is keyed to
  // the sun's strength (the sky sets it by the sun's height): 1 up to a low sun's, then falling with the square root
  // of the strength above that, to about 0.78 at noon, where the terrain tool's own render of this island (the same
  // camera, hour and sun) is that much darker than the page was without it. ?exposure=<number> holds it instead.
  const EXPOSE_FROM = 2.0;
  const exposeAsked = params.get('exposure');
  const held = exposeAsked !== null && exposeAsked !== '' && isFinite(+exposeAsked) ? +exposeAsked : null;
  const expose = (s) => held ?? (s > EXPOSE_FROM ? Math.sqrt(EXPOSE_FROM / s) : 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(num('fov', 42), 1, 0.5, 60000);
  const sun = new THREE.DirectionalLight(0xffffff, 3);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x334455, 1);
  scene.add(sun, sun.target, hemi);
  Object.assign(globalThis, { _s: scene, _c: camera, _r: renderer, _sun: sun, _hemi: hemi });

  const now = new Date();
  const hours = num('time', now.getHours() + now.getMinutes() / 60);

  // the sky: the engine's Earth package. A named weather state brings its own clouds, so it is only named on request.
  if ((params.get('tier') || 'balanced') === 'balanced') env.TIER = 'balanced';
  // ?env=NAME:value,NAME:value sets the engine's own switches (what its code reads with Deno.env.get), for bisecting
  for (const kv of (params.get('env') || '').split(',')) { const [k, v] = kv.split(':'); if (k && v !== undefined) env[k] = v; }
  await prime([
    'eidoverse/sky_worlds.js', 'eidoverse/sky_system.js', 'eidoverse/weather_system.js',
    'eidoverse/assets/sky/starmap_tycho_4k.jpg', 'eidoverse/assets/sky/moon_color_1k.jpg',
    'eidoverse/assets/sky/rain_streak.png', 'eidoverse/assets/particle_textures/trace_06.png',
  ], (done, of) => onStage('sky files', done, of));
  onStage('sky', 0, 1);
  loadScript('eidoverse/sky_worlds.js');
  const sky = await globalThis.makeSky({
    scene, camera, renderer, sun, hemi, world: 'earth', hours,
    clouds: params.get('clouds') || 'cumulus', weather: params.get('weather') || null, audio: false,
  });
  await sky.bakeEnv();

  function resize() {
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  addEventListener('resize', resize);
  resize();

  const fixed = (params.get('cam') || '').split(',').map(Number);
  const hasFixed = fixed.length === 6 && fixed.every(isFinite);
  if (hasFixed) { camera.position.set(fixed[0], fixed[1], fixed[2]); camera.lookAt(fixed[3], fixed[4], fixed[5]); }
  const freeze = params.has('freeze') ? num('freeze', 0) : null;

  const world = { THREE, renderer, scene, camera, sun, hemi, sky, hours, params, host, t: 0, frames: 0, fps: 0, hasFixedCamera: hasFixed, sharpest };
  const work = [];
  world.onFrame = (fn) => { work.push(fn); return world; };

  // one frame at a time: the sky and anything that computes on the GPU finish before the next frame begins
  world.frame = async (dt) => {
    world.t = freeze ?? world.t + dt;
    // a new frame for the node system: a scene pass (src/post.js) redraws once per frame id, and the renderer's own
    // loop only advances it on a browser animation frame, which a frame stepped by hand (warm-up, stills) never gets
    renderer._nodes?.nodeFrame?.update?.();
    for (const fn of work) await fn(dt, world.t);
    sky.update(world.t);
    renderer.toneMappingExposure = expose(sun.intensity);
    // the engine's own passes are asynchronous; the draw waits its turn behind them. world.draw replaces the plain
    // draw when a finishing chain is in use (src/post.js).
    await (world.draw ? world.draw() : renderer.renderAsync(scene, camera));
    world.frames++;
  };
  // The clock follows the wall: each frame advances it by the time since the previous frame STARTED, whatever the
  // GPU's pace (a frame still in flight is never doubled up; its time is counted by the next). world.fps counts the
  // frames actually drawn, over the last second.
  let lastStart = 0, busy = false, running = false, drawn = 0, since = 0;
  function tick(ms) {
    if (!running) return;
    requestAnimationFrame(tick);
    if (document.hidden) { lastStart = 0; return; }
    if (busy) return;
    const dt = lastStart ? Math.min(0.1, (ms - lastStart) / 1000) : 1 / 60;
    lastStart = ms; busy = true;
    world.frame(dt).catch((e) => { console.error(e); }).finally(() => {
      busy = false; drawn++;
      const now = performance.now();
      if (!since) since = now;
      if (now - since >= 1000) { world.fps = (drawn * 1000) / (now - since); drawn = 0; since = now; }
    });
  }
  // draw frames until the shaders are compiled and the pace has settled (or `limit` seconds pass); a page keeps its
  // veil up meanwhile, so nobody watches the first seconds stutter
  world.warmUp = async (limit = 12) => {
    const t0 = performance.now();
    let quick = 0;
    const queue = renderer.backend.device?.queue;
    while (quick < 8 && performance.now() - t0 < limit * 1000) {
      const a = performance.now();
      await world.frame(1 / 60);
      await queue?.onSubmittedWorkDone();                  // the GPU has really finished this frame, pipelines and all
      await new Promise((r) => setTimeout(r, 0));
      quick = performance.now() - a < 40 ? quick + 1 : 0;
    }
    return (performance.now() - t0) / 1000;
  };
  world.start = () => { if (!running) { running = true; lastStart = 0; requestAnimationFrame(tick); } return world; };
  world.stop = () => { running = false; };
  world.stats = () => ({ frames: world.frames, fps: +world.fps.toFixed(1), t: +world.t.toFixed(2), calls: renderer.info.render.drawCalls, tris: renderer.info.render.triangles });
  return world;
}
