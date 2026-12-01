// The kraken's two held poses, as arm paths.
//
//   ASLEEP   the arms gathered under the island as a draped rosette: each runs out from the crown and turns back in a
//            slack loop, tip inward; two hang lower and roll under.
//   UP       four arms run out under the water, break the surface around the island and stand in curls; the rest hang.
//
// Paths are drawn in the world's frame (y up, the sea at y = 0, the animal's middle at the origin, the animal facing
// +z) and handed to the chains in the creature's own space through `frame`. Every length in the tables below is in
// metres for an animal at 300 times life size, and is scaled with the animal: the poses keep their shape at any scale.
import { THREE } from '../world.js';
import { pen, layArm } from './arms.js';

const V3 = THREE.Vector3;
const DEG = Math.PI / 180;

// Asleep, per arm in the order of the creature's chains:
//   run   [out, up, side] from the arm's root (a negative second number is below it): the points its first stretch
//         passes through
//   coil  from: where along the arm (0..1) the loop starts;  turns: how far round it goes;
//         way: 'left' / 'right' a flat loop to that side, 'in' rolled toward its suckers, 'out' toward its back;
//         drift: how far it leaves its plane;  tight: the share of the turning kept for the thin end;
//         flick: the tip's last counter-turn (a share of a turn)
//   up    (optional) how the arm hangs while others are up, if not as UP_REST says: lift scales its depths, turns its loop
// Neighbours lie at different depths (one loop high, the next low), so a loop that turns back toward the next arm
// passes over or under it.
const ASLEEP = [
  { run: [[27, -11, -2], [54, -30, -9]], coil: { from: 0.30, turns: 0.76, way: 'right', drift: -0.30, tight: 0.26, flick: 0.10 } },  // R1: low loop
  { run: [[30, -4, 0], [64, -10, -5]], coil: { from: 0.31, turns: 0.60, way: 'right', drift: 0.25, tight: 0.16, flick: 0.16 } },     // R2: high, wide and open
  { run: [[23, -13, 2], [40, -36, 4]], coil: { from: 0.24, turns: 1.02, way: 'in', drift: 0.40, tight: 0.25, flick: 0.06 } },        // R3: hangs, rolled under
  { run: [[27, -12, 3], [54, -32, 10]], coil: { from: 0.28, turns: 0.84, way: 'left', drift: -0.35, tight: 0.34, flick: 0.18 } },    // R4: low loop, forward
  { run: [[20, -16, 2], [32, -46, 5], [34, -80, 2]], coil: { from: 0.40, turns: 0.62, way: 'in', drift: -0.55, tight: 0.30, flick: 0.12 } },   // L4: hangs deep, an open hook
  { run: [[30, -4, 2], [62, -9, 9]], coil: { from: 0.30, turns: 0.70, way: 'left', drift: 0.30, tight: 0.36, flick: 0.20 } },        // L3: high, trails back
  { run: [[27, -11, 2], [55, -31, 8]], coil: { from: 0.27, turns: 0.88, way: 'left', drift: -0.35, tight: 0.22, flick: 0.08 }, up: { lift: 1.25, turns: 0.74 } },  // L2: low loop
  { run: [[30, -3, 3], [60, -8, 10]], coil: { from: 0.31, turns: 0.84, way: 'left', drift: 0.20, tight: 0.28, flick: 0.05 } },       // L1: high loop
];

// Up, by chain name:
//   at     [distance from the crown (where the arms start), degrees from +z toward +x]: where the arm breaks the surface
//   stem   [outward, sideways, height] from that point: what the arm passes through above the water
//   coil   as above (without `from`: the coil is all the arm has left past the stem's last point)
//   sag    (optional) how far the run under the water dips between the crown and the point (6 when absent)
// At the waterline an arm that came out from the crown and turned up has its suckers facing the open sea: 'in' rolls
// its end outward and down over them, 'out' rolls it back toward the body and shows them along the outside.
// The four stand ahead, to both sides and behind, clear of the lines the eyes look along (about 55 degrees either
// side of ahead); the one behind is the tallest, so it shows over an island from the front.
// Two limits shape the table. An arm is thick where it starts (a sixteenth of its length across), so it comes up no
// nearer the crown than about 0.4 of its length: nearer, its first joints would have to fold. And a coil turns no
// more than about 28 degrees at a joint, or the thin end shows its bones (the last third of an arm has a joint every
// 2.4 % of its length).
const UP = {
  arm0: { at: [100, -14], stem: [[9, -5, 19], [17, -13, 35], [20, -24, 46]], coil: { turns: 0.85, way: 'in', drift: -0.4, tight: 0.30, flick: 0.06 } },
  arm2: { at: [100, -108], stem: [[5, -3, 22], [5, -7, 42]], coil: { turns: 1.05, way: 'out', drift: -0.35, tight: 0.36, flick: 0.0 } },
  arm5: { at: [98, 104], stem: [[7, 5, 15], [8, 19, 29], [3, 35, 35]], coil: { turns: 0.74, way: 'in', drift: 0.6, tight: 0.30, flick: 0.12 } },
  arm4: { at: [112, 160], stem: [[5, 3, 20], [8, 8, 38], [5, 12, 52]], coil: { turns: 0.62, way: 'out', drift: 0.5, tight: 0.35, flick: 0.12 } },
};
// the arms that stay down while the others are up: awake, they gather a little under the body
const UP_REST = { lift: 0.9, coilTurns: 1.0 };

// A chain spans a curve by chords, so it uses a little more of the path than its own length: every path runs on
// straight for this share of the arm past its end, and the last joints never run out of path.
const SPARE = 0.06;

const hash = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

function coilOf(c, length, seed = 0) {
  // curvature (radians per unit length): a slack loop that is never a true circle (its bend swells and eases along
  // it), a share of the turning (`tight`) kept for the end, which winds tighter as the arm thins, and a last
  // counter-turn of the tip (`flick`)
  const total = c.turns * 2 * Math.PI, tight = c.tight ?? 0.3, flick = (c.flick ?? 0) * 2 * Math.PI;
  const ph = hash(seed) * 6.2832, ph2 = hash(seed + 17) * 6.2832;
  const shape = (u) => ((1 - tight) + tight * 3 * u * u) * (1 + 0.38 * Math.sin(2 * Math.PI * 1.35 * u + ph) * (1 - u * u));
  const tip = (u) => (u > 0.75 ? -flick * Math.sin(Math.PI * (u - 0.75) / 0.25) * (Math.PI / 2) / 0.25 : 0);   // integrates to -flick
  const k = (u) => (total / length) * shape(u) + tip(u) / length;
  const drift = (u) => (c.drift || 0) * (total / length) * 0.35 * Math.sin(2 * Math.PI * 0.8 * u + ph2);
  if (c.way === 'in') return { pitch: (u) => -k(u), yaw: drift };
  if (c.way === 'out') return { pitch: k, yaw: drift };
  if (c.way === 'left') return { yaw: k, pitch: drift };
  return { yaw: (u) => -k(u), pitch: drift };
}

// frame: { scale, toWorld(creaturePoint), toCreature(worldPoint) }; returns every arm's pose for each state
export function buildPoses(arms, frame) {
  const S = frame.scale, K = S / 300;                      // K: the tables' metres to this animal's
  const asleep = [], up = [];
  // the crown: the point the arms start round, at the sea's level
  const crown = arms.reduce((c, a) => c.add(frame.toWorld(a.root)), new V3()).multiplyScalar(1 / arms.length).setY(0);
  arms.forEach((arm, j) => {
    const side = new V3(arm.out.z, 0, -arm.out.x);         // level, across the arm
    const rootW = arm.root.clone().multiplyScalar(S);      // offsets are added in metres, then scaled back
    const at = (r) => rootW.clone().addScaledVector(arm.out, r[0] * K).addScaledVector(side, r[2] * K).add(new V3(0, r[1] * K, 0)).multiplyScalar(1 / S);
    const start = (down) => new V3().copy(arm.out).multiplyScalar(Math.cos(down)).add(new V3(0, -Math.sin(down), 0));
    const aboral0 = new V3(0, 1, 0);

    // ---- asleep
    const A = ASLEEP[j % ASLEEP.length];
    const hang = (spec, k = 1, turns = spec.coil.turns) => {
      const p = pen(arm.root, start(14 * DEG), aboral0);
      p.through(spec.run.map((r) => at([r[0], r[1] * k, r[2]])), { to: spec.coil.from * arm.length });
      const rest = arm.length - p.length;
      p.curl(rest, coilOf({ ...spec.coil, turns }, rest, j));
      return layArm(arm, p.curl(SPARE * arm.length));
    };
    asleep.push(hang(A));

    // ---- up
    const U = UP[arm.name];
    if (!U) { up.push(hang(A, A.up?.lift ?? UP_REST.lift, A.up?.turns ?? UP_REST.coilTurns * A.coil.turns)); return; }
    const az = U.at[1] * DEG;
    const shore = new V3(Math.sin(az), 0, Math.cos(az));   // from the crown out through the point
    const along = new V3(shore.z, 0, -shore.x);
    const surf = crown.clone().addScaledVector(shore, U.at[0] * K);    // where the arm breaks the surface
    const rootWorld = frame.toWorld(arm.root);
    const W = (v) => frame.toCreature(v);
    const stem = U.stem.map((s) => surf.clone().addScaledVector(shore, s[0] * K).addScaledVector(along, s[1] * K).add(new V3(0, s[2] * K, 0)));
    // under water the arm leaves the crown the way it points, runs out with a slight sag and turns up under the
    // point; past the stem's last point, all the length it has left is its curl
    const first = rootWorld.clone().addScaledVector(arm.out, 20 * K); first.y -= 5 * K;
    const under = surf.clone().addScaledVector(shore, -(14 + U.stem[0][0] * 0.8) * K).addScaledVector(along, -U.stem[0][1] * 0.8 * K);
    under.y = -17 * K;
    const sag = first.clone().lerp(under, 0.5); sag.y -= (U.sag ?? 6) * K;
    const p = pen(arm.root, start(20 * DEG), aboral0).through([W(first), W(sag), W(under), W(surf), ...stem.map(W)]);
    const rest = Math.max(arm.length - p.length, 0.02);
    p.curl(rest, coilOf(U.coil, rest, j + 40));
    up.push(layArm(arm, p.curl(SPARE * arm.length)));
  });
  return { asleep, up, raised: arms.map((a) => !!UP[a.name]) };
}
