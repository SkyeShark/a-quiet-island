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
//   lights     the photophores, the night's gloss and the moon's sheen on the wet skin (look.js makeLights)
//   transmit   a uniform: the share of the runtime's light through thin skin kept at this size (0 .. 1)
//   head       the head's rise (head.js): { rise (metres at full lift), share, set(k) }
//   measures   the animal's sizes and places in metres, and `back`: the head and mantle as heights over a grid
//   set(s)     wake 0..1    asleep .. awake: the lids open, the eyes start to move, the breath quickens
//              lift 0..1    the head rises out of the sea in front of the island: the whole body pitches nose-up a few
//                           degrees about a point under the island and rises a few metres (the island with it), and
//                           the head and its eye turrets rise on their own joints until the eyes stand clear
//              rise 0..1    the arms from their sleeping rosette to four of them standing out of the sea round the
//                           island. Each standing arm comes up at its own heavy pace once `rise` passes its gate (the
//                           gates in `riseGates`), and goes under again once `rise` falls past its gate on the way down:
//                           first, unseen, it gathers under its stand as a column; then its curled end breaks the sea
//                           there and the column rises under it to its stand (poses.js RISING). However fast `rise`
//                           moves, an arm takes riseGates.up seconds to come up and riseGates.down to go under
//              arms         [0..1 per arm] holds each standing arm's progress (for checks); null lets them run again
//              flush 0..1   the skin from the island's wet waterline rock to its own colour: the colour runs out from
//                           the eyes through the rock (passing clouds on the way)
//              reach        a point on the sea, or null. One standing arm, the one with the shortest way to it round
//                           the island, reaches for it as an octopus arm does (reach.js): it bows over from its
//                           stand and a bend runs out along it to its tip, the arm lying out low over the water
//                           behind the bend, its back up, its end unrolling last and curling round the point, where
//                           it goes on feeling; it follows the point as it moves, its end first; the others lean a
//                           little and the eyes follow. On null it lies slack a moment and is gathered in: it rears
//                           up from its stand, what lies on the water is drawn in, and its end winds up last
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
//                           tip's poses are made over the next frames: where no sleeping arm reaches, it ends unseen).
//                           Waking ends it
//   arms       the arm chains (arms.js readArms): each { bones, radius[] (the flesh radius at each joint as modelled,
//              creature units), size[] (each joint's size now against that: under 1 where an end is drawn in fine) ... }
//   setShore(island)        the keep-out from the island's own ground: { heightAt(x, z) in its frame, at: [x, z] its
//                           middle in the world } (null: the ellipse of poses.js ISLAND again)
//   reaching()              which arm reaches and how far along it is ({ at, w[], lead, T, short, modes[] }), or null
//   reach                   the reach itself (reach.js makeReach), for checks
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
// ({ up: [rise at which the 1st .. 4th standing arm starts up], down: [.. starts under], upSeconds, downSeconds,
// under: the share of an arm's rise spent gathering under the sea }), bow (head.js bowField's options: where the head's
// rise begins), island (poses.js ISLAND's form: the keep-out while no shore is given), shore ({ heightAt, at }: as
// setShore), leanMax (degrees the arms that do not reach lean toward the point), reach (reach.js makeReach's options:
// the rates and times of a reach and of a gathering), sway (how much the standing arms move by themselves: 1), transmit, glowScale, glowRate,
// glowColor (the photophores at night), backCell (the height grid's cell, metres), cloudW (the passing clouds' pace),
// parent (where the group goes; the world's scene when absent).
//
// The skin's photophores (display key `glow`) light only in the dark: whoever directs the piece sets
// kraken.oct.uniforms.night.value (0 by day .. 1 at night) and the skin lights them by it. Textures stay with the
// runtime's own cache on dispose().
import { THREE, host } from '../world.js';
import { readArms, mixPose, applyPose, bindPose, jointsOf } from './arms.js';
import { buildPoses, ISLAND, keepOutShore } from './poses.js';
import { readBody, readBack, report } from './measure.js';
import { makeEyes } from './eyes.js';
import { makeHeadRise, bowField } from './head.js';
import { makeRock, makeIris, makeLights } from './look.js';
import { makeStirs } from './stir.js';
import { makeReach } from './reach.js';

const GLB = 'work/bestiary/octopus/octopus.glb';
const RUNTIME = 'eidoverse/bestiary/runtime/';
const V3 = THREE.Vector3, Q4 = THREE.Quaternion;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { const u = clamp01(x); return u * u * (3 - 2 * u); };
const mix = (a, b, t) => a + (b - a) * t;
const XAX = new V3(1, 0, 0), YAX = new V3(0, 1, 0), ZAX = new V3(0, 0, 1);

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
  const mk = () => ({ first: new Q4(), bends: poses.asleep[0].bends.map(() => new Q4()), scales: null });
  const five = () => ({ a: mk(), b: mk(), c: mk(), d: mk(), e: mk() });
  const scratch = arms.map(five), scratchJ = arms.map(five);
  const standing = poses.stand.map((s) => !!s);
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

  // ---- an arm's own life: it is never still. Three things move in an arm that stands, each out of step with the
  // others and with every other arm (two rates apiece, never in a simple ratio, and the arm's own phases):
  //   a sway    the column leans and comes back, the lean running up it from the sea, so that its top follows late
  //   a breath  its coil winds a little tighter and lets out again
  //   a feel    its last joints flick and curl, quicker and smaller
  // `kick[j]` swells the sway for a few seconds after an arm comes to its stand (it overshoots and settles). An arm
  // out on the water takes little of this (`still` 0 .. 1): its reach has a life of its own (reach.js).
  const _w = new Q4(), _id = new Q4();
  let breathAt = 0, lastT = null;
  const SWAY = opts.sway ?? 1;
  const phase = arms.map((a, j) => [0, 1, 2, 3, 4, 5].map((i) => 6.2832 * Loco.hash01(j * 7 + i, opts.seed ?? 3)));
  const kick = arms.map(() => 0);
  const waveOf = (j, t, amp, still = 0) => {
    const p = phase[j], live = 1 - 0.75 * still, lean = amp * live * (1 + 1.6 * kick[j]);
    const breath = 0.11 * live * (Math.sin(0.62 * t + p[1]) + 0.5 * Math.sin(1.07 * t + p[4]));
    return (k, u, q) => {
      const above = u < 0.45 ? 0.2 : Math.min(1, 0.2 + (u - 0.45) * 2.4);      // (little of it under the sea)
      let a = lean * above * (Math.sin(0.83 * t - 3.4 * u + p[0]) + 0.6 * Math.sin(0.47 * t - 2.1 * u + p[1]));
      let b = lean * above * 0.8 * (Math.sin(0.71 * t - 3.0 * u + p[2]) + 0.6 * Math.sin(1.13 * t - 4.4 * u + p[3]));
      if (u > 0.8) {
        const e = live * (u - 0.8) / 0.2;
        a += e * 0.045 * Math.sin(1.9 * t - 9 * u + p[4]);
        b += e * 0.035 * Math.sin(2.6 * t - 12 * u + p[5]);
      }
      if (u > 0.7) {
        // (the bend the pose has here, and a share of it again, or of its undoing)
        const e = Math.min(1, (u - 0.7) / 0.15) * breath;
        _w.copy(q);
        if (e < 0) _w.invert();
        q.multiply(_w.slerp(_id, 1 - Math.abs(e)));
      }
      q.multiply(_w.setFromAxisAngle(ZAX, a)).multiply(_w.setFromAxisAngle(YAX, b));
    };
  };

  // ---- the rise, arm by arm. Each standing arm keeps its own progress (0 asleep .. 1 standing). Once `rise` passes the
  // arm's gate on the way up (riseGates.up, by the arm's order) it comes up at its own pace, `upSeconds` from the
  // rosette to its stand whatever `rise` does meanwhile; once `rise` falls past its gate on the way down (riseGates.down:
  // the last up goes under first) it goes under in `downSeconds`. The first `under` share of its progress gathers it,
  // unseen, from the rosette into a column under its stand (root first: a joint's share runs `LAG` behind the root's);
  // the rest raises it through its key poses, slow to start and slow to settle. The hanging arms follow `rise` itself.
  // With the director's rise (5.6 .. 10.4 s after the wake's first bar line, eased) the gates start the four arms at
  // 5.7, 6.4, 7.4 and 8.4 s; each gathers under the sea for 1.5 s, then rises for 4.5 s: the first curled end breaks
  // the sea at about 7.6 s, and the last arm settles at its stand at about 14.4 s.
  const LAG = 0.6;
  const rootFirst = (x) => (u) => smooth(x * (1 + LAG) - LAG * u);
  const GATES = { up: [0.001, 0.075, 0.34, 0.62], down: [0.56, 0.77, 0.92, 0.997], upSeconds: 6.0, downSeconds: 4.0, under: 0.25, late: 0.45, ...opts.riseGates };
  const progress = arms.map(() => 0), aim = arms.map(() => 0);
  let riseBefore = 0;
  function stepRise(step) {
    const r = state.rise, dr = r - riseBefore;
    riseBefore = r;
    poses.stand.forEach((st, j) => {
      if (!st) return;
      if (state.arms) { progress[j] = aim[j] = behind[j] = clamp01(state.arms[j] ?? 0); return; }
      if (r >= 0.999) aim[j] = 1;
      else if (r <= 0.001) aim[j] = 0;
      else if (dr > 1e-7 && r >= GATES.up[st.order]) aim[j] = 1;
      else if (dr < -1e-7 && r < GATES.down[st.order]) aim[j] = 0;
      if (aim[j] < progress[j] && reach.busy(j)) return;   // (an arm out on a reach is gathered in before it goes under)
      const was = progress[j];
      progress[j] = aim[j] > progress[j] ? Math.min(aim[j], progress[j] + step / GATES.upSeconds) : Math.max(aim[j], progress[j] - step / GATES.downSeconds);
      behind[j] += (progress[j] - behind[j]) * (1 - Math.exp(-step / GATES.late));
      if (was < 0.9 && progress[j] >= 0.9) kick[j] = 1;    // (it comes to its stand: it sways a while)
    });
  }
  // the rise's ease: gathering speed over its first 40 %, then a long settle (the last fifth of the way takes over a
  // third of the time); the two pieces meet with the same slope
  const heavy = (x) => { const u = clamp01(x); return u < 0.4 ? 2.644 * u * u : 0.423 + 0.577 * (1 - (1 - (u - 0.4) / 0.6) ** 2.2); };
  // a standing arm's pose at progress p (into `out`). Its end follows a moment behind the rest of it (`behind[j]`: the
  // arm's progress as it was `GATES.late` seconds ago, smoothly): the hook it comes up with winds on into its coil a
  // little after the column under it has stopped, and lets out a little before the column goes down
  const behind = arms.map(() => 0), lateScratch = arms.map(mk);
  function risingPose(j, p, out) {
    const keys = poses.rising[j], arm = arms[j];
    if (p <= GATES.under) return mixPose(arm, poses.asleep[j], keys[0], rootFirst(smooth(p / GATES.under)), out);
    const at = (q, into) => {
      const s = heavy((q - GATES.under) / (1 - GATES.under)) * (keys.length - 1), i = Math.min(keys.length - 2, Math.floor(s));
      return mixPose(arm, keys[i], keys[i + 1], s - i, into);
    };
    const now = at(p, out), q = Math.max(GATES.under, behind[j]);
    return Math.abs(p - q) < 1e-4 ? now : mixPose(arm, now, at(q, lateScratch[j]), (u) => smooth((u - 0.7) / 0.22), out);
  }

  // ---- reach: ONE standing arm reaches for the point (reach.js: which arm, its going out, its lying there, its
  // being gathered in; every pose of it laid along a path drawn for that frame). An arm still rising is not free to
  // reach. The others lean toward the point a little.
  const reach = makeReach({ arms, poses, opts: opts.reach, random: opts.random });
  const wasOut = arms.map(() => false);
  let attend = 0;                                          // how much the arms that do not reach attend to the point (0 .. 1)
  const leanMax = (opts.leanMax ?? 14) * Math.PI / 180;
  const _have = new V3(), _want = new V3(), _full = new Q4(), _joints = [];
  function leanOf(arm, pose, amount) {
    const J = jointsOf(arm, pose, _joints);
    const g = frames.awake;
    const sea = g.toCreature(new V3(0, 0, 0)).y;           // about the sea's level in the creature's space
    const from = J.findIndex((p) => p.y > sea);
    if (from < 1 || from > arm.n - 6) return null;
    _have.subVectors(J[Math.min(arm.n - 1, from + 7)], J[from]).normalize();
    _want.copy(g.toCreature(reach.at)).sub(J[from]).normalize();
    _full.setFromUnitVectors(_have, _want);
    const angle = 2 * Math.acos(Math.min(1, Math.abs(_full.w))), most = leanMax * amount;
    return { from, over: 6, q: new Q4().slerp(_full, angle > most ? most / angle : 1) };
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

  // ---- movements in its sleep (stir.js)
  const stirs = makeStirs({ arms, poses, frames, world, lights, random: opts.random });
  let stirNow = { tip: null, heave: 0, roll: 0 };

  // ---- an arm's pose now (into its scratch): rising or hanging, a stir's tip, the reach
  function poseOf(j, sc) {
    const arm = arms[j];
    if (state.bind) return bind[j];
    let pose = poses.rising[j] ? risingPose(j, progress[j], sc.a)
      : mixPose(arm, poses.asleep[j], poses.up[j], rootFirst(smooth(state.rise)), sc.a);
    // a tip in its sleep: gathered under its point (`w`), then up through its keys (`rise`), its curl let out and
    // wound again while it stands (`open`). (the tip's poses keep the sleeping run to their `from` joint, so the whole
    // arm blends to them and only its end moves)
    const tp = stirNow.tip;
    if (tp && tp.j === j && tp.w > 0) {
      const r = clamp01(tp.rise) * (tp.keys.length - 1), i = Math.min(tp.keys.length - 2, Math.floor(r));
      let end = mixPose(arm, tp.keys[i], tp.keys[i + 1], r - i, sc.d);
      if (tp.open > 0) end = mixPose(arm, end, tp.opened, tp.open, sc.e);
      pose = mixPose(arm, pose, end, tp.w, sc.b);
    }
    return reach.pose(j) || pose;
  }

  const api = {
    group, mount, motion, eyes, iris, rock, lights, transmit, measures, oct, arms, poses, frame, frames, state, scale, head, stirs,
    progress, gates: GATES, reach,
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
      // the arms' own pace, and a movement in its sleep if one is running
      stepRise(step);
      stirNow = stirs.update(step, Math.max(state.wake, state.rise));
      // the body: risen and pitched by the lift (the island with it), the head on its own joints a little ahead of it
      const kb = smooth(state.lift), kh = Math.max(restHead / headRise, smooth(Math.min(1, state.lift * 1.12)));
      placeBody(mountLift * kb, mountPitch * kb, 0.25 * vent + stirNow.heave, stirNow.roll);
      head.set(kh);
      motion.head = kh * headRise;
      group.updateMatrixWorld(true);
      // the reach: the point is followed while it is held, one free standing arm goes out to it, and an arm that was
      // out is gathered in (reach.js)
      const held = !!state.reach && state.rise > 0.9;
      reach.update(step, t, held ? state.reach : null, (j) => progress[j] > 0.995);
      attend += ((held ? 1 : 0) - attend) * (1 - Math.exp(-step / 0.7));
      // the arms
      oct.group.getWorldQuaternion(groupQ).invert();
      bodyBone.getWorldQuaternion(parentQ).premultiply(groupQ);   // the crown's rotation in the creature's space
      const amp = 0.012 * SWAY;
      arms.forEach((arm, j) => {
        if (state.bind) { applyPose(arm, bind[j], parentQ); return; }
        const out = reach.busy(j);
        if (wasOut[j] && !out) kick[j] = Math.max(kick[j], 0.7);        // (back on its stand: it sways a while)
        wasOut[j] = out;
        kick[j] *= Math.exp(-step / 2.2);
        const pose = poseOf(j, scratch[j]);
        const w = reach.weight(j), leaning = smooth(state.rise) * attend;
        const lean = !out && leaning > 0.01 && standing[j] && state.rise > 0.5 ? leanOf(arm, pose, leaning) : null;
        // (an arm on its way up or down sways more: the water lets go of it, or takes it)
        const moving = standing[j] ? Math.sin(Math.PI * clamp01((progress[j] - GATES.under) / (1 - GATES.under))) : 0;
        applyPose(arm, pose, parentQ, waveOf(j, t, amp * (1 + 1.3 * moving), w), lean);
      });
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
      motion.eyeHeight = eyes.L.centre(_have).y;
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
      return jointsOf(arms[j], poseOf(j, scratchJ[j])).map((p) => p.applyMatrix4(g));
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
