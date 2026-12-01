// The kraken: the octopus of the eidoverse creature creator (eidoverse/bestiary), loaded through its own runtime and
// carried at island size.
//
//   const kraken = await makeKraken(world, { scale: 450 });
//   kraken.mount.add(island);                       // an island rides the animal's back
//   kraken.set({ wake: 1, rise: 1, flush: 1, reach: point });
//   world.onFrame((dt, t) => kraken.update(dt, t));
//
// The runtime builds the animal: its skin, eyes, suckers and beak materials over the baked maps, its display
// uniforms, its joints and sockets. Its own motion rests an octopus on sand at life size, so it is left off: the
// creature sits inside a group that carries the scale and the place, and this module poses its bones.
//
// What comes back:
//   group      the kraken, already in the scene. The world's frame: metres, y up, the sea at y = 0, the animal faces
//              +z, and the middle of its head and mantle is over the origin
//   mount      an Object3D on the animal's collar joint (where its mantle meets its head: the joint that does not
//              breathe). At rest it sits at the origin with no rotation and unit scale, so what is added to it is
//              placed in the world's frame and then rides the body
//   eyes       { L, R: { socket, bone, centre(out), axis(out), radius }, look(point | null), open (1 .. 0 shut) }
//   measures   the animal's sizes and places in metres, and `back`: the head and mantle as heights over a grid
//   set(s)     wake 0..1    asleep .. awake: the lids open, the eyes start to move, the breath quickens
//              rise 0..1    the arms from their sleeping rosette to four of them standing out of the sea (the change
//                           runs out along each arm, root first)
//              flush 0..1   the skin from stone-pale and mottled to its own colour (passing clouds on the way)
//              reach        a point in the world the standing arms lean toward and the eyes turn to, or null
//              lift 0..1    the whole body rises in the water (liftMax metres at 1); what rides the mount rises with it
//              eye 0..1     the lids held at that opening (null: they follow wake again)
//              look         a point the eyes hold instead of the reach point, or null
//              display      { key: 0..1 } straight to the skin's display keys, over what flush sets; the keys given
//                           stay held (null: all of them follow flush again)
//              tint         [r, g, b] multipliers on the skin's colour, held (null: it follows flush again)
//              bind         true holds the arms in the creature file's own bind pose (a check)
//   armJoints(j)            where arm j's joints are in the world, as it is posed now
//   update(dt, t), dispose()
//
// Options: scale (450), glb (the creature file, a path in the engine's tree: a lighter copy of the same animal works),
// seed, awash (how far the eye turrets' tops stand above the sea at rest, metres), liftMax, breath (seconds a breath,
// asleep), sleepEye (the lids' opening asleep), rockTint, reachMax (degrees), backCell (the height grid's cell, metres),
// cloudW (the passing clouds' pace), parent (where the group goes; the world's scene when absent).
//
// The skin's photophores (display key `glow`) light only in the dark: whoever directs the piece sets
// kraken.oct.uniforms.night.value (0 by day .. 1 at night). Textures stay with the runtime's own cache on dispose().
import { THREE, host } from '../world.js';
import { readArms, mixPose, applyPose, bindPose, jointsOf } from './arms.js';
import { buildPoses } from './poses.js';
import { readBody, readBack, report } from './measure.js';
import { makeEyes } from './eyes.js';

const GLB = 'work/bestiary/octopus/octopus.glb';
const RUNTIME = 'eidoverse/bestiary/runtime/';
const V3 = THREE.Vector3, Q4 = THREE.Quaternion;
const smooth = (x) => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };
const mix = (a, b, t) => a + (b - a) * t;

export async function makeKraken(world, opts = {}) {
  const scale = opts.scale ?? 450;
  const awash = opts.awash ?? 0;             // metres of the eye turrets' tops above the sea at rest
  const liftMax = opts.liftMax ?? 13;        // metres the body rises at lift 1
  const breath = opts.breath ?? 9;           // seconds per breath, asleep

  const glb = opts.glb ?? GLB;
  await host.prime([glb]);
  const [Bestiary, Loco] = await Promise.all([host.loadModule(`${RUNTIME}bestiary.js`), host.loadModule(`${RUNTIME}locomotion.js`)]);
  const oct = await Bestiary.create({
    species: 'octopus', path: glb, seed: opts.seed ?? 3, auto: false,
    motion: 'none',                          // every bone stays where this module puts it
    groundAO: 0,                             // no sand under this animal
    cloudW: opts.cloudW ?? 1.6,              // the passing clouds' pace: slower on an animal this size
  });
  const group = new THREE.Group();
  group.name = 'kraken';
  group.add(oct.group);
  group.scale.setScalar(scale);

  // ---- place: the eye turrets' tops `awash` at the sea's level, the middle of head and mantle over the origin
  const arms = readArms(oct);
  const body = readBody(oct, arms);
  const dome = body.boxes.dome;
  const offset = new V3(0, awash - scale * body.turret.y, -scale * 0.5 * (dome.min.z + dome.max.z));
  group.position.copy(offset);
  const frame = {
    scale, offset,
    toWorld: (c) => c.clone().multiplyScalar(scale).add(offset),
    toCreature: (w) => w.clone().sub(offset).multiplyScalar(1 / scale),
  };
  (opts.parent ?? world.scene).add(group);
  group.updateMatrixWorld(true);

  // ---- the mount: on the collar joint, the identity in the world while the animal rests
  const collar = oct.bones.get('mantle_0');
  const mount = new THREE.Object3D();
  mount.name = 'kraken_mount';
  new THREE.Matrix4().copy(collar.matrixWorld).invert().decompose(mount.position, mount.quaternion, mount.scale);
  collar.add(mount);

  // ---- measures
  const back = readBack(body, frame, opts.backCell ?? 2);
  const measures = report(body, back, frame, arms);
  measures.back = back;
  measures.float = { groupPosition: [offset.x, offset.y, offset.z].map((x) => +x.toFixed(2)), awash, liftMax };
  measures.mount = { joint: 'mantle_0', restWorld: { position: [0, 0, 0], rotation: 'none', scale: 1 },
    local: { position: mount.position.toArray().map((x) => +x.toFixed(5)), quaternion: mount.quaternion.toArray().map((x) => +x.toFixed(5)), scale: +mount.scale.x.toFixed(6) } };

  // ---- poses
  const poses = buildPoses(arms, frame);
  const bind = arms.map(bindPose);
  const bodyBone = oct.bones.get('body');
  const groupQ = new Q4(), parentQ = new Q4();
  const scratch = arms.map((a, j) => ({ first: new Q4(), bends: poses.asleep[j].bends.map(() => new Q4()) }));

  // ---- the body's own life: the mantle's breath (the runtime's rule: the mantle swells as the funnel narrows)
  const mantle1 = oct.bones.get('mantle_1'), funnel1 = oct.bones.get('funnel_1');

  // ---- eyes: the gaze (the runtime's saccade law, slowed for an animal this size) and the lids
  const seed = opts.seed ?? 3;
  const eyes = makeEyes(oct, body, scale, (t) => Loco.eyeSaccade(t / 2.2, (i) => Loco.hash01(i, seed)));
  const sleepEye = opts.sleepEye ?? 0.06;    // how far the lids stand open asleep (0 shut .. 1 as modelled)

  // ---- the skin: asleep it is pale and mottled like the rock it passes for; the flush is its own colour coming back
  // (the tint multiplies the baked skin colour, which is a dark red-brown: values over 1 lift it toward pale stone)
  const ROCK = new THREE.Color().setRGB(...(opts.rockTint ?? [1.2, 1.9, 2.3])), FULL = new THREE.Color().setRGB(1, 1, 1), tint = new THREE.Color();
  const state = { wake: 0, rise: 0, flush: 0, lift: 0, reach: null, eye: null, display: {}, tint: null, bind: false };
  function skin() {
    const f = state.flush;
    if (state.tint) tint.setRGB(...state.tint); else tint.copy(ROCK).lerp(FULL, smooth(f));
    oct.palette({ tint });
    const d = { darkAll: 0, dark: 0.35 * f, eyering: 0.5 * f, spots: 0.55 * (1 - f), mottle: mix(1.3, 0.35, f), clouds: 4 * f * (1 - f), rings: 0, ringFlash: 1, glow: 0, ...state.display };
    oct.setDisplay(d);
  }

  // ---- waves: a slow travelling bend along each arm, so a held pose is never frozen
  const _w = new Q4();
  const YAX = new V3(0, 1, 0), ZAX = new V3(0, 0, 1);
  let breathAt = 0, lastT = null;
  const waveOf = (j, t, amp) => (k, u, q) => {
    const a = amp * (0.25 + 0.75 * u) * Math.sin(0.21 * t - 5.5 * u + j * 2.4);
    const b = amp * 0.7 * (0.25 + 0.75 * u) * Math.sin(0.16 * t - 4.0 * u + j * 1.3 + 1.7);
    q.multiply(_w.setFromAxisAngle(ZAX, a)).multiply(_w.setFromAxisAngle(YAX, b));
  };

  // ---- reach: a standing arm leans toward a point. The part of the arm above the sea turns as one, the turn coming
  // in over its first joints out of the water, by no more than `reachMax`
  const reachMax = (opts.reachMax ?? 50) * Math.PI / 180;
  const _have = new V3(), _want = new V3(), _full = new Q4(), _joints = [];
  function leanOf(arm, pose) {
    const J = jointsOf(arm, pose, _joints);
    const sea = -group.position.y / scale;                 // the sea's level in the creature's space
    const from = J.findIndex((p) => p.y > sea);
    if (from < 1 || from > arm.n - 6) return null;
    _have.subVectors(J[Math.min(arm.n - 1, from + 7)], J[from]).normalize();
    _want.copy(state.reach).sub(group.position).multiplyScalar(1 / scale).sub(J[from]).normalize();
    _full.setFromUnitVectors(_have, _want);
    const angle = 2 * Math.acos(Math.min(1, Math.abs(_full.w))), most = reachMax * smooth(state.rise);
    return { from, over: 6, q: new Q4().slerp(_full, angle > most ? most / angle : 1) };
  }

  const api = {
    group, mount, eyes, measures, oct, arms, poses, frame, state, scale,
    set(s = {}) {
      for (const k of ['wake', 'rise', 'flush', 'lift']) if (s[k] != null) state[k] = Math.min(1, Math.max(0, +s[k]));
      if ('reach' in s) state.reach = s.reach ? new V3().copy(s.reach) : null;
      if ('display' in s) { if (s.display) Object.assign(state.display, s.display); else state.display = {}; }
      if ('tint' in s) state.tint = s.tint ? [...s.tint] : null;
      if ('eye' in s) state.eye = s.eye == null ? null : Math.min(1, Math.max(0, +s.eye));
      if (s.bind != null) state.bind = !!s.bind;
      if ('look' in s) eyes.look(s.look);
      return api;
    },
    update(dt, t) {
      oct.update(t);
      skin();
      // the body: the breath, and the rise in the water. The breath keeps its own phase, on the world's clock, so a
      // change of pace never jumps it
      const step = lastT == null ? 0 : Math.max(0, t - lastT);
      lastT = t;
      breathAt += (2 * Math.PI * step) / (breath * (1 - 0.5 * state.wake));   // awake it breathes faster
      const vent = Math.sin(breathAt);
      mantle1.scale.set(1, 1 + 0.035 * vent, 1 + 0.035 * vent);
      funnel1.scale.set(1, 1 - 0.06 * vent, 1 - 0.06 * vent);
      group.position.set(offset.x, offset.y + liftMax * smooth(state.lift) + 0.25 * vent, offset.z);
      group.updateMatrixWorld(true);
      // the arms
      oct.group.getWorldQuaternion(groupQ).invert();
      bodyBone.getWorldQuaternion(parentQ).premultiply(groupQ);   // the crown's rotation in the creature's space
      arms.forEach((arm, j) => {
        if (state.bind) { applyPose(arm, bind[j], parentQ); return; }
        // the lift runs out along the arm: the root leads, the tip follows
        const lag = 0.6, r = state.rise * (1 + lag);
        const pose = mixPose(arm, poses.asleep[j], poses.up[j], (u) => smooth(r - lag * u), scratch[j]);
        const lean = state.reach && poses.raised[j] && state.rise > 0.05 ? leanOf(arm, pose) : null;
        applyPose(arm, pose, parentQ, waveOf(j, t, mix(0.012, 0.02, state.wake)), lean);
      });
      // the eyes: the lids follow wake unless `eye` holds them; the gaze moves only when awake, to the point given
      // to look(), else to the point the arms reach for
      eyes.open = state.eye ?? mix(sleepEye, 1, smooth(state.wake));
      eyes.update(t, smooth(state.wake), state.reach);
    },
    // where a posed arm's joints are in the world (for checks, and for whoever needs to know where an arm is)
    armJoints(j) {
      const lag = 0.6, r = state.rise * (1 + lag);
      const pose = state.bind ? bind[j] : mixPose(arms[j], poses.asleep[j], poses.up[j], (u) => smooth(r - lag * u));
      return jointsOf(arms[j], pose).map((p) => p.multiplyScalar(scale).add(group.position));
    },
    dispose() {
      group.removeFromParent();
      group.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    },
  };
  api.update(0, 0);
  return api;
}
