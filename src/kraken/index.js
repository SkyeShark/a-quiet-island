// The kraken: the octopus of the eidoverse creature creator (eidoverse/bestiary), loaded through its own runtime and
// carried at island size.
//
//   const kraken = await makeKraken(world, { scale: 450 });
//   kraken.mount.add(island);                       // an island rides the animal's back
//   kraken.set({ wake: 1, rise: 1, flush: 1, lift: 1, reach: point });
//   world.onFrame((dt, t) => kraken.update(dt, t));
//
// The runtime builds the animal: its skin, eyes, suckers and beak materials over the baked maps, its display
// uniforms, its joints and sockets. Its own motion rests an octopus on sand at life size, so it is left off: the
// creature sits inside a group that carries the scale and the place, and this module poses its bones.
//
// What comes back:
//   group      the kraken, already in the scene. The world's frame: metres, y up, the sea at y = 0, the animal faces
//              +z, and the middle of its head and mantle is over the origin
//   mount      an Object3D on the animal's collar joint (where its mantle meets its head). At rest it sits at the
//              origin with no rotation and unit scale, so what is added to it is placed in the world's frame and then
//              rides the body. Its motion is small and smooth: see `motion`
//   motion     what the body does to the mount, read every frame by whoever needs it (the sea, the island):
//              { lift: metres the mount has risen, pitch: radians nose-up (the bow rises), pivot: the world point it
//              pitches about, heave: the breath's share of the lift, eyeHeight: the eyes' centres above the sea }
//   eyes       { L, R: { socket, bone, centre(out), axis(out), radius }, look(point | null), open (1 .. 0 shut) }
//   iris       the eye under its cornea (look.js makeIris): its uniforms (U.pupil ...)
//   rock       the head skin's rock asleep (look.js makeRock), or null when the island's files could not be read
//   lights     the photophores, the night's gloss and the moon's sheen on the wet skin, and the arms' wet sheen as they
//              come out of the sea (look.js makeLights)
//   wetness    how wet each arm is at each joint (0 .. 1), as handed to its skin every frame
//   transmit   a uniform: the share of the runtime's light through thin skin kept at this size (0 .. 1)
//   head       the head's rise (head.js): { rise (metres at full lift), share, set(k) }
//   measures   the animal's sizes and places in metres, and `back`: the head and mantle as heights over a grid
//   set(s)     wake 0..1    asleep .. awake: the lids open, the eyes start to move, the breath quickens
//              lift 0..1    the head rises out of the sea in front of the island: the whole body pitches nose-up a few
//                           degrees about a point under the island and rises a few metres (the island with it), and
//                           the head and its eye turrets rise on their own joints until the eyes stand clear
//              rise 0..1    the arms from their sleeping rosette to four of them standing out of the sea round the
//                           island. Each standing arm comes up at its own pace once `rise` passes its gate (the
//                           gates in `riseGates`), and goes under again once `rise` falls past its gate on the way down:
//                           first, unseen, it gathers under its stand as a column; then its curled end breaks the sea
//                           there and the column is driven up under it as a weight on a spring: fastest a third of the
//                           way, slowing into its stand, a few metres past it and back (moves.js; every frame of it a
//                           path drawn for that frame). However fast `rise` moves, an arm keeps that pace
//              arms         [0..1 per arm] holds each standing arm's progress (for checks); null lets them run again
//              flush 0..1   the skin from the island's wet waterline rock to its own colour: the colour runs out from
//                           the eyes through the rock (passing clouds on the way)
//              reach        a point on the sea, or null. One standing arm, the one with the shortest way to it round
//                           the island, reaches for it as an octopus arm does (reach.js): it leans toward the point
//                           from its stand and a bend runs out along it to its tip, the arm lying on the sea behind
//                           the bend and partly in it, carried by the water, its back up, its end coming down last,
//                           lifting out of the water and curling round the point, where it goes on feeling; it
//                           follows the point as it moves, its end first, ploughing the water it lies in; the others
//                           lean a little and the eyes follow. On null it is gathered in at once: its whole length
//                           lifts out of the sea, it rears up from its stand, what lay on the water is drawn in, and
//                           its end winds up last. It moves from the frame it is asked, at a speed that is commanded,
//                           not at a clock's
//              eye 0..1     the lids held at that opening (null: they follow wake again)
//              look         a point the eyes hold instead of the reach point, or null
//              display      { key: 0..1 } straight to the skin's display keys, over what flush sets; the keys given
//                           stay held (null: all of them follow flush again)
//              tint         [r, g, b] multipliers on the skin's colour, held (null: it follows flush again)
//              bind         true holds the arms in the creature file's own bind pose (a check)
//   stir(kind)              a movement in its sleep (stir.js): 'tip' an arm's curled end comes up out of the sea for a
//                           few seconds, off the shore on the camera's side (at night with its lights lit); 'shift' the
//                           body heaves and settles (the island with it); 'glow' a slow wave over the photophores (at
//                           night). Returns its length in seconds, or null when one is running or it cannot start (a
//                           tip's place is looked for over the next frames: where no sleeping arm reaches, it ends
//                           unseen). Waking ends it
//   arms       the arm chains (arms.js readArms): each { bones, radius[] (the flesh radius at each joint as modelled,
//              creature units), size[] (each joint's size now against that: under 1 where an end is drawn in fine) ... }
//   setShore(island)        the keep-out from the island's own ground: { heightAt(x, z) in its frame, at: [x, z] its
//                           middle in the world } (null: the ellipse of poses.js ISLAND again)
//   reaching()              which arm reaches and how far along it is ({ at, w[], lead, T, short, modes[] }), or null
//   reach, moves            the reach itself (reach.js makeReach) and the arms' moves (moves.js makeMoves), for checks
//   progress                each standing arm's progress up out of the sea (0 asleep .. 1 on its stand)
//   armJoints(j)            where arm j's joints are in the world, as it is posed now
//   breaks(out)             where the arms cross the sea now: [{ arm, x, z, radius }] (for the sea's rings and foam)
//   backNow(out)            the head and mantle's top heights as they are now, in the mount's frame: measures.back's
//                           grid with the head's rise added (motion.head metres where the head rises in full)
//   update(dt, t), dispose()
//
// Options: scale (450), glb (the creature file, a path in the engine's tree: a lighter copy of the same animal works;
// the page switch ?kraken_glb=<path> sets it too), seed, awash (how far the eye turrets' tops stand above the sea at
// rest, metres), restHead (metres the head and its turrets stand higher than that asleep, on the head's own rise: 0.45),
// eyeHeight (the eyes' centres above the sea when risen, metres), mountLift (metres) and mountPitch
// (degrees) at full lift, pivot ([x, y, z], the point under the island the body pitches about), breath (seconds a
// breath, asleep), sleepEye (the lids' opening asleep), rockTint and rockWet (the arms' skin asleep), rock (look.js
// makeRock's options: where the island's files are), iris (makeIris's options), lights (makeLights's), riseGates
// (moves.js makeMoves's `gates`: when each standing arm starts up and under, and the pace of its rise), bow (head.js
// bowField's options: where the head's
// rise begins), island (poses.js ISLAND's form: the keep-out while no shore is given), shore ({ heightAt, at }: as
// setShore), leanMax (degrees the arms that do not reach lean toward the point), reach (reach.js makeReach's options:
// the rates and times of a reach and of a gathering), sway (how much the standing arms move by themselves: 1), transmit, glowScale, glowRate,
// glowColor (the photophores at night), wetness ({ lies, dry, run }: when an arm's skin is wet and how it dries; see
// wetStep), backCell (the height grid's cell, metres), cloudW (the passing clouds' pace),
// seaHeight ((x, z) => the sea's height at a world point, metres: an arm lying in the sea rides it; the ocean's
// heightAt. It is asked at a handful of points along the lying arm each frame. Without it the arm lies on the sea's
// rest level), parent (where the group goes; the world's scene when absent).
//
// The skin's photophores (display key `glow`) light only in the dark: whoever directs the piece sets
// kraken.oct.uniforms.night.value (0 by day .. 1 at night) and the skin lights them by it. Textures stay with the
// runtime's own cache on dispose().
import { THREE, host } from '../world.js';
import { readArms, applyPose, bindPose, jointsOf } from './arms.js';
import { buildPoses, ISLAND, keepOutShore } from './poses.js';
import { readBody, readBack, report } from './measure.js';
import { makeEyes } from './eyes.js';
import { makeHeadRise, bowField } from './head.js';
import { makeRock, makeIris, makeLights } from './look.js';
import { makeStirs } from './stir.js';
import { makeReach } from './reach.js';
import { makeMoves } from './moves.js';

const GLB = 'work/bestiary/octopus/octopus.glb';
const RUNTIME = 'eidoverse/bestiary/runtime/';
const V3 = THREE.Vector3, Q4 = THREE.Quaternion;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { const u = clamp01(x); return u * u * (3 - 2 * u); };
const mix = (a, b, t) => a + (b - a) * t;
const XAX = new V3(1, 0, 0), ZAX = new V3(0, 0, 1);

export async function makeKraken(world, opts = {}) {
  const scale = opts.scale ?? 450;
  const awash = opts.awash ?? 0;             // metres of the eye turrets' tops above the sea at rest
  const breath = opts.breath ?? 9;           // seconds per breath, asleep
  const mountLift = opts.mountLift ?? 1.5;   // metres the mount rises at full lift
  const mountPitch = (opts.mountPitch ?? 2) * Math.PI / 180;   // nose-up at full lift
  const pivot = new V3(...(opts.pivot ?? [0, -20, -38]));     // under the island's middle
  const eyeHeight = opts.eyeHeight ?? 11.5;  // the eyes' centres above the sea at full lift

  const glb = opts.glb ?? world.params?.get?.('kraken_glb') ?? GLB;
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
  (opts.parent ?? world.scene).add(group);
  group.updateMatrixWorld(true);

  // The body's frame in the world for a given lift and nose-up pitch about the pivot:
  //   world = (0, lift, 0) + pivot + R(pitch) (offset + scale * c - pivot)
  const pitchQ = (pitch, out = new Q4()) => out.setFromAxisAngle(XAX, -pitch);
  const frameAt = (lift, pitch) => {
    const q = pitchQ(pitch), qi = q.clone().invert();
    const pos = offset.clone().sub(pivot).applyQuaternion(q).add(pivot); pos.y += lift;
    return {
      scale, lift, pitch, position: pos, quaternion: q,
      toWorld: (c) => c.clone().multiplyScalar(scale).applyQuaternion(q).add(pos),
      toCreature: (w) => w.clone().sub(pos).applyQuaternion(qi).multiplyScalar(1 / scale),
    };
  };
  const frames = { rest: frameAt(0, 0), awake: frameAt(mountLift, mountPitch) };
  frames.rest.offset = offset;
  const frame = frames.rest;

  // ---- the mount: on the collar joint, the identity in the world while the animal rests
  const collar = oct.bones.get('mantle_0');
  const mount = new THREE.Object3D();
  mount.name = 'kraken_mount';
  new THREE.Matrix4().copy(collar.matrixWorld).invert().decompose(mount.position, mount.quaternion, mount.scale);
  collar.add(mount);

  // ---- the head's rise: as far as puts the eyes' centres `eyeHeight` above the sea once the body has risen and pitched
  const eyeRest = frames.rest.toWorld(body.eyes.L.centre), eyeAwake = frames.awake.toWorld(body.eyes.L.centre);
  const headRise = eyeHeight - eyeAwake.y;
  const riseField = bowField(opts.bow);
  const head = makeHeadRise(oct, { scale, offset, rise: headRise, field: riseField });
  // asleep the head stands `restHead` metres higher than the float puts it (its own rise, so nothing under the island
  // moves): the two turret tops stand that much out of the sea, as two rocks
  const restHead = Math.min(opts.restHead ?? 0.45, headRise);

  // ---- measures
  const back = readBack(body, frame, opts.backCell ?? 2);
  const measures = report(body, back, frame, arms);
  measures.back = back;
  measures.float = { groupPosition: [offset.x, offset.y, offset.z].map((x) => +x.toFixed(2)), awash };
  measures.rise = { mountLift, mountPitchDeg: +(mountPitch * 180 / Math.PI).toFixed(2), pivot: pivot.toArray(), eyeRestY: +eyeRest.y.toFixed(2),
    eyeAfterBodyY: +eyeAwake.y.toFixed(2), headRise: +headRise.toFixed(2), eyeHeight };
  measures.mount = { joint: 'mantle_0', restWorld: { position: [0, 0, 0], rotation: 'none', scale: 1 },
    local: { position: mount.position.toArray().map((x) => +x.toFixed(5)), quaternion: mount.quaternion.toArray().map((x) => +x.toFixed(5)), scale: +mount.scale.x.toFixed(6) } };

  // ---- poses
  const island = opts.island ?? ISLAND;
  // (some hundreds of paths: the page may be drawing already, so its frames get a turn every few milliseconds of it)
  const poseStart = performance.now();
  let turn = poseStart, longest = 0;
  const poses = await buildPoses(arms, frames, island, async () => {
    const now = performance.now();
    if (now - turn < 6) return;
    longest = Math.max(longest, now - turn);
    await new Promise((done) => setTimeout(done, 0));
    turn = performance.now();
  });
  measures.built = { posesMs: Math.round(performance.now() - poseStart), longestStretchMs: Math.round(Math.max(longest, performance.now() - turn)) };
  const setShore = (s) => {
    poses.setKeep(s?.heightAt ? keepOutShore(s.heightAt, s.at ?? island.middle, s.keep) : null);
    measures.keepOut = poses.keep.kind;
  };
  const bind = arms.map(bindPose);
  const bodyBone = oct.bones.get('body');
  const groupQ = new Q4(), parentQ = new Q4();
  measures.standing = poses.stand.filter(Boolean).map((s) => ({ arm: s.name, breaksAt: [+s.P.x.toFixed(1), +s.P.z.toFixed(1)],
    bearingDeg: +(s.bearing * 180 / Math.PI).toFixed(1), above: s.above, top: +s.top.toFixed(1) }));
  setShore(opts.shore);

  // ---- the body's own life: the mantle's breath (the runtime's rule: the mantle swells as the funnel narrows)
  const mantle1 = oct.bones.get('mantle_1'), funnel1 = oct.bones.get('funnel_1');

  // ---- eyes: the gaze (the runtime's saccade law, slowed for an animal this size), the lids, the iris
  const seed = opts.seed ?? 3;
  const eyes = makeEyes(oct, body, scale, (t) => Loco.eyeSaccade(t / 2.2, (i) => Loco.hash01(i, seed)));
  const iris = makeIris(oct, body, opts.iris);
  const sleepEye = opts.sleepEye ?? 0.06;    // how far the lids stand open asleep (0 shut .. 1 as modelled)

  // ---- light through the skin: the runtime lets light through thin tissue (the lids' rims, the webs' margins, the arm
  // tips), right for an animal a metre long. At 450 times that size the thinnest flesh is half a metre thick and a
  // back-lit lid glowed amber round the eye, so the transmitted light is scaled down (`transmit`, 0 .. 1)
  const transmit = THREE.uniform(opts.transmit ?? 0.1);
  oct.group.traverse((o) => {
    const m = o.isMesh ? o.material : null;
    if (m?.thicknessColorNode && /head|arms/.test(m.name)) { m.thicknessColorNode = m.thicknessColorNode.mul(transmit); m.needsUpdate = true; }
  });
  // ---- the photophores at night (look.js makeLights: rows on the arms' backs, a ring round each eye, sparse organs
  // on the head and mantle away from the eyes, a few on the turrets' tops). The runtime's own sparse organs (its law,
  // used for the head's) take smaller cells and a slower pulse than its defaults, so they read at this size. They glow
  // only as the display key `glow` asks, which the skin below opens only in the dark
  const U = oct.uniforms || {};
  if (U.glowScale) U.glowScale.value = opts.glowScale ?? 120;
  if (U.glowRate) U.glowRate.value = opts.glowRate ?? 1.1;
  if (U.glowColor) U.glowColor.value.setRGB(...(opts.glowColor ?? [0.1, 1.2, 2.7]));
  const lights = Bestiary.displayPhotophores ? await makeLights(oct, body, arms, Bestiary, { scale, offset, lift: restHead, ...opts.lights }) : null;
  // ---- the head asleep: the island's own rock where it stands out of the sea (look.js makeRock)
  const rock = await makeRock(oct, body, { scale, offset, lift: restHead, ...opts.rock });

  // ---- the skin: asleep the arms are tinted to the island's dark wet waterline rock, the head is that rock; the flush
  // is the skin's own colour coming back. The tint multiplies the baked skin colour (a dark red-brown)
  const ROCK = new THREE.Color().setRGB(...(opts.rockTint ?? [0.44, 0.48, 0.41])), FULL = new THREE.Color().setRGB(1, 1, 1), tint = new THREE.Color();
  const rockWet = opts.rockWet ?? 0.35;      // the skin's wetness asleep (1 is its own sheen; less is rougher, like rock)
  const state = { wake: 0, rise: 0, flush: 0, lift: 0, reach: null, eye: null, display: {}, tint: null, bind: false, arms: null };
  const night = () => oct.uniforms?.night?.value ?? 0;
  function skin() {
    const f = state.flush, n = night();
    if (state.tint) tint.setRGB(...state.tint); else tint.copy(ROCK).lerp(FULL, smooth(f));
    oct.palette({ tint });
    if (oct.uniforms?.wet) oct.uniforms.wet.value = mix(rockWet, 1, smooth(f));
    const d = {
      darkAll: 0, dark: 0.35 * f, eyering: 0.85 * f, spots: mix(0.5, 0, f), mottle: mix(1.6, 0.35, f), clouds: 4 * f * (1 - f),
      rings: 0, ringFlash: 1, glow: n * smooth(state.wake), ...state.display,
    };
    oct.setDisplay(d);
    // the rock gives way to the skin over the first half of the flush (awake and untouched the flush rests at 0.7)
    if (rock) rock.U.flush.value = Math.min(1, f / 0.55);
    // the night: the wet skin's gloss, and the moon's sheen on it (on the head only where it is skin: asleep its two
    // rocks stay the island's rock)
    if (lights) { lights.U.sheen.value = n; lights.U.moon.value = n; lights.U.moonHead.value = n * smooth(f / 0.55); }
  }

  const motion = { lift: 0, pitch: 0, roll: 0, pivot, heave: 0, eyeHeight: eyeRest.y, head: 0 };
  const _roll = new Q4();
  const placeBody = (lift, pitch, heave, roll = 0) => {
    pitchQ(pitch, group.quaternion);
    if (roll) group.quaternion.multiply(_roll.setFromAxisAngle(ZAX, roll));
    group.position.copy(offset).sub(pivot).applyQuaternion(group.quaternion).add(pivot);
    group.position.y += lift + heave;
    motion.lift = lift + heave; motion.pitch = pitch; motion.roll = roll; motion.heave = heave;
  };

  // ---- the arms from frame to frame (moves.js): the rise, the standing arms' own life, the lean toward a held
  // point, a tip in its sleep (stir.js) and the reach (reach.js: ONE standing arm goes out to the point, the free
  // one with the shortest way to it; an arm still low in its rise is not free). Every pose of a rise, a reach or a
  // tip is laid along a path drawn for that frame.
  const stirs = makeStirs({ arms, poses, frames, world, lights, random: opts.random });
  const reach = makeReach({ arms, poses, opts: opts.reach, random: opts.random, seaHeight: typeof opts.seaHeight === 'function' ? opts.seaHeight : null });
  const moves = makeMoves({ arms, poses, frames, reach, stirs, hash: (i) => Loco.hash01(i, seed), opts: { sway: opts.sway, leanMax: opts.leanMax, gates: opts.riseGates } });
  let lastT = null, breathAt = 0;
  const _eye = new V3();

  // ---- the arms' wetness, for the skin's wet sheen (look.js makeLights: wet.set). A joint whose flesh lies in the
  // sea (its middle under `lies` of its radius over the sea's level) is wet through; out of it, it dries over a few
  // seconds, sooner high up (dry: [seconds at the sea, seconds at `dry[2]` metres up, that height]), and the water on a
  // standing column runs down it: a joint is never drier than `run` of the one above it. (`on` false, or the page
  // switch ?kraken_wet=0: the skin stays dry, for a look without it)
  const WETNESS = { lies: 0.35, dry: [6, 2.5, 60], run: 0.97, on: world.params?.get?.('kraken_wet') !== '0', ...opts.wetness };
  const wetness = arms.map((a) => new Float32Array(a.n).fill(WETNESS.on ? 1 : 0));
  const _gm = new THREE.Matrix4(), _wj = [];
  function wetStep(dt) {
    if (!lights?.wet || !(dt > 0)) return;
    if (!WETNESS.on) { arms.forEach((arm, j) => lights.wet.set(arm, wetness[j])); return; }
    _gm.compose(group.position, group.quaternion, group.scale);
    oct.group.updateMatrix();
    _gm.multiply(oct.group.matrix);
    arms.forEach((arm, j) => {
      const J = jointsOf(arm, state.bind ? bind[j] : moves.arm(j).pose, _wj), w = wetness[j];
      for (let k = 0; k < arm.n; k++) {
        const y = J[k].applyMatrix4(_gm).y, r = (arm.radius?.[k] ?? 0.012) * arm.size[k] * scale;
        if (y < r * WETNESS.lies) { w[k] = 1; continue; }
        const dry = WETNESS.dry[0] + (WETNESS.dry[1] - WETNESS.dry[0]) * smooth(y / WETNESS.dry[2]);
        w[k] *= Math.exp(-dt / dry);
      }
      for (let k = arm.n - 2; k >= 0; k--) if (J[k + 1].y > J[k].y) w[k] = Math.max(w[k], w[k + 1] * WETNESS.run);
      lights.wet.set(arm, w);
    });
  }

  const api = {
    group, mount, motion, eyes, iris, rock, lights, transmit, measures, oct, arms, poses, frame, frames, state, scale, head, stirs, wetness,
    progress: moves.progress, gates: moves.gates, reach, moves,
    set(s = {}) {
      for (const k of ['wake', 'rise', 'flush', 'lift']) if (s[k] != null) state[k] = clamp01(+s[k]);
      if ('arms' in s) state.arms = s.arms ? [...s.arms] : null;
      if ('reach' in s) state.reach = s.reach ? new V3().copy(s.reach) : null;
      if ('display' in s) { if (s.display) Object.assign(state.display, s.display); else state.display = {}; }
      if ('tint' in s) state.tint = s.tint ? [...s.tint] : null;
      if ('eye' in s) state.eye = s.eye == null ? null : clamp01(+s.eye);
      if (s.bind != null) state.bind = !!s.bind;
      if ('look' in s) eyes.look(s.look);
      return api;
    },
    update(dt, t) {
      oct.update(t);
      skin();
      const step = lastT == null ? 0 : Math.max(0, t - lastT);
      lastT = t;
      // the breath keeps its own phase on the world's clock, so a change of pace never jumps it; awake it is faster
      breathAt += (2 * Math.PI * step) / (breath * (1 - 0.5 * state.wake));
      const vent = Math.sin(breathAt);
      mantle1.scale.set(1, 1 + 0.035 * vent, 1 + 0.035 * vent);
      funnel1.scale.set(1, 1 - 0.06 * vent, 1 - 0.06 * vent);
      // the arms: their own pace, a movement in its sleep if one is running, the reach (the point is followed while
      // it is held, one free standing arm goes out to it, and an arm that was out is gathered in)
      moves.update(step, t, state);
      const stirNow = moves.stir;
      // the body: risen and pitched by the lift (the island with it), the head on its own joints a little ahead of it
      const kb = smooth(state.lift), kh = Math.max(restHead / headRise, smooth(Math.min(1, state.lift * 1.12)));
      placeBody(mountLift * kb, mountPitch * kb, 0.25 * vent + stirNow.heave, stirNow.roll);
      head.set(kh);
      motion.head = kh * headRise;
      group.updateMatrixWorld(true);
      oct.group.getWorldQuaternion(groupQ).invert();
      bodyBone.getWorldQuaternion(parentQ).premultiply(groupQ);   // the crown's rotation in the creature's space
      arms.forEach((arm, j) => {
        if (state.bind) { applyPose(arm, bind[j], parentQ); return; }
        const m = moves.arm(j);
        applyPose(arm, m.pose, parentQ, m.wave, m.lean);
      });
      // how wet each arm is along its length, for its skin
      wetStep(step);
      // a tip in its sleep carries its lights in the dark
      if (lights) {
        const tp = stirNow.tip;
        lights.U.tipGlow.value = tp ? tp.glow : 0;
        if (tp) { lights.U.tipArm.value = lights.armIndex(arms[tp.j]); lights.U.tipFrom.value = lights.alongArm(arms[tp.j], arms[tp.j].n - 13); }
        lights.aim(world);
      }
      // the eyes: the lids follow wake unless `eye` holds them; the gaze moves only when awake, to the point given
      // to look(), else to the point the arms reach for. The rock over the lids lasts until they are open
      eyes.open = state.eye ?? mix(sleepEye, 1, smooth(state.wake));
      if (rock) rock.U.lids.value = eyes.open;
      eyes.update(t, smooth(state.wake), reach.has ? reach.at : null);
      motion.eyeHeight = eyes.L.centre(_eye).y;
      // the iris: the camera seen from inside each eye, and the pupil (wide under the sea and in the dark)
      if (iris) {
        eyes.L.bone.updateMatrixWorld(true); eyes.R.bone.updateMatrixWorld(true);
        iris.update(world, { under: clamp01((4 - motion.eyeHeight) / 8), sleep: 1 - eyes.open }, step);
      }
    },
    // a movement in its sleep (stir.js): 'tip' | 'shift' | 'glow' (in the dark only: by day it would show nothing);
    // its length in seconds, or null when none is started
    stir(kind) {
      if (state.wake > 0.02 || state.rise > 0.02) return null;
      if (kind === 'glow' && night() < 0.3) return null;
      return stirs.start(kind);
    },
    // the keep-out from the island's own ground ({ heightAt, at }), or null for the ellipse
    setShore,
    // where a posed arm's joints are in the world (for checks, and for whoever needs to know where an arm is)
    armJoints(j) {
      const g = new THREE.Matrix4().compose(group.position, group.quaternion, group.scale);
      oct.group.updateMatrix();
      g.multiply(oct.group.matrix);
      return jointsOf(arms[j], state.bind ? bind[j] : moves.arm(j).pose).map((p) => p.applyMatrix4(g));
    },
    // where the arms cross the sea now, and how thick they are there
    breaks(out = []) {
      out.length = 0;
      arms.forEach((arm, j) => {
        const J = api.armJoints(j);
        for (let k = 1; k < J.length; k++) {
          const a = J[k - 1], b = J[k];
          if ((a.y < 0) === (b.y < 0)) continue;
          const s = a.y / (a.y - b.y);
          const rad = arm.radius ? scale * mix(arm.radius[k - 1] * arm.size[k - 1], arm.radius[k] * arm.size[k], s) : 5;
          out.push({ arm: j, x: a.x + (b.x - a.x) * s, z: a.z + (b.z - a.z) * s, radius: rad });
        }
      });
      return out;
    },
    // the head and mantle's top as it is now, in the mount's frame (the world's at rest): measures.back's heights with
    // the head's rise added. out: a Float32Array laid out as measures.back.heights (NaN where there is no back)
    backNow(out = new Float32Array(back.heights.length)) {
      const b = back, k = motion.head;
      for (let iz = 0, i = 0; iz < b.nz; iz++) for (let ix = 0; ix < b.nx; ix++, i++) {
        const h = b.heights[i];
        out[i] = k > 0 && h === h ? h + k * riseField(b.x0 + ix * b.cell, h, b.z0 + iz * b.cell) : h;
      }
      return out;
    },
    // which arm reaches and how far along it is, the point followed, the point its end curls round and how far that
    // is from the point asked (for checks)
    reaching: () => reach.reaching(),
    dispose() {
      group.removeFromParent();
      group.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    },
  };
  api.update(0, 0);
  return api;
}
