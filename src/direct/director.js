// The direction: what the piece does by itself, and what it does when it is touched.
//
//   asleep    the island alone: a slow orbit, the title, the hour, a hint. Now and then it stirs in its sleep.
//   waking    a touch: colour runs through the rock, the camera goes to the eye as it opens, then pulls far back
//             while the arms come up round the island.
//   awake     a held finger on the sea is where the arms reach; the wide shot drifts.
//   settling  left alone for a few seconds: the arms slide under, the eye closes, the orbit returns. Asleep again.
//
// Hands off, it is a video; hands on, a game; let go, and it goes back to being a video.
//
// The director owns the camera and tells the parts what to do through small calls, all optional, so a page can run
// it with any subset of them:
//   kraken.set({ wake, rise, flush, reach })   wake 0..1 the eye, rise 0..1 the arms, flush 0..1 the skin's colour,
//                                              reach a point on the sea (THREE.Vector3) or null
//   kraken.eyeWorld(toward, out)               the eye nearer to `toward`, in world space
//   kraken.stir(kind)                          a movement in its sleep: 'tip' | 'glow' | 'shift'
//   ocean.touch(point, strength)               a ring on the water
//   score.to(state)                            'asleep' | 'waking' | 'awake' | 'settling'
import { THREE } from '../world.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const ease = (x) => { x = clamp01(x); return x * x * (3 - 2 * x); };
const span = (t, a, b) => clamp01((t - a) / (b - a));

// The waking and the settling keep time with the music. Each is a four-bar passage (10 s); the times below are
// seconds from the passage's first bar line. Five seconds into the wake the tune reaches the note it has withheld
// all through the sleep: that is where the eye opens. On the tenth second the awake state's first bar begins: by
// then the arms are up and the camera has pulled back.
export const TIMES = {
  lineAfterTouch: 0.9,               // without sound: how long after a touch the passage is taken to begin
  toEye: 3.4,                        // the camera's travel to where the eye will come up, from the touch
  lids: [1.8, 3.6],                  // the lids open, still under the sea and unseen
  eye: [4.0, 6.3],                   // the head lifts: the open eye breaks the surface at about 5 s
  leaveEye: 6.6, toWide: 3.6,        // the camera leaves the eye and pulls back
  rise: [5.6, 10.4],                 // the arms come up
  awakeAt: 10.0,
  idleBeforeSleep: 7.0,
  sink: [0.0, 7.0],                  // settling: the arms go under
  duck: [4.0, 7.0],                  // the head sinks back, the eye still open
  close: [7.0, 9.0],                 // the lids close under the sea
  fade: [2.0, 9.0],                  // the colour drains back to rock
  asleepAt: 10.0,
  stirEvery: [24, 40],               // seconds between movements in its sleep
};

// the bearing (from the island's middle) the poster was taken from: south-south-west, the low sun behind the camera
export const POSTER_ANGLE = Math.atan2(-62, -167);

export function makeDirector(world, { kraken = null, ocean = null, score = null, sound = null, input = null, words = null, islandAt = new THREE.Vector3() } = {}) {
  const { camera, params } = world;
  const S = { mode: 'asleep', t: 0, wake: 0, rise: 0, flush: 0, lift: 0, lids: 0, idle: 0, orbit: POSTER_ANGLE, wideAngle: 0, woken: 0, nextStir: 18, held: false };
  const reach = new THREE.Vector3(), eye = new THREE.Vector3(12, 0, 30), tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();
  const hold = params.get('hold');   // ?hold=orbit|eye|wide keeps one shot, for stills
  if (params.has('orbit')) S.orbit = (+params.get('orbit') * Math.PI) / 180;
  // the animal may arrive after the piece has started (it loads in the background): setKraken() hands it over
  let K = kraken;
  // where the eye nearer to a point is now
  function eyeNear(toward, out) {
    if (!K?.eyes) return out;
    const a = K.eyes.L.centre(tmp), b = K.eyes.R.centre(tmp2);
    return out.copy(a.distanceToSquared(toward) < b.distanceToSquared(toward) ? a : b);
  }

  // ---- shots: each gives where the camera stands, what it looks at, and its lens ----
  // and, for frames narrower than it was composed for (a square card, a tall phone): `across`, the frame shape whose
  // width a narrower frame keeps (it opens its lens to see as much across), and `lift`, the degrees a phone's tall
  // frame tilts up, so the extra height goes to the sky and what rises into it rather than to the near sea
  const blank = () => ({ pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 34, across: 1.5, lift: 0 });
  const shot = blank(), from = blank(), to = blank();
  const shots = {
    // asleep: a slow circle round the island, low over the water. It starts where the poster was taken
    // (POSTER_ANGLE), so the still the page shows while it loads fades straight into the moving piece.
    orbit(o) {
      const a = S.orbit;
      o.pos.set(islandAt.x + Math.sin(a) * 178, 15 + Math.sin(world.t * 0.11) * 1.5, islandAt.z + Math.cos(a) * 178);
      o.look.set(islandAt.x, 6, islandAt.z); o.fov = 28; o.across = 1.5; o.lift = 9;
    },
    // waking: low over the water off the island's bow, on a long lens, where the eye will come up (a compact subject:
    // a narrow frame keeps less across, so the eye stays large)
    eye(o) {
      const out = tmp.set(eye.x, 0, eye.z - islandAt.z); const d = out.length() || 1; out.multiplyScalar(1 / d);
      const side = S.eyeSide || 1, c = Math.cos(0.5 * side), s = Math.sin(0.5 * side);
      o.pos.set(eye.x + (out.x * c - out.z * s) * 132, 9, eye.z + (out.x * s + out.z * c) * 132);
      o.look.set(eye.x, 4, eye.z); o.fov = 20; o.across = 1.2; o.lift = 2;
    },
    // awake: back and higher, the whole animal and its island in one frame (the standing arms reach about 200 m out)
    wide(o) {
      const a = S.wideAngle;
      o.pos.set(Math.sin(a) * 500, 78 + Math.sin(world.t * 0.07) * 5, Math.cos(a) * 500);
      o.look.set(0, 38, -12); o.fov = 36; o.across = 1.5; o.lift = 7;
    },
  };
  // a frame narrower than `across` keeps what that frame sees across: it opens the lens instead
  const lens = (fov, across) => {
    if (camera.aspect >= across) return fov;
    return Math.min(78, (2 * Math.atan(Math.tan((fov * Math.PI) / 360) * across / camera.aspect) * 180) / Math.PI);
  };
  // how tall the frame is, from 0 (square or wider) to 1 (a phone held upright, about 9:19.5)
  const tallness = () => Math.max(0, Math.min(1, (1 - camera.aspect) / 0.54));
  // the viewer's own look: how far it may turn (radians) and zoom, how long it is left before the shot takes the
  // camera back (seconds), and how quickly it goes back
  const LOOK = { yaw: 1.0, pitch: 0.5, most: 6, rest: 5, ease: 1.1 };
  const look = { yaw: 0, pitch: 0, zoom: 1, idle: 99 };
  const touched = { t: -99, x: 0, z: 0 };                    // the last tap that pushed the sea: when, and where
  const UP = new THREE.Vector3(0, 1, 0);
  // The camera travels between two places round the island, never through it: the angle about the island's axis, the
  // distance from it and the height are eased separately.
  function swing(a, b, k, out) {
    const ra = Math.hypot(a.x, a.z), rb = Math.hypot(b.x, b.z);
    const ta = Math.atan2(a.x, a.z);
    let d = Math.atan2(b.x, b.z) - ta;
    d -= Math.round(d / (Math.PI * 2)) * Math.PI * 2;      // the short way round
    const r = ra + (rb - ra) * k, t = ta + d * k;
    return out.set(Math.sin(t) * r, a.y + (b.y - a.y) * k, Math.cos(t) * r);
  }
  // a change of shot eases from wherever the camera is at that moment (`from`) to the new shot, which keeps moving
  let cut = { name: 'orbit', t: 1e9, dur: 1 };
  shots.orbit(shot);
  function go(name, dur) {
    if (cut.name === name) return;
    from.pos.copy(shot.pos); from.look.copy(shot.look); from.fov = shot.fov; from.across = shot.across; from.lift = shot.lift;
    cut = { name, t: 0, dur };
  }

  function enter(mode) {
    S.mode = mode; S.t = 0;
    score?.to?.(mode);
    sound?.to?.(mode);
    if (mode === 'waking') {
      S.rose = false;
      S.woken++;
      eyeNear(camera.position, eye);
      // stand on the side of the eye the camera is already on, and pull back to the wide shot on that same side
      S.eyeSide = Math.sign(eye.x * (camera.position.z - islandAt.z) - (eye.z - islandAt.z) * camera.position.x) || 1;
      shots.eye(to);
      S.wideAngle = Math.atan2(to.pos.x, to.pos.z) + 0.3 * S.eyeSide;
      input?.capture?.(true);
      words?.show('hint', false); words?.show('title', false); words?.show('again', false);
    }
    if (mode === 'awake') { S.idle = 0; if (S.woken === 1) words?.flash('lead', 5); }
    if (mode === 'settling') { input?.capture?.(false); words?.show('lead', false); }
    if (mode === 'asleep') { S.nextStir = world.t + 14; words?.flash('again', 4.5); }
  }

  // where a point of the screen meets the sea
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function seaPoint(x, y, out) {
    ndc.set(x, y); ray.setFromCamera(ndc, camera);
    const o = ray.ray.origin, d = ray.ray.direction;
    let k = d.y < -1e-4 ? -o.y / d.y : 1e9;
    k = Math.min(k, 1400);
    out.set(o.x + d.x * k, 0, o.z + d.z * k);
    // within reach: the arms are about 365 m long, and the sea's own ring for a touch lives within about 360 m
    const r = Math.hypot(out.x, out.z); if (r > 330) out.multiplyScalar(330 / r);
    return out;
  }

  // a touch while the animal is still on its way is kept, and answered the moment it is in
  const wakeOrQueue = () => { if (K) enter('waking'); else S.queued = true; };
  input?.on('tap', (x, y) => {
    seaPoint(x, y, reach);
    // a fingertip on the sea: a small dip that spreads as rings, never a pit, and taps on one spot do not pile up
    const again = world.t - touched.t < 0.9 && Math.hypot(reach.x - touched.x, reach.z - touched.z) < 25;
    if (!again) { ocean?.touch?.(reach, 0.3); touched.t = world.t; touched.x = reach.x; touched.z = reach.z; }
    sound?.play?.('touch', { pan: x * 0.7 });
    if (S.mode === 'asleep') wakeOrQueue();
    else if (S.mode === 'settling') S.again = true;        // it finishes sinking, then comes straight back up
    else S.idle = 0;
  });
  input?.on('shake', () => { if (S.mode === 'asleep') wakeOrQueue(); });

  // seconds since the first bar line of the passage now playing; without sound, since a nominal line after the touch
  function sinceLine(kind) {
    const p = score?.passage;
    if (score?.ready && p && p.kind === kind && score.now() < p.endsAt + 30) return score.now() - p.lineAt;
    return S.t - TIMES.lineAfterTouch;
  }

  function update(dt) {
    S.t += dt;
    S.orbit += dt * ((Math.PI * 2) / 150);
    S.wideAngle += dt * ((Math.PI * 2) / 420);
    const down = !!input?.state.down;
    if (down) { seaPoint(input.state.x, input.state.y, reach); S.idle = 0; }
    if (input?.view?.busy) S.idle = 0;                       // looking round keeps it awake too

    if (S.mode === 'asleep') {
      const k = Math.min(1, dt * 1.5);
      S.wake -= S.wake * k; S.rise -= S.rise * k; S.flush -= S.flush * k * 0.6; S.lift -= S.lift * k; S.lids -= S.lids * k;
      go('orbit', 5);
      if (world.t > S.nextStir) {
        // a movement in its sleep; the glow only shows in the dark
        const kinds = (K?.oct?.uniforms?.night?.value ?? 0) > 0.3 ? ['tip', 'glow', 'shift'] : ['tip', 'shift'];
        K?.stir?.(kinds[Math.floor(Math.random() * kinds.length)]);
        S.nextStir = world.t + TIMES.stirEvery[0] + Math.random() * (TIMES.stirEvery[1] - TIMES.stirEvery[0]); }
    } else if (S.mode === 'waking') {
      const u = sinceLine('wake');
      if (!S.rose && u >= TIMES.eye[0]) { S.rose = true; sound?.play?.('rise'); }   // water pours off as the head lifts
      S.flush = Math.max(S.flush, ease(span(S.t, 0.1, 4.6)) * 0.85);       // the colour answers the touch at once
      S.lids = Math.max(S.lids, ease(span(u, TIMES.lids[0], TIMES.lids[1])));
      S.wake = Math.max(S.wake, ease(span(u, TIMES.lids[0], TIMES.eye[1])));
      S.lift = Math.max(S.lift, ease(span(u, TIMES.eye[0], TIMES.eye[1])));
      S.rise = Math.max(S.rise, ease(span(u, TIMES.rise[0], TIMES.rise[1])));
      if (u < TIMES.leaveEye) go('eye', TIMES.toEye); else go('wide', TIMES.toWide);
      if (u > TIMES.awakeAt) enter('awake');
    } else if (S.mode === 'awake') {
      S.wake = 1; S.lids = 1; S.lift += (1 - S.lift) * Math.min(1, dt * 1.2);
      S.rise += (1 - S.rise) * Math.min(1, dt * 1.2); S.flush += ((down ? 1 : 0.7) - S.flush) * Math.min(1, dt * 1.5);
      go('wide', 3.6);
      if (!down) S.idle += dt;
      if (S.idle > TIMES.idleBeforeSleep) enter('settling');
    } else if (S.mode === 'settling') {
      const v = sinceLine('settle');
      S.rise = Math.min(S.rise, 1 - ease(span(v, TIMES.sink[0], TIMES.sink[1])));
      S.lift = Math.min(S.lift, 1 - ease(span(v, TIMES.duck[0], TIMES.duck[1])));     // the head goes under, eye open
      S.lids = Math.min(S.lids, 1 - ease(span(v, TIMES.close[0], TIMES.close[1])));   // and closes out of sight
      S.wake = Math.min(S.wake, 1 - ease(span(v, TIMES.duck[0], TIMES.close[1])));
      S.flush = Math.min(S.flush, 1 - ease(span(v, TIMES.fade[0], TIMES.fade[1])));
      if (v > 0.5) go('orbit', 6.5);
      if (v > TIMES.asleepAt) { enter('asleep'); if (S.again) { S.again = false; enter('waking'); } }
    }
    S.held = down && S.mode === 'awake';
    K?.set?.({ wake: S.wake, rise: S.rise, flush: S.flush, lift: S.lift, eye: S.lids, reach: S.held ? reach : null });
    // the eye shot aims at where the eye is now: its place at rest carried up by the lift so far
    if (S.mode === 'waking' && K?.eyes) eyeNear(camera.position, eye);

    // the camera: the current shot, eased in from wherever the last one left it; a tilted phone leans the view
    if (hold && shots[hold]) { shots[hold](shot); }
    else {
      cut.t += dt;
      shots[cut.name](to);
      const k = ease(cut.t / cut.dur);
      if (k < 1) {
        swing(from.pos, to.pos, k, shot.pos); shot.look.lerpVectors(from.look, to.look, k);
        for (const p of ['fov', 'across', 'lift']) shot[p] = from[p] + (to[p] - from[p]) * k;
      } else { shot.pos.copy(to.pos); shot.look.copy(to.look); shot.fov = to.fov; shot.across = to.across; shot.lift = to.lift; }
    }
    if (!world.hasFixedCamera) {
      camera.position.copy(shot.pos);
      const tilt = input?.tilt;
      if (tilt?.ok) { camera.position.x += tilt.yaw * 26 * Math.cos(S.orbit); camera.position.z -= tilt.yaw * 26 * Math.sin(S.orbit); camera.position.y = Math.max(3, camera.position.y + tilt.pitch * 16); }
      camera.lookAt(shot.look);
      const up = shot.lift * tallness();
      if (up > 0) camera.rotateX((up * Math.PI) / 180);
      // the viewer's own look on top of the shot: a drag turns the view as if the picture were grabbed, a pinch or the
      // wheel zooms toward where it is aimed; left alone for a few seconds, it eases back to the shot
      const base = lens(shot.fov, shot.across), half = Math.tan((base * Math.PI) / 360);
      const V = input?.view;
      if (V && (V.busy || V.dx || V.dy || V.dz !== 1)) {
        const zoom = Math.max(1, Math.min(LOOK.most, look.zoom * V.dz));
        // what was under the fingers stays under them as the lens changes
        const k = 1 / look.zoom - 1 / zoom;
        look.yaw -= V.zx * half * camera.aspect * k; look.pitch += V.zy * half * k;
        look.zoom = zoom;
        look.yaw += V.dx * 2 * Math.atan((half * camera.aspect) / zoom); look.pitch += V.dy * 2 * Math.atan(half / zoom);
        look.yaw = Math.max(-LOOK.yaw, Math.min(LOOK.yaw, look.yaw)); look.pitch = Math.max(-LOOK.pitch, Math.min(LOOK.pitch, look.pitch));
        V.dx = 0; V.dy = 0; V.dz = 1;
        look.idle = 0;
      } else if ((look.idle += dt) > LOOK.rest) {
        const back = 1 - Math.exp(-dt / LOOK.ease);
        look.yaw -= look.yaw * back; look.pitch -= look.pitch * back; look.zoom += (1 - look.zoom) * back;
      }
      if (look.yaw || look.pitch) { camera.rotateOnWorldAxis(UP, look.yaw); camera.rotateX(look.pitch); }
      const f = (2 * Math.atan(half / look.zoom) * 180) / Math.PI;
      if (Math.abs(camera.fov - f) > 0.01) { camera.fov = f; camera.updateProjectionMatrix(); }
    }

    // words: the title once, then the hint; both make way the moment it is touched
    if (S.mode === 'asleep' && S.woken === 0) {
      words?.show('title', world.t > 1.2 && world.t < 7.5);
      words?.show('clock', world.t > 2.5 && world.t < 15);
      words?.show('hint', world.t > 9.5 && world.t < 40);
    } else words?.show('clock', false);
  }

  world.onFrame(update);
  if (params.get('wake') === '1') wakeOrQueue();
  return {
    S, enter, seaPoint, shots, update, reach,
    wake: () => { if (S.mode === 'asleep' || S.mode === 'settling') wakeOrQueue(); },
    settle: () => enter('settling'),
    setKraken(k) { K = k; if (S.queued && S.mode === 'asleep') { S.queued = false; enter('waking'); } },
  };
}

// The few words on screen. Each is an element whose opacity the director sets; a flash shows one for some seconds.
export function makeWords(ids = ['title', 'hint', 'lead', 'again', 'clock']) {
  const el = Object.fromEntries(ids.map((id) => [id, document.getElementById(id)]));
  const until = {};
  return {
    el,
    show(id, on) { const e = el[id]; if (!e || until[id] > performance.now()) return; const v = on ? '1' : '0'; if (e.style.opacity !== v) e.style.opacity = v; },
    flash(id, seconds) { const e = el[id]; if (!e) return; e.style.opacity = '1'; until[id] = performance.now() + seconds * 1000; setTimeout(() => { until[id] = 0; e.style.opacity = '0'; }, seconds * 1000); },
    text(id, s) { if (el[id]) el[id].textContent = s; },
  };
}
