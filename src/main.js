// A QUIET ISLAND: boot, the frame loop, and the few switches a URL can set.
//   ?seed=7        which island
//   ?time=17.5     hour of day instead of the viewer's clock (and &day=172 for the day of the year)
//   ?webgl=1       use three's WebGL2 backend even where WebGPU exists
//   ?manual=1      no loop of its own: frames are stepped from outside (tests, the offline video twin)
import * as THREE from 'three';
import * as TSL from 'three/tsl';
import { makeSky, guessLatitude } from './sky.js';
import { makeOcean } from './ocean.js';
import { makeIsland } from './island.js';
import { makeDirector } from './director.js';
import { makeInput } from './input.js';
import { makeAudio } from './audio.js';

const params = new URLSearchParams(location.search);
const num = (k, d) => (params.has(k) && params.get(k) !== '' && isFinite(+params.get(k)) ? +params.get(k) : d);
const canvas = document.getElementById('view');
const overlay = { title: document.getElementById('title'), hint: document.getElementById('hint'), clock: document.getElementById('clock'), again: document.getElementById('again'), veil: document.getElementById('veil'), mute: document.getElementById('mute') };

async function boot() {
  // the eidoverse helpers this piece borrows expect three and TSL together on one global, as our engine gives them
  globalThis.THREE = { ...THREE, ...TSL };

  const phone = (navigator.maxTouchPoints || 0) > 0 && Math.min(screen.width, screen.height) < 820;
  const tier = num('tier', phone ? 0 : 1);                           // 0 phone, 1 desktop
  const renderer = new THREE.WebGPURenderer({ canvas, antialias: tier > 0, forceWebGL: params.has('webgl'), powerPreference: 'high-performance' });
  await renderer.init();
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  let pixelRatio = Math.min(window.devicePixelRatio || 1, tier > 0 ? 2 : 1.5);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 1, 40000);
  const seed = Math.floor(num('seed', 1 + Math.floor(Math.random() * 99999)));
  const sky = makeSky(scene, { octaves: tier > 0 ? 4 : 3, seed });
  const ocean = makeOcean(scene, sky, tier > 0 ? { rings: 130, segments: 176 } : { rings: 84, segments: 112 });
  const island = await makeIsland(scene, { seed, trees: tier > 0 ? 620 : 380, landRings: tier > 0 ? 48 : 34, landSegs: tier > 0 ? 108 : 72 });
  const input = makeInput(canvas);
  const audio = makeAudio();
  const director = makeDirector({ camera, island, ocean, overlay, input, audio });
  overlay.mute.addEventListener('click', () => { audio.start(); overlay.mute.textContent = audio.toggleMute() ? 'sound off' : 'sound on'; });
  scene.fog = new THREE.FogExp2(0x8899aa, 0.00016);

  // the sky runs on the viewer's own clock and date
  const latitude = guessLatitude();
  function clockNow() {
    const d = new Date();
    if (params.has('time')) { const h = num('time', 12); d.setHours(Math.floor(h), Math.round((h % 1) * 60), 0, 0); }
    if (params.has('day')) { d.setMonth(0, 1); d.setDate(num('day', 172)); }
    return d;
  }
  let skyAge = 1e9;
  function refreshSky(dt) {
    skyAge += dt;
    if (skyAge < 20) return;
    skyAge = 0;
    const d = clockNow();
    const st = sky.setTime(d, latitude);
    scene.fog.color.copy(sky.u.horizon.value);
    ocean.u.calm.value = 0.82 + 0.18 * st.day;
    overlay.clock.textContent = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase() + ', where you are';
  }

  function resize() {
    const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // a square card and a tall phone both keep the island whole: widen the lens when the frame is narrow
    camera.fov = camera.aspect >= 1 ? 36 : Math.min(70, (2 * Math.atan(Math.tan((36 * Math.PI) / 360) / camera.aspect) * 180) / Math.PI);
    camera.updateProjectionMatrix();
    // how far a wave stays worth drawing: until it is about two and a half pixels long, seen at a grazing angle
    ocean.u.reach.value = ((h * pixelRatio) / (2 * Math.tan((camera.fov * Math.PI) / 360))) * 0.14;
  }
  window.addEventListener('resize', resize);
  resize();

  let simTime = 0, slow = 0, frames = 0;
  function frame(dt) {
    simTime += dt;
    refreshSky(dt);
    ocean.u.time.value = simTime;
    director.update(dt);
    sky.follow(camera, dt); ocean.follow(camera);
    renderer.render(scene, camera);
    frames++;
  }

  // the loop: stops when the page is hidden or the card is scrolled away; eases the resolution down if frames run long
  let last = 0, visible = true, running = false;
  function tick(now) {
    if (!running) return;
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    last = now;
    if (visible && !document.hidden) {
      frame(dt);
      slow = slow * 0.95 + (dt > 0.03 ? 0.05 : 0);
      if (slow > 0.6 && pixelRatio > 0.75) { pixelRatio = Math.max(0.75, pixelRatio - 0.25); slow = 0; resize(); }
    }
    requestAnimationFrame(tick);
  }
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => { visible = es[0].isIntersecting; last = 0; audio.pause(!visible); }).observe(canvas);
  document.addEventListener('visibilitychange', () => { last = 0; });

  // first touch: tilt may be asked for (the director starts the sound from the same touch)
  // Tilt is only asked for when the piece is open at its own address: a post's card does not pass the sensors on.
  canvas.addEventListener('pointerup', () => { if (window.top === window) input.askTilt(); overlay.mute.style.opacity = '0.75'; }, { once: true });

  frame(0.016);
  overlay.veil.style.opacity = '0';
  const manual = params.has('manual');
  if (!manual) { running = true; requestAnimationFrame(tick); }

  // a small handle for tests and for stepping the piece from outside
  window.__sfp = {
    ready: true, seed, tier, backend: renderer.backend?.isWebGPUBackend ? 'webgpu' : 'webgl2', info: island.info, director, island, ocean, sky, camera, renderer, scene,
    step(dt = 1 / 30, n = 1) { for (let i = 0; i < n; i++) frame(dt); return director.S.mode; },
    wake() { director.wake(); }, settle() { director.settle(); },
    hold(x, y) { input.state.down = true; input.state.x = x; input.state.y = y; }, release() { input.state.down = false; },
    shot() { renderer.render(scene, camera); return canvas.toDataURL('image/png'); },
    stats() { return { frames, pixelRatio, mode: director.S.mode, calls: renderer.info.render.drawCalls, tris: renderer.info.render.triangles }; },
  };
}

boot().catch((e) => {
  console.error(e);
  overlay.veil.textContent = 'this island needs WebGL 2 or WebGPU';
  overlay.veil.style.opacity = '1';
  window.__sfp = { ready: false, error: String(e && e.stack || e) };
});
