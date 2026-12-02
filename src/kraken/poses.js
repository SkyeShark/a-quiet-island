// The kraken's arm poses, as arm paths.
//
//   ASLEEP   the arms gathered under the island as a draped rosette: each runs out from the crown and turns back in a
//            slack loop, tip inward; two hang lower and roll under.
//   RISE     (drawn every frame while an arm comes up or goes under) a standing arm part of the way up: the arm's run
//            under the sea to below its stand, then its stem and coil as they stand (UP), let down into the sea. Wholly
//            down, it hangs as a column under its stand, its top just under the surface, its end an open hook; the
//            hooked end breaks the sea first, at the stand, and winds on into the standing coil as the column comes up
//            under it. The run dips as deep as it must to spend the arm's length, so the arm is its own length at
//            every moment.
//   UP       four arms standing out of the sea round the island, each breaking the surface well off the shore; the
//            other four hang under the body.
//   REACH    (made while a finger holds the sea, a fresh path every frame) a standing arm on its way out to a point on
//            the sea and lying there: a bend that travels out along the arm from its stand to its tip. Behind the bend
//            the arm lies low in the sea, straight toward the point, round the island and the animal's own head, its
//            back up and its suckers to the water; ahead of it the rest still stands, carried on the bend, bending
//            over toward the point (from its base first, hanging over by its weight, its curled end hanging back),
//            and comes down into it, the coil last. Laid, its end, drawn in fine,
//            lifts out of the water and winds round the point from its near side in a spiral that rears off the water
//            and comes down on it (or, for a point it cannot curl round, lifts and feels toward it). Its run under the
//            sea pays out what the reach needs.
//   GATHER   (after the finger lifts) the arm drawn back to its stand, which is not the reach run backwards: what lay
//            in the sea floats up and its end lifts off the point; it rears up from its stand in a round arch over the
//            line it lay along, what still lies on the water is drawn in along that line with the end carried in at
//            its end as the coil it stands with, lifted along the line of the arch's end as nothing lies before it,
//            and the arch closes into the stand, the coil coming over as one.
//   TIP      (a movement in its sleep, drawn every frame of it) one sleeping arm's end, drawn in fine, brought up under
//            a point on the sea and out of the water there as a curl.
//
// Paths are drawn in the world's frame (y up, the sea at y = 0, the animal's middle at the origin, the animal facing
// +z) and handed to the chains in the creature's own space through a frame. Asleep the animal lies as it rests; the
// other poses are drawn for the body as it stands awake (risen and pitched: index.js), so they meet the sea and the
// island where the tables say. Lengths in the ASLEEP table are metres for an animal 300 times life size and scale with
// it; the standing arms' places are metres in the world (the island does not scale with the animal).
import { THREE } from '../world.js';
import { pen, sample, reshape, layArm, jointsOf, taperScales, lengthOf, profileOf } from './arms.js';

const V3 = THREE.Vector3, Q4 = THREE.Quaternion, M4 = THREE.Matrix4;
const DEG = Math.PI / 180;
const smooth = (x) => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };

// Asleep, per arm in the order of the creature's chains:
//   run   [out, up, side] from the arm's root (a negative second number is below it): the points its first stretch
//         passes through
//   coil  from: where along the arm (0..1) the loop starts;  turns: how far round it goes;
//         way: 'left' / 'right' a flat loop to that side, 'in' rolled toward its suckers, 'out' toward its back;
//         drift: how far it leaves its plane;  tight: the share of the turning kept for the thin end;
//         flick: the tip's last counter-turn (a share of a turn)
//   up    (optional) how the arm hangs while others stand, if not as HANG says: lift scales its depths, turns its loop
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
// the arms that stay down while the others stand: awake, they gather a little under the body
const HANG = { lift: 0.9, coilTurns: 1.0 };

// The standing arms, by chain name. Places are in the world's frame, about the island's middle (ISLAND.middle):
//   bearing  degrees from +z toward +x (the animal's left) of the place the arm breaks the sea;  r  metres from the
//            island's middle to that place (the island's shore lies 28 to 57 m from it, its trees inside that)
//   stem     [outward (away from the island), sideways, height] metres from that place: what the arm passes through
//            above the sea
//   coil     as ASLEEP's, without `from`: the coil is what the arm has left past the stem
//   above    metres of arm from where it breaks the sea to the tip: the rest runs under the sea, dipping as deep as it
//            must to spend it
//   order    which comes up first (0) .. last
//   hand     which way its end curls round a point it reaches for: 1 to its left, -1 to its right
// Out of the crown an arm runs under the sea with its back up; where it turns up to stand, its suckers face the open
// sea and its back the island. 'in' rolls its end outward over the suckers, away from the island.
// The four are made to differ as a real animal's raised arms do: one rises in an S and turns its tip aside in a tight
// spiral, one arches over outward with its end hanging, the tallest leans back and opens a loose curl, the last bends
// in and rolls its tip under.
const UP = {
  arm5: { bearing: 54, r: 108, stem: [[9, 5, 24], [17, 11, 48], [10, 20, 70], [-3, 25, 82]], coil: { turns: 0.85, way: 'left', drift: 0.5, tight: 0.3, flick: 0.12 }, above: 150, order: 0, hand: 1 },
  arm2: { bearing: -60, r: 104, stem: [[6, -3, 26], [15, -6, 50], [29, -9, 63]], coil: { turns: 0.62, way: 'in', drift: -0.35, tight: 0.3, flick: 0.16 }, above: 156, order: 1, hand: -1 },
  arm4: { bearing: 138, r: 98, stem: [[3, -4, 34], [-3, -7, 68], [-1, 2, 100]], coil: { turns: 0.72, way: 'right', drift: 0.4, tight: 0.22, flick: 0.08 }, above: 168, order: 2, hand: 1 },
  arm3: { bearing: -136, r: 102, stem: [[7, 5, 27], [5, 12, 56], [-6, 10, 79]], coil: { turns: 0.9, way: 'in', drift: -0.3, tight: 0.26, flick: 0.10 }, above: 164, order: 3, hand: -1 },
};

// The island the standing arms keep out of, when its own ground is not given (keepOutShore below): an ellipse about
// its middle (x, z) with these half-widths across x and along z, and how far beyond its line any part of an arm above
// the sea stays. The island rides the animal, which moves it by a few metres at most: the margin covers that.
export const ISLAND = { middle: [0, -38], half: [49, 59], margin: 16 };

// The animal's own head and eye turrets, which stand out of the sea off the island's bow when it is awake: a disc in
// plan (its middle and its radius) that a reaching arm keeps out of as it keeps out of the island. The radius is as
// wide as keeps an arm lying on the water from standing between the eyes and a camera that looks down on them from
// far off (an arm 16 m thick within 60 m of the eyes hid their lower half from the wide shot).
export const HEAD = { at: [0, 31], radius: 50 };

// A rise (RISE above): how far round a standing arm's end is turned while it is wholly down (a share of a full turn):
// an open hook, a little under half a turn whatever the arm's standing coil (less, and a long end lies out as a low
// arch that breaks the sea far from its stand; a full turn breaks it as a ring); and how far under the sea its top
// is then (metres).
const RISE_HOOK = 0.45, RISE_CLEAR = 9;

// A reach (REACH above), metres: the arm's last `over` joints are drawn in to `end` of their size at the tip (a finer
// end, which can wind tighter than the file's 8.7 m bones allow at full size); `curl` of that end goes round the point
// when the arm has it to spare, never less than `hook` (`feel` for a point well out of its reach, which it feels
// toward with that much of itself lifted off the water), winding in from radius[0] to radius[1] and rearing `arch`
// off the water on the way. The arm runs STRAIGHT toward the point and its end winds round it from the near side:
// short of the point it turns first a little away from the side it winds to, round a circle of radius `entry`, and
// goes on round the point from where that circle meets the curl's first circle (an S, so its heading never breaks).
// The arm lies in the sea, carried by the water, low: at the shares `at` of the way it is sunk `sink` of its thickness
// (its middle line that far under its own radius over the sea's level there) as it comes down, and once it has lain a
// moment `laid`: the thick stretch by its stand keeps a third of itself out, the thinner stretch toward its curl
// settles lower, the sink rising along it, until its back is just awash and the sea's crests wash over it now and
// then; where its curl begins it is sunk
// lift[0] of its thickness and comes clear of the water over the curl's first lift[1] metres, to `rest` under its
// underside where its tip comes down. Under the sea it comes up to its stand from exit[0] behind it and exit[1] down,
// heading the way it will lie; a point nearer its stand than `near` is taken that far out. The bend that travels
// along it turns no tighter than a radius of bend[1] times the arm's thickness there (bend[0] metres at the least);
// the coil of what still stands ahead of it, which hangs back from the stem's lean behind a bend of `coilBend` metres
// at its root, takes all of it over the last `hangs` metres the bend comes to it.
const REACH = { end: 0.55, over: 11, curl: 74, hook: 28, feel: 66, radius: [22, 6], entry: 10, arch: 11, at: [0.2, 0.45, 0.72, 0.9], sink: [0.68, 0.66, 0.64, 0.62], laid: [0.68, 0.66, 0.86, 0.95], lift: [0.6, 22], rest: 0.4, exit: [24, 22], near: 52, bend: [11, 2.1], hangs: 40, coilBend: 20 };
// how far short of the point the straight run ends and the end's S begins (the S's circle touches the curl's first
// circle there: (R + entry)^2 = E^2 + entry^2)
const ENTRY = Math.sqrt(REACH.radius[0] ** 2 + 2 * REACH.radius[0] * REACH.entry);

// A gathering (GATHER above): first, over the first float[0] of it, what lies in the sea floats up out of it by its
// own buoyancy, float[1] of its own radius (from `from` metres out from its stand on), and its end lets go of the
// point: the end (the length it curled round the point with) lifts straight off it letGo[0] metres more, what lies
// before it rising to it over letGo[1] metres; then, over roll[0] .. roll[1] of the gathering, the end takes the
// shape of the coil it has standing, so that it is carried in as that coil, never trailed. The arch is grown by
// `rear` of the gathering: its foot starts foot[0] of the arm's lying length from the stand and ends foot[1] metres
// from it, it is as tall as `top` of the stand's own height, and it passes through `arch` ([share of the way to the
// foot, share of its height]: steep by the stand, its crest before half way); the arm is taken as lying again from
// `land` metres past the foot; over close[0] .. close[1] of the gathering the arch closes into the stand, the places
// toward the coil `late` of that time behind the base (the coil goes with its root); over turn[0] .. turn[1] the
// arm's base turns from lying back to the way it comes up to stand; over the first `leave` of it the arm's line over
// the water goes from the line it lay along to the arch's; once nothing lies before the coil it hangs from the arch's
// end along the line of the arch's last `chord` metres.
const GATHER = { float: [0.1, 1.0], from: 14, letGo: [7, 15], roll: [0.1, 0.5], rear: 0.62, foot: [0.7, 56], top: 0.86, arch: [[0.18, 0.78], [0.45, 1], [0.72, 0.55]], land: 14, close: [0.42, 1.0], late: 0.3, turn: [0.45, 0.9], leave: 0.12, chord: 60 };

// A tip in its sleep (TIP above): its last `flat` joints drawn in to `end` of their size, the change coming in over
// the `over` joints before them (under the sea): what comes up is a fine end 3.5 m thick at the water, where the arm
// as modelled is 7 m thick that far from its tip. `curl` metres of that end stand out of the sea on a stem `stem`
// metres high, rolled toward its suckers with a radius from radius[0] to radius[1] (the stem is taller than the roll's
// radius, so the roll hangs clear of the water); wholly down, its top is `clear` metres under the sea.
const TIP = { end: 0.42, over: 4, flat: 11, stem: 8.5, curl: 26, radius: [7, 4.6], clear: 3 };

// A chain spans a curve by chords, so it uses a little more of the path than its own length: every path runs on
// straight for this share of the arm past its end, and the last joints never run out of path.
const SPARE = 0.06;

const hash = (i) => { const x = Math.sin(i * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const chords = (pts) => { let l = 0; for (let i = 1; i < pts.length; i++) l += pts[i].distanceTo(pts[i - 1]); return l; };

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

// How far a point is outside the island's keep-out line (metres, in plan; negative inside), and the bearing
// (radians about the island's middle) and the line's own distance from the middle at that bearing
export function keepOut(island = ISLAND) {
  const [mx, mz] = island.middle, [ax, az] = island.half;
  const line = (b) => 1 / Math.sqrt((Math.sin(b) / ax) ** 2 + (Math.cos(b) / az) ** 2) + island.margin;
  return lineAbout(mx, mz, line, 'ellipse');
}

// A keep-out carried round the head's disc as well (the reach's: asleep the head is under the sea and a tip may come
// up near it): a rounded bump on the line that meets the disc's far edge at the disc's own bearing and the disc's
// grazing points at its sides (a power of the cosine; between them it runs a few metres inside the disc, which the
// radius has room for), smoothly, so a path pushed out to the line never gets a corner there
function roundHead(keep, head = HEAD) {
  const mx = keep.middle.x, mz = keep.middle.z;
  const hx = head.at[0] - mx, hz = head.at[1] - mz, d = Math.hypot(hx, hz), far = d + head.radius, b0 = Math.atan2(hx, hz);
  // (at the bearing where a line from the middle grazes the disc, the bump is still the disc's distance out)
  const graze = Math.sqrt(Math.max(d * d - head.radius * head.radius, 1)), power = Math.log(graze / far) / Math.log(graze / d);
  return lineAbout(mx, mz, (b) => { const c = Math.cos(b - b0); return c <= 0 ? keep.line(b) : Math.max(keep.line(b), far * c ** power); }, keep.kind);
}

function lineAbout(mx, mz, line, kind) {
  return {
    middle: new V3(mx, 0, mz), line, kind,
    outside(x, z) { const b = Math.atan2(x - mx, z - mz); return Math.hypot(x - mx, z - mz) - line(b); },
    bearing(x, z) { return Math.atan2(x - mx, z - mz); },
    at(b, r = line(b)) { return new V3(mx + Math.sin(b) * r, 0, mz + Math.cos(b) * r); },
  };
}

// The keep-out line from the island's own ground: heightAt(x, z) in the island's frame (its middle at `at` in the
// world, [x, z]). Along each bearing from its middle the outermost ground at or above `level` is the shore; the line is
// that shore widened by `spread` degrees either way (so an inlet does not pull it in) and moved out by `margin` metres.
export function keepOutShore(heightAt, at = ISLAND.middle, { level = 0, margin = 16, spread = 7, reach = 160, step = 0.5 } = {}) {
  const n = 720, shore = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const b = (i / n) * 2 * Math.PI, sx = Math.sin(b), sz = Math.cos(b);
    let r0 = 0;
    for (let r = 0; r <= reach; r += step) if (heightAt(sx * r, sz * r) >= level) r0 = r;
    shore[i] = r0;
  }
  const w = Math.round((spread / 360) * n), line = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let k = -w; k <= w; k++) m = Math.max(m, shore[(i + k + n) % n]);
    line[i] = m + margin;
  }
  const lineAt = (b) => {
    const f = (((b / (2 * Math.PI)) % 1) + 1) % 1 * n, i = Math.floor(f), u = f - i;
    return line[i % n] * (1 - u) + line[(i + 1) % n] * u;
  };
  const keep = lineAbout(at[0], at[1], lineAt, 'shore');
  keep.shore = (b) => { const f = (((b / (2 * Math.PI)) % 1) + 1) % 1 * n; return shore[Math.round(f) % n]; };
  keep.margin = margin;
  return keep;
}

// frames: { rest, awake }, each { scale, toWorld(creaturePoint), toCreature(worldPoint) }; island: ISLAND's form;
// pause: an async function called between the heavier pieces (a page that is already drawing gives its frames a turn
// there), or none.
// Resolves to every arm's poses (asleep; up: on its stand, or hanging; low: a standing arm wholly down under its
// stand, null for one that hangs), the standing arms' places, risePath(j, s, wound): a standing arm part of the way
// up, plan(j, target): where arm j would lie to reach a point, reachCost(j, target): how far it would have to go,
// reachPath(j, plan, o) and gatherPath(j, plan, lay, o): the arm at one moment of its reach and of its being
// gathered in, tipPlan(j, target, o) and tipPath(plan, o): a sleeping arm's end brought up there, and the keep-out
// (setKeep replaces it, e.g. with keepOutShore once the island's ground is known).
export async function buildPoses(arms, frames, island = ISLAND, pause = null) {
  const S = frames.rest.scale, K = S / 300;                // K: the ASLEEP table's metres to this animal's
  let keep = keepOut(island), awakeKeep = roundHead(keep);  // the island's line, and the same carried round the head
  const asleep = [], up = [], low = [], stand = [];
  // the world's up and the sea's level in the creature's space, as the body stands awake
  const seaC = frames.awake.toCreature(new V3()), upC = frames.awake.toCreature(new V3(0, 1, 0)).sub(seaC).normalize();
  const heightC = (c) => (c.x - seaC.x) * upC.x + (c.y - seaC.y) * upC.y + (c.z - seaC.z) * upC.z;
  // where a drawn path first breaks the sea past its first few samples, counted in samples: between the two samples
  // on either side of the surface, by their heights, so that it moves on smoothly as the path moves (counted whole,
  // it hopped a sample at a time, and whatever is placed from it with it: the arm's end jittered back and forth).
  // `at`: the height in metres taken as the surface (an arm that lies sunk in the sea comes up to its stand at the
  // depth it lies at, and is out of the sea from there on)
  const breaksAt = (P, at = 0) => {
    const h = (c) => heightC(c) - at / S;
    const i = P.findIndex((c, k) => k > 8 && h(c) >= 0);
    if (i < 1) return P.length - 1;
    const h0 = h(P[i - 1]), h1 = h(P[i]);
    return h0 < 0 && h1 > h0 ? i - 1 - h0 / (h1 - h0) : i;
  };
  // a standing arm folds its slack away deep under the sea: there it is laid by its own length, not by chords
  // (arms.js layArm), so that the fold never makes the arm above it jump as it pays out or draws in
  const deep = { height: heightC, from: -45 / S, to: -20 / S };
  for (let j = 0; j < arms.length; j++) {
    const arm = arms[j];
    const side = new V3(arm.out.z, 0, -arm.out.x);         // level, across the arm
    const rootW = arm.root.clone().multiplyScalar(S);      // offsets are added in metres, then scaled back
    const at = (r) => rootW.clone().addScaledVector(arm.out, r[0] * K).addScaledVector(side, r[2] * K).add(new V3(0, r[1] * K, 0)).multiplyScalar(1 / S);
    const aboral0 = new V3(0, 1, 0);

    // ---- asleep (and hanging, for the arms that do not stand)
    const A = ASLEEP[j % ASLEEP.length];
    const hang = (spec, k = 1, turns = spec.coil.turns) => {
      const p = pen(arm.root, startOf(arm, 14), aboral0);
      p.through(spec.run.map((r) => at([r[0], r[1] * k, r[2]])), { to: spec.coil.from * arm.length });
      const rest = arm.length - p.length;
      p.curl(rest, coilOf({ ...spec.coil, turns }, rest, j));
      return layArm(arm, p.curl(SPARE * arm.length));
    };
    asleep.push(hang(A));

    const U = UP[arm.name];
    if (!U) {
      const h = hang(A, A.up?.lift ?? HANG.lift, A.up?.turns ?? HANG.coilTurns * A.coil.turns);
      up.push(h); low.push(null); stand.push(null);
      if (pause) await pause();
      continue;
    }

    // ---- standing: where it breaks the sea, and the run under the sea to there
    const W = (v) => frames.awake.toCreature(v);
    const b = U.bearing * DEG;
    const shore = new V3(Math.sin(b), 0, Math.cos(b));      // outward from the island's middle
    const along = new V3(shore.z, 0, -shore.x);
    const P = keep.middle.clone().addScaledVector(shore, U.r);
    const root = frames.awake.toWorld(arm.root);
    const first = root.clone().addScaledVector(arm.out, 20 * K); first.y -= 6 * K;
    const under = P.clone().addScaledVector(shore, -9); under.y = -30;
    const stem = U.stem.map((s) => P.clone().addScaledVector(shore, s[0]).addScaledVector(along, s[1]).add(new V3(0, s[2], 0)));
    // the run is the arm's length less what stands above the sea at its stand
    const want = arm.length - U.above / S;

    // The arm with its stem and coil let down into the sea by `drop` metres: the run to below the stand (it dips as
    // deep as spends `want`: a deeper dip spends more of the arm), then the stem, then all the arm has left as its
    // coil. The coil runs on over the spare too (a straight spare showed above the sea as a stiff stick at the tip)
    const standAt = (drop, coil) => {
      const d = (v) => v.clone().setY(v.y - drop);
      const Pd = d(P), ud = d(under), stemD = stem.map(d);
      const runD = (sagY) => { const sag = first.clone().lerp(ud, 0.45); sag.y = sagY; return [first, sag, ud, Pd]; };
      const len = (sagY) => pen(arm.root, startOf(arm, 20), aboral0).through(runD(sagY).map(W)).length;
      let a = Math.min(first.y + (ud.y - first.y) * 0.45, -36), z = -360;
      if (len(a) < want) { for (let it = 0; it < 22; it++) { const mid = 0.5 * (a + z); if (len(mid) < want) a = mid; else z = mid; } z = 0.5 * (a + z); }
      else z = a;
      const run = runD(z);
      const p = pen(arm.root, startOf(arm, 20), aboral0).through([...run, ...stemD].map(W));
      const rest = Math.max(arm.length * (1 + SPARE) - p.length, 0.02);
      const coilAt = { P: p.position, heading: p.heading, aboral: p.aboral, rest, from: p.length };   // where the coil begins (and how far along the arm), and how long it is
      p.curl(rest, coilOf(coil, rest, j + 40));
      return { pose: layArm(arm, p, null, deep), path: p, run, coilAt };
    };
    const topOf = (pts) => { let m = -Infinity; for (const c of pts) m = Math.max(m, frames.awake.toWorld(c).y); return m; };

    // UP: the arm at its stand
    const u = standAt(0, U.coil);
    up.push(u.pose);
    if (pause) await pause();
    // what a rise takes from the stand (risePath below): how high the arm's top stands, and how high it would stand
    // with its end opened to the hook it has while it is down (an opened coil stands taller than the wound one)
    const top = topOf(u.path.P);
    const hook = Math.min(RISE_HOOK, U.coil.turns);
    const c = u.coilAt, own0 = topOf(pen(c.P, c.heading, c.aboral).curl(c.rest, coilOf({ ...U.coil, turns: hook, flick: 0 }, c.rest, j + 40)).P);
    low.push(null);                                        // (drawn below, once the arm's stand is noted)

    // what a reach from this stand has to work with: the arm with its end drawn in (`scales`; `profile`: its length
    // and its flesh radius back from the tip); a run's length under the sea, taken as the chord sum of the points it
    // passes through times `ratio` (measured on the stand's own run: the smooth curve is that much longer); and
    // `outMax`, the metres of the arm that can be out of the sea with the run at its shallowest
    const scales = taperScales(arm, REACH.end, REACH.over), profile = profileOf(arm, scales);
    const ratio = (pen(arm.root, startOf(arm, 20), aboral0).through(u.run.map(W)).length * S) / chords([root, ...u.run]);
    const shallow = first.clone().lerp(under, 0.45); shallow.y = Math.min(shallow.y, -30);
    const outMax = profile.length * S - chords([root, first, shallow, under, P]) * ratio - 6;
    // (path: the stand's own path; arcW: how far along it the arm is meant to cross the sea; under, stem: the points
    // it passes through just under the sea and above it; runMin: the metres of the arm its shallowest run keeps
    // under the sea)
    stand.push({ name: arm.name, order: U.order, bearing: b, shore, along, P, run: u.run, above: U.above, coil: U.coil, top, own0, hook,
      root, first, ratio, outMax, scales, profile, hand: U.hand ?? 1, path: u.path, arcW: want, under, stem, runMin: profile.length * S - outMax, coilFrom: u.coilAt.from });
  }

  const toC = (v) => frames.awake.toCreature(v), toW = (c) => frames.awake.toWorld(c);

  // ---- the rise: standing arm j at a share `s` of its way up out of the sea, drawn for that moment: { pose, path }.
  // s 0: wholly down, its top RISE_CLEAR metres under the surface; 1: on its stand; a little past 1: risen higher
  // than it stands (as it is for a moment when it arrives). The run under the sea goes to below its stand and dips
  // as deep as spends what of the arm is not above it; then its stem and its coil, let down into the sea. While it
  // is low its end is an open hook (RISE_HOOK of a turn, no counter-turn at the tip): what breaks the sea is a curled
  // end nodding up out of it, never a closed ring lying on it. `wound` (0 .. 1; s unless given) is how far the hook
  // has wound on into the standing coil: an end that follows a moment behind the column under it is drawn with an
  // earlier share here. An opened coil stands taller than the wound one, so the arm is let down by the height it
  // has as it is wound.
  // (the run's length is taken as its points' chord sum times the stand's own ratio, as a reach takes it: at s = 1
  // that is the stand's run exactly; between, what the run is out by goes into the coil's length, a few metres)
  function risePath(j, s, wound = s) {
    const st = stand[j], arm = arms[j], w = Math.min(1, Math.max(0, wound)), sc = Math.min(1, Math.max(0, s));
    const coil = { ...st.coil, turns: st.hook + (st.coil.turns - st.hook) * w ** 1.4, flick: (st.coil.flick ?? 0) * w };
    const drop = (1 - s) * (st.own0 + (st.top - st.own0) * sc ** 1.4 + RISE_CLEAR);
    const d = (v) => new V3(v.x, v.y - drop, v.z);
    const Pd = d(st.P), ud = d(st.under);
    const runOf = (sagY) => { const sag = st.first.clone().lerp(ud, 0.45); sag.y = sagY; return [st.first, sag, ud, Pd]; };
    const len = (sagY) => chords([st.root, ...runOf(sagY)]) * st.ratio, want = st.arcW * S;
    let a = Math.min(st.first.y + (ud.y - st.first.y) * 0.45, -36), z = -360;
    if (len(a) < want) { for (let it = 0; it < 18; it++) { const mid = 0.5 * (a + z); if (len(mid) < want) a = mid; else z = mid; } a = 0.5 * (a + z); }
    const p = pen(arm.root, startOf(arm, 20), aboral0Y).through([...runOf(a), ...st.stem.map(d)].map(toC));
    const rest = Math.max(arm.length * (1 + SPARE) - p.length, 0.02);
    p.curl(rest, coilOf(coil, rest, j + 40));
    return { pose: layArm(arm, p, null, deep), path: p };
  }
  // LOW: each standing arm wholly down (what it gathers into, unseen, from its sleeping place)
  for (let j = 0; j < arms.length; j++) if (stand[j]) { low[j] = risePath(j, 0).pose; if (pause) await pause(); }

  // ---- reach: a standing arm toward a point on the sea (world).
  for (const st of stand) {
    if (!st) continue;
    // what a reach takes from the stand: room for an arm's scales with its end part drawn in
    st.drawn = new Float32Array(st.scales.length);
  }
  // an arm's scales with its end drawn in by k (0: as the file has it .. 1: as fine as a reach draws it)
  const drawn = (st, k) => { for (let i = 0; i < st.scales.length; i++) st.drawn[i] = 1 + (st.scales[i] - 1) * k; return st.drawn; };

  // The plan of arm j's reach: the point its end curls round (the point asked for; a point on the island or the
  // animal's head, or too near them for the curl, is taken straight out from the island's middle to where the curl
  // clears them; no nearer the stand than the curl needs; brought back toward the stand as far as the arm's length
  // asks), the points its part over the sea passes through (a straight run in plan from where it breaks the sea toward
  // the point, ending ENTRY metres short of it where the end's S begins, pushed out of the keep-out where it would
  // cross it; in the sea, sunk, all the way), that part's length, the metres of its end left to curl, how far short
  // of the point asked it falls, the point asked as it was placed (`to`), the run's own heading (tx, tz) and the
  // heading it arrives at A with (hx, hz).
  // place(j, x, z) gives where a point asked of arm j is taken to be (out of the keep-out, no nearer its stand than
  // the curl needs), before the arm's length is asked.
  // `trail`: a point for each of the run's points, the nearest the stand first: where the point asked for was a
  // moment ago, a longer moment for the points nearer the stand. The run then passes through each of them as it
  // would have lain for that older point, so that an arm following a moving point trails behind its own end.
  function place(j, x, z) {
    const st = stand[j], P = st.P;
    // (the curl's circle stays this far outside the line)
    const off = REACH.radius[0] + 14;
    const outOf = (px, pz) => {
      if (awakeKeep.outside(px, pz) >= off) return [px, pz];
      const b = awakeKeep.bearing(px, pz), q = awakeKeep.at(b, awakeKeep.line(b) + off);
      return [q.x, q.z];
    };
    [x, z] = outOf(x, z);
    const d = Math.hypot(x - P.x, z - P.z);
    if (d >= REACH.near) return [x, z];
    // too near the stand for the curl: the place that far from the stand, clear of the line, that is nearest the
    // point (round the stand's circle: first by 48 places, then finely between the best one's neighbours). A point
    // on the island by this arm's stand is pushed out onto the stand itself; the same way out from the stand would
    // lead back into the line
    const N = 48, on = (b) => [P.x + Math.sin(b) * REACH.near, P.z + Math.cos(b) * REACH.near];
    const far = (b) => { const [qx, qz] = on(b); return Math.hypot(qx - x, qz - z) + 1e3 * Math.max(0, off - awakeKeep.outside(qx, qz)); };
    let best = 0, bd = Infinity;
    for (let i = 0; i < N; i++) { const f = far((i / N) * 2 * Math.PI); if (f < bd) { bd = f; best = i; } }
    let lo = ((best - 1) / N) * 2 * Math.PI, hi = ((best + 1) / N) * 2 * Math.PI;
    for (let it = 0; it < 12; it++) { const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3; if (far(m1) < far(m2)) hi = m2; else lo = m1; }
    return on(0.5 * (lo + hi));
  }
  function plan(j, target, trail = null) {
    const st = stand[j], P = st.P, R0 = REACH.radius[0];
    const radius = (fromTip) => st.profile.radius(fromTip / S) * S;             // the arm's, that far back from its tip
    const way = (Tx, Tz) => {
      // straight toward the point, to where the end's S begins
      const dx = Tx - P.x, dz = Tz - P.z, d = Math.hypot(dx, dz) || 1;
      const tx = dx / d, tz = dz / d, Lt = Math.max(d - ENTRY, 0.4 * R0);
      const out = Lt * 1.04 + Math.min(REACH.curl, Math.max(REACH.hook, st.outMax - Lt * 1.04));
      const pts = REACH.at.map((f, i) => {
        const r = radius(out - f * Lt);
        let x = P.x + tx * f * Lt, z = P.z + tz * f * Lt;
        if (awakeKeep.outside(x, z) < r + 6) { const b = awakeKeep.bearing(x, z), q = awakeKeep.at(b, awakeKeep.line(b) + r + 6); x = q.x; z = q.z; }
        const p = new V3(x, r * (1 - 2 * REACH.sink[i]), z);
        p.r = r;                                                               // (its radius there, for whoever moves it)
        p.laid = r * (1 - 2 * REACH.laid[i]);                                  // (and how high it lies once it has settled)
        return p;
      });
      const A = new V3(P.x + tx * Lt, radius(REACH.curl) * (1 - 2 * REACH.lift[0]), P.z + tz * Lt);
      // (where it comes up to lie, by its stand: as deep as it lies there)
      const base = new V3(P.x, radius(out) * (1 - 2 * REACH.sink[0]), P.z);
      return { pts, A, base, tx, tz, length: chords([P, ...pts, A]) * 1.02 };
    };
    const [ax, az] = place(j, target.x, target.z);
    let x = ax, z = az, w = way(x, z);
    // (the end it keeps: a hook's length for a point it can just reach, more of itself for one well beyond its reach,
    // which it does not curl round but feels toward)
    const hook = REACH.hook + (REACH.feel - REACH.hook) * smooth((Math.hypot(ax - P.x, az - P.z) * 1.04 + REACH.hook - st.outMax) / 50);
    if (w.length + hook > st.outMax) {
      // out of the arm's reach: the farthest point toward it that leaves the arm that end
      let lo = 0, hi = 1;
      for (let it = 0; it < 8; it++) {
        const mid = 0.5 * (lo + hi);
        const [mx, mz] = place(j, P.x + (ax - P.x) * mid, P.z + (az - P.z) * mid), m = way(mx, mz);
        if (m.length + hook <= st.outMax) { lo = mid; x = mx; z = mz; w = m; } else hi = mid;
      }
    }
    let length = w.length;
    if (trail) {
      // (each no farther from the stand than the point the end goes to)
      const far = Math.hypot(x - P.x, z - P.z);
      for (let i = 0; i < w.pts.length; i++) {
        const dx = trail[i].x - P.x, dz = trail[i].z - P.z, d = Math.hypot(dx, dz) || 1, k = Math.min(1, far / d);
        const [mx, mz] = place(j, P.x + dx * k, P.z + dz * k);
        w.pts[i] = way(mx, mz).pts[i];
      }
      length = chords([P, ...w.pts, w.A]) * 1.02;
    }
    const curl = Math.min(REACH.curl, Math.max(hook, st.outMax - length));
    w.A.y = radius(curl) * (1 - 2 * REACH.lift[0]);
    // (the heading it arrives at A with, from its last point before it)
    const last = w.pts[w.pts.length - 1], hl = Math.hypot(w.A.x - last.x, w.A.z - last.z) || 1;
    return { T: new V3(x, 0, z), pts: w.pts, A: w.A, base: w.base, tx: w.tx, tz: w.tz, hx: (w.A.x - last.x) / hl, hz: (w.A.z - last.z) / hl, length, curl, short: Math.hypot(x - ax, z - az), to: new V3(ax, 0, az) };
  }

  // how far arm j would have to go to reach the point (metres over the sea; falling short of it counts for more)
  function reachCost(j, target) {
    if (!stand[j]) return Infinity;
    const pl = plan(j, target);
    return pl.length + 2.5 * pl.short;
  }

  // The end of a reaching arm, point by point (world), from where its straight run arrives (pl.A), coming up out of
  // the water the arm lies in over its first metres. Curled (`open` 0): it turns first a little away from the side it
  // winds to (round a circle of REACH.entry metres) and then winds round the point to the arm's own hand from the
  // near side, in a spiral that rears up off the water in an arch and comes down again, so that the fine tip rests on
  // the sea beside the point (seen from low over the sea a curl lying flat hides behind its own near side: the arch
  // is what shows it). Opened (`open` 1): straight on toward the point asked for, lifted off the water (`lift`
  // metres) and swung aside (`sweep` radians), its tip let down again by `dab` (0 .. 1): the end of an arm feeling for
  // a point it cannot curl round. Between the two the spiral unwinds. `at` [x, z] moves the spiral's middle off the
  // point, `wind` scales how tight it winds in, `arch` how high it rears, `sea` (metres) is the sea's height there.
  // It runs on past the arm's end so that the last joints never run out of path.
  function endPoints(st, pl, e = {}) {
    const n = pl.curl, R1 = REACH.radius[1] * (e.wind ?? 1), A = pl.A, b = REACH.entry, hand = st.hand;
    const radius = (fromTip) => st.profile.radius(fromTip / S) * S;
    const Cx = pl.T.x + (e.at ? e.at[0] : 0), Cz = pl.T.z + (e.at ? e.at[1] : 0);
    const arch = REACH.arch * Math.min(1, n / REACH.curl) * (e.arch ?? 1);
    const open = e.open ?? 0, lift = e.lift ?? 0, dab = e.dab ?? 0, sea = e.sea ?? 0;
    // The S: a circle of radius b turned along first (its middle on the arm's `hand` side of the heading it arrives
    // with: the spiral winds the other way round), then the spiral from where that circle touches it. The spiral's
    // first radius is what makes them touch (the point's middle may have moved off the plan's by the end's life)
    const hx = pl.hx ?? pl.tx, hz = pl.hz ?? pl.tz;
    const fx = A.x - hand * b * hz, fz = A.z + hand * b * hx;                 // the S's first circle's middle
    const gx = Cx - fx, gz = Cz - fz, g = Math.hypot(gx, gz) || 1;
    const Jx = fx + (gx / g) * b, Jz = fz + (gz / g) * b;                     // where the two circles touch
    const ax = A.x - fx, az = A.z - fz, jx = Jx - fx, jz = Jz - fz;
    // (the turn round the first circle, the arm's hand's way round)
    let turn = Math.atan2(ax * jz - az * jx, ax * jx + az * jz);
    if (hand * turn < 0) turn += hand * 2 * Math.PI;
    const entry = Math.abs(turn) * b;
    const vx = Jx - Cx, vz = Jz - Cz, r0 = Math.hypot(vx, vz) || 1;
    // straight on: from the run's own heading round toward the point asked for
    let ux = pl.tx, uz = pl.tz;
    if (open > 0) {
      const dx = pl.to.x - A.x, dz = pl.to.z - A.z, d = Math.hypot(dx, dz);
      if (d > 1) { ux = 0.35 * ux + (0.65 * dx) / d; uz = 0.35 * uz + (0.65 * dz) / d; const l = Math.hypot(ux, uz) || 1; ux /= l; uz /= l; }
    }
    const out = [];
    for (let m = 0, th = 0; m < n + 50;) {
      let x, z, step;
      if (m < entry) {
        // round the S's first circle
        step = Math.min(3, entry - m);
        m += step;
        const a = (turn * m) / entry, c = Math.cos(a), s = Math.sin(a);
        x = fx + ax * c - az * s; z = fz + ax * s + az * c;
      } else {
        // the spiral, its radius shrinking from r0 with no kink where it begins
        const w = m - entry, R = r0 + (R1 - r0) * smooth(w / Math.max(1, REACH.curl - entry));
        step = Math.min(7, 0.55 * R);
        m += step; th += step / R;
        const c = Math.cos(hand * th), s = Math.sin(hand * th), k = R / r0;
        x = Cx + (vx * c + vz * s) * k; z = Cz + (-vx * s + vz * c) * k;
      }
      // (the curl's first metres come up out of the water it lies in: from sunk as where it begins to clear of it)
      const up = smooth(m / REACH.lift[1]), r = radius(Math.max(0, n - m));
      const v = Math.min(1, m / n), hump = Math.sin(Math.PI * v ** 1.1) ** 2, low = sea + r * (1 - 2 * REACH.lift[0] * (1 - up)) + REACH.rest * up;
      let y = low + arch * hump;
      if (open > 0) {
        const side = (e.sweep ?? 0) * m * v * 0.5;
        const up2 = lift * (v < 0.72 ? smooth(v / 0.72) : 1 - dab * smooth((v - 0.72) / 0.28));
        x += (A.x + ux * m - uz * side - x) * open; z += (A.z + uz * m + ux * side - z) * open; y += (low + up2 - y) * open;
      }
      out.push(new V3(x, y, z));
    }
    return out;
  }

  // The arm's run under the sea to its stand, for a reach or a gathering: it comes up from behind the stand heading
  // the way the arm lies (`aim` 1) or the way it comes up to stand (`aim` 0), and dips as deep as leaves `under` metres
  // of the arm below the sea. The points (world) the path passes through, the last of them the stand, `at` metres
  // over the sea's rest level (an arm lying sunk comes up to its stand as deep as it lies there: the plan's `base`).
  function runUnder(st, pl, aim, under, at = aim * (pl.base ? pl.base.y : 0)) {
    const P = new V3(st.P.x, at, st.P.z), first = st.first;
    const ex = pl.pts[0].x - P.x, ez = pl.pts[0].z - P.z, el = Math.hypot(ex, ez) || 1;
    const back = new V3(P.x - (ex / el) * REACH.exit[0], -REACH.exit[1], P.z - (ez / el) * REACH.exit[0]);
    const below = st.under.clone().lerp(back, aim);
    const runOf = (sagY) => { const sag = first.clone().lerp(below, 0.45); sag.y = sagY; return [first, sag, below, P]; };
    const run = (sagY) => chords([st.root, ...runOf(sagY)]) * st.ratio;
    let a = Math.min(first.y + (below.y - first.y) * 0.45, -36 + 6 * aim), z = -360;
    if (run(a) < under) { for (let it = 0; it < 14; it++) { const mid = 0.5 * (a + z); if (run(mid) < under) a = mid; else z = mid; } a = 0.5 * (a + z); }
    return runOf(a);
  }
  // The reach, drawn for one moment of it: { pose, path, level: the path's arc length where it breaks the sea }.
  // A reach is a BEND that travels out along the arm from its stand to its tip. Behind the bend the arm already lies
  // on the sea toward the point, partly in it (along the plan, its back up: it rolls under the sea). Ahead of the
  // bend is what still stands, in the shape it stood with, bent over toward the point about the level line across its
  // way there by an angle that changes along it (the base first, the part above after it and hanging over by its
  // weight; every such turn moves nothing sideways), and put back where it stood across that way, so that the stand's
  // own S is laid down on the line as the bend reaches each part of it. Its coil hangs back from that lean behind a
  // short bend at its root, nodding the way that lowers its tip, until the bend comes near it; then what is left of the
  // coil goes over into the end the arm will lie with as the bend runs into it, and comes down into the bend last. o:
  //   aim       0 .. 1   the arm's base turned from standing to lying toward the point: the way it comes up through
  //                      the sea, and its roll. At 0, with the bend at the stand, the path is the arm's own stand
  //   bend      metres along the arm from the sea to where it stops lying and turns up (none: it lies all the way)
  //   out       metres of the arm out of the sea (the stand's `above` to begin with; the plan's length and curl laid)
  //   lean      (x) => radians what still stands leans toward the point at share x of it (0 at the bend .. 1 at its
  //             tip); or `tip`, radians, for all of it alike
  //   droop     [radians more at its tip, metres]: how far it hangs over by its weight (see THE LEAN below)
  //   hang      0 .. 1   the share of the stem's lean its coil keeps out of (all of it taken as the bend comes near)
  //   nod       radians its coil turns about its root, the way that lowers its tip, beyond the lean (it fades as the
  //             bend comes near the coil)
  //   place     0 .. 1   how far what stands is put back where it stood across the way
  //   unroll    the share of the coil's length over which what is left of it goes over into the lay's own end
  //   moving    0 .. 1   how much the point is moving (the coil's hang is then read from where the bend begins)
  //   draw      0 .. 1   how far the arm's end is drawn in fine;  end: as endPoints takes it
  function reachPath(j, pl, o = {}) {
    const st = stand[j], arm = arms[j], aim = o.aim ?? 1;
    const scales = drawn(st, o.draw ?? 1), length = lengthOf(arm, scales), full = length + SPARE * arm.length;
    const under = Math.max(length * S - (o.out ?? pl.length + pl.curl), st.runMin);
    const points = [...runUnder(st, pl, aim, under), pl.pts[0], pl.pts[1], pl.pts[2], pl.pts[3], pl.A, ...endPoints(st, pl, o.end)];
    const cut = o.bend == null ? full : Math.min(full, (under + Math.max(0, o.bend)) / S);
    const p = pen(arm.root, startOf(arm, 20), aboral0Y).through(points.map(toC), { to: cut });
    const level = breaksAt(p.P, aim * (pl.base ? pl.base.y : 0)) * p.ds;
    // (the roll under the sea is measured on the arm as it will lie, and comes in with the base's turn)
    const roll = pen(arm.root, startOf(arm, 20), aboral0Y).through([...runUnder(st, pl, 1, under), pl.pts[0], pl.pts[1]].map(toC), { to: under / S }).lean(upC);
    if (aim > 0) p.upright(upC, 0.3 * level, level, { amount: aim, roll });
    if (p.length < cut - 1e-6) p.curl(full - p.length);    // (the points ran out before the arm did: straight on)
    else if (p.length < full - 1e-6) {
      // (the level line across the way from the stand to the point, which what stands leans about)
      const way = toC(new V3(pl.to.x - st.P.x, 0, pl.to.z - st.P.z).normalize()).sub(seaC).normalize();
      const across = new V3().crossVectors(upC, way).normalize(), about = (a) => new Q4().setFromAxisAngle(across, a);
      const bendR = (along) => Math.max(REACH.bend[0], REACH.bend[1] * 2 * st.profile.radius(Math.max(0, length - along)) * S) / S;
      const cf = st.coilFrom, upTo = (sg) => Math.min(Math.max(sg, st.arcW), cf);
      // (the frame what stands starts from, as far along it as `sg`: the stand's own there)
      const startAt = (sg) => frameOn(st.path, upTo(sg));
      const turned = (q, r) => Math.acos(Math.max(-1, Math.min(1, p.heading.dot(new V3(1, 0, 0).applyQuaternion(q))))) * r * 1.33;
      // THE LEAN. What stands is turned toward the point about that level line by an angle that changes along it, at
      // arc length s from where the bend begins: o.lean(x) at share x of what stands (0 at the bend .. 1 at its tip:
      // the base first, the part above after it), and a droop: the farther along, the more it hangs over under its own
      // weight, as much more as o.droop[0] radians at its tip by how far its base leans from upright (sin) and how long
      // it still is (all of it from o.droop[1] metres on), its curvature most at its base and none at the tip. All of it
      // about the one level line, so that no point of what stands moves across the way to the point
      const L0 = p.length, Lst = Math.max(1e-6, full - L0);
      const lean = typeof o.lean === 'function' ? o.lean : () => o.tip ?? 0;
      const sag = o.droop ? o.droop[0] * Math.sin(Math.max(0, lean(0))) * smooth((Lst * S) / o.droop[1]) : 0;
      const leanAt = (s) => { const x = Math.min(1, Math.max(0, s / Lst)); return lean(x) + sag * x * (2 - x); };
      const along = (at) => ({ axis: across, angle: (s) => leanAt(at - L0 + s) });
      // ONCE THE BEND RUNS INTO THE COIL what is left of it goes over into the end the arm will lie with, over `unroll`
      // of the coil's length: the coil's shape into the lay's own there (its run on, the S and the curl round the
      // point), its lean let go, and the frame it starts from into the lay's: the end keeps a curl all the way down and
      // comes down as the curl it lies with (opened straight instead, it came over as a thin straight stick)
      const coilLen = Math.max(1e-6, st.path.length - cf), into = (s) => (o.unroll ? smooth((Math.max(s, st.arcW) - cf) / (o.unroll * coilLen)) : 0);
      let layFull = null;
      const lay = () => layFull ??= (() => {
        const q = pen(arm.root, startOf(arm, 20), aboral0Y).through(points.map(toC));
        if (aim > 0) q.upright(upC, 0.3 * level, level, { amount: aim, roll });
        return q;
      })();
      // (how far it has gone over is read from where the bend begins, which the reach's number sets: read from where it
      // ends, which the going over itself moves, the bend ran through the coil's first metres all at once)
      const radius = bendR(p.length), opened = into(L0 + radius);
      // (toward the lay's frame where the bend begins: taken where it ends, along a curl that turns quickly, the bend's
      // length had more than one answer and the end flipped between them)
      const layQ = opened > 0 ? frameOn(lay(), L0) : null;
      const frameAt = (len) => {
        const f = startAt(L0 + len).premultiply(about(leanAt(len) * (1 - opened)));
        return opened > 0 ? f.slerp(layQ, opened) : f;
      };
      // the bend: from the way the arm lies here round to the way what stands starts, as tight as an arm this thick
      // bends. The heading turns in the plane of the two, and the twist between the back up of the lying arm and the
      // stand's own back is made beside it. Its length is found so that what stands starts from the stand's own frame
      // exactly where the bend ends, and the stand's shape is drawn on from there (from a frame taken a few metres off
      // it, the stand's own S turned all of what stands sideways by as much as it bends in those metres)
      let len1 = turned(frameAt(0), radius);
      for (let it = 0; it < 4; it++) len1 = turned(frameAt(len1), radius);
      const target = frameAt(len1);
      p.turnTo(new V3(1, 0, 0).applyQuaternion(target), new V3(0, 1, 0).applyQuaternion(target), radius, { split: true });
      const L1 = p.length;
      // the stem still standing, as it stood, leant as far as it is along it
      const s0 = Math.max(p.length, st.arcW);
      const stemLeft = Math.min(Math.max(0, cf - s0), full - p.length);
      if (stemLeft > 1e-6) p.replay(st.path, s0, stemLeft, { about: along(p.length) });
      // the coil: a short bend into it, and the coil the way it stood. It HANGS BACK: it takes only `1 - o.hang` of
      // the lean its root has (the rest of it the bend at its root takes back), and all of it once the bend comes near
      // it, so that a heavy curled end that hung beside the stem goes on hanging as the stem leans, and comes over
      // last. It nods at once, the way that lowers its tip: toward the point where its tip lies toward it, away where
      // its tip lies the other way (turned toward the point, an end that hangs the other way is lifted into the line
      // of the stem), by as far as its tip lies either way
      // (the bend at its root turns back what of the stem's lean the coil does not take, and the nod with it where that
      // is away: kept within 2.2 radians in all, short of the half turn at which the coil would point back down the stem)
      // (how near the bend is to the coil is read from where the bend ends; while the point moves (`moving`, 0 .. 1),
      // from where it begins, which only the reach's number moves: as the point goes round the stand the bend's turn
      // grows and the bend takes the stem in a moment, and read from where it ends the coil let go of its hang and its
      // nod with it, the arch it made opening into a stick)
      let from = Math.max(cf, s0), carry = 1;
      const near = Math.max(smooth((cf - s0) / (REACH.hangs / S)), (o.moving ?? 0) * smooth((cf - L0 - radius) / (REACH.hangs / S)));
      if (full - p.length > 1e-6 && (stemLeft > 1e-6 || near > 0)) {
        const tipC = sample(st.path, st.path.length, new V3()).sub(sample(st.path, cf, new V3())), toward = tipC.dot(way) / Math.max(1e-9, tipC.length());
        carry = 1 - (o.hang ?? 0) * near;
        const back = (1 - carry) * Math.max(0, leanAt(p.length - L0));
        const nod = toward >= 0 ? (o.nod ?? 0) * near * smooth(toward / 0.4)
          : -Math.min((o.nod ?? 0) * near * smooth(-toward / 0.4), Math.max(0, 2.2 - back));
        if (near > 0) {
          // (the coil's frame differs from the stem's end only by a turn about the level line across the way: the
          // short bend is the coil's own first `coilBend` metres, as they stood, turned along them by that much about
          // that line, so that it moves nothing across the way (a bend between the two headings by the least turn
          // wandered across it as the turn grew), and the coil goes on as it stood from there. It is that long
          // whatever it turns, shrinking only as the bend comes to the coil: a bend as long as its turn took more or
          // less of the coil as the turn came and went, and the coil wound in and out, its end swinging across the
          // way and back)
          const turn = near * (carry * leanAt(p.length - L0) + nod - leanAt(p.length - L0)), lenC = near * REACH.coilBend / S;
          if (lenC > 1e-6) p.replay(st.path, from, lenC, { about: { axis: across, angle: (s) => turn * smooth(s / lenC) } });
          from += lenC;
        }
      }
      // (what is left of the coil, going over into the lay's own end as the bend runs into it. An end drawn in fine is
      // shorter than the coil it stood with: the whole coil is drawn on it, wound tighter, so that the end keeps its
      // curl)
      const tight = Math.max(1, (st.path.length - from) / Math.max(1e-6, full - p.length));
      const at = p.length, coilTurn = { axis: across, angle: (s) => (1 - opened) * carry * leanAt(at - L0 + s) };
      if (full - p.length > 1e-6) p.replay(st.path, from, full - p.length, { amount: 1 - opened, about: coilTurn, tight, also: opened > 0 ? { path: lay(), from: p.length, amount: opened } : null });
      // (and straight on a little: where the bend itself is the arm's end, its last joints still have path ahead)
      p.curl(0.5 * SPARE * arm.length);
      // WHERE IT STOOD, SIDEWAYS. Every turn above is about the level line across the way, so what stands keeps its
      // own shape across the way from its base; but its base is now at the bend, on the line the arm lies along, and the
      // stand's own S runs off that line: carried as it is, what stands would be moved across as the bend climbs, by
      // as much as the S runs off the line at the bend (over and back, for an S). So it is put back where it stood
      // across the way (`o.place` of that). Behind the bend each part of the arm keeps what it had of that, by how near
      // the bend still is (all of it at the bend, none `fade` metres behind it, the more the farther it stood off the
      // line), so that each part moves across once, as the bend passes it, and the top not at all until then (one shift
      // for all of it, which goes over and back as the bend climbs an S, carried the arm by the bend with it; taken
      // within the bend alone, a sideways step of tens of metres in a few metres of arm, the chain's bones skipped across
      // it). As the coil opens it lets go of that
      if (o.place > 0) {
        const Pc = toC(new V3(st.P.x, 0, st.P.z)), off = (q) => (q.x - Pc.x) * across.x + (q.y - Pc.y) * across.y + (q.z - Pc.z) * across.z;
        const stood = (s) => (s <= st.arcW ? 0 : off(sample(st.path, s, new V3())));
        const k0 = o.place * (1 - opened), ahead = k0 * (stood(s0) - off(sample(p, L1, new V3())));
        const fade = (40 + 2 * Math.abs(stood(s0)) * S) / S;
        if (k0 > 1e-6) reshape(p, Math.max(0, L1 - fade), (arc, point) => {
          if (arc >= L1) { point.addScaledVector(across, ahead); return; }
          const d = L1 - arc, w = k0 * smooth(1 - d / fade);
          point.addScaledVector(across, w * (stood(s0 - d) - off(point)));
        }, false);
      }
    }
    return { pose: layArm(arm, p, scales, deep), path: p, level, roll };
  }

  // The arm gathered in from where it lay, drawn for one moment of it: { pose }. Not the reach run backwards. First
  // what lay in the sea floats up out of it, and the end lets go of the point: it tips up at its root and is kept as
  // the coil it lay in, winding tighter. The arm rears up from its stand in one round arch, over the line it lay
  // along, and comes down to the water again at the arch's foot; from the foot on it still lies as it lay (floated).
  // As the arch grows taller its foot comes in toward the stand, and it takes up more of the arm than there is: what
  // is left on the water is drawn in along its own line, the coil carried in at its end. Then the arch closes into
  // the stand: every place along the arm goes straight from where it is on the arch to where it is on the stand, the
  // places toward the coil a little later, the coil with its root, so the arch's far side is drawn up under its crest
  // and the coil winds into the standing coil (no part of it swings over or trails). o:
  //   g     0 .. 1   how far the gathering has come (at 1 the path runs through the stand's own places)
  //   was            the metres of the arm that were out of the sea when it let go
  //   out, draw      as reachPath takes them
  // lay: reachPath's answer for the arm as it lay when it let go.
  function gatherPath(j, pl, lay, o = {}) {
    const st = stand[j], arm = arms[j], g = o.g ?? 0;
    const scales = drawn(st, o.draw ?? 1), length = lengthOf(arm, scales), full = length + SPARE * arm.length;
    const under = Math.max(length * S - (o.out ?? pl.length + pl.curl), st.runMin);
    const aim = 1 - smooth((g - GATHER.turn[0]) / (GATHER.turn[1] - GATHER.turn[0]));
    const rear = Math.min(1, g / GATHER.rear);                                          // the arch's own share of the way
    // (the foot lands on what lay straight, short of where the curl began: the coil is drawn from there)
    const layLength = lengthOf(arm, st.scales), layCoil = layLength - pl.curl / S;
    const footMost = Math.max(8, (layCoil - lay.level) * S - GATHER.land - 6);
    const foot0 = Math.min(GATHER.foot[0] * (o.was ?? st.above), footMost), foot1 = Math.min(GATHER.foot[1], footMost);
    const foot = foot0 + (foot1 - foot0) * smooth(rear);
    // the lay floated: each place past `from` metres out of the stand lifted by float[1] of its own radius (the share of
    // that made so far), along the world's up
    const lift = GATHER.float[1] * smooth(g / GATHER.float[0]);
    const floated = lift > 0 ? { ds: lay.path.ds, N: lay.path.N, P: lay.path.P.map((q, i) => {
      const s = i * lay.path.ds, k = smooth((s - lay.level) / (GATHER.from / S));
      return k > 0 ? q.clone().addScaledVector(upC, lift * k * st.profile.radius(Math.max(0, layLength - s))) : q;
    }) } : lay.path;
    const lain = (m, into) => sample(floated, lay.level + m / S, into);                // the lay, that far from the sea
    const c = new V3(), high = GATHER.top * st.top * smooth(rear);
    const arch = GATHER.arch.map(([f, h]) => {
      const q = toW(lain(foot * f, c)), r = st.profile.radius(Math.max(0, length - under / S - (foot * f) / S)) * S;
      q.y += high * h;
      // (kept out of the island's line while it is low; the push eases off as it rises over it, between 30 and 45 m)
      if (q.y < 45 && awakeKeep.outside(q.x, q.z) < r + 6) {
        const b = awakeKeep.bearing(q.x, q.z), e = awakeKeep.at(b, awakeKeep.line(b) + r + 6), w = 1 - smooth((q.y - 30) / 15);
        q.x += (e.x - q.x) * w; q.z += (e.z - q.z) * w;
      }
      return toC(q);
    });
    // (it comes down onto the lay along the lay itself, its last two points close: the lay followed on from there
    // then goes on the way the curve ends, and the coil drawn from wherever the two meet turns by nothing in one frame
    // as the stretch followed runs out)
    const land = [lain(foot, new V3()), lain(foot + GATHER.land - 2, new V3()), lain(foot + GATHER.land, new V3())];
    // (the arch takes no more of the arm than lies before the coil: the coil is always the end, whole; once the arch
    // has taken all that lay before it, it lifts the coil off the water at its own far end)
    const coilStart = length - pl.curl / S;
    const p = pen(arm.root, startOf(arm, 20), aboral0Y).through([...runUnder(st, pl, aim, under).map(toC), ...arch, ...land], { to: Math.min(full, coilStart) });
    const level = breaksAt(p.P, aim * (pl.base ? pl.base.y : 0)) * p.ds, hx = p.heading;
    // what still lies between the arch's foot and the coil, along the (floated) lay; then the end the arm lay curled
    // round the point with, from wherever the arm now ends, as it lay (its own bends) going over into the shape of
    // the arm's standing coil (that coil's bends, the arm's end on its end): the coil, carried in at the end of what
    // lies, lifted as it lets go
    const followFrom = lay.level + (foot + GATHER.land) / S, before = coilStart - p.length;
    const followLen = Math.max(0, Math.min(before, layCoil - followFrom));
    if (followLen > 1e-6) p.follow(floated, followFrom, followLen);
    // (the level line across the way it lay: every heading the arch has lies square to it)
    const wayC = toC(new V3(pl.tx, 0, pl.tz)).sub(seaC).normalize(), acrossC = new V3().crossVectors(upC, wayC).normalize();
    // (the heading the coil goes on with: the stretch of lay followed's own, going over into the arch's as that stretch
    // runs out, the last few metres of it. Once nothing lies before it, the line of the arch's last `chord` metres, not
    // the end's own heading: as its root goes over the arch's crest that heading turns over in a moment, and the coil
    // with it. The arch's end bends round into that line, as tight as the arm bends there, and its back turns there
    // from the one carried along the arch to the coil's (met at once, at a corner, the arm's back on either side of
    // it faced near opposite ways and one bone twisted half round as the corner moved)
    // (only while the arch rears: as it closes into the stand its last metres lie on the stand's own curled top, whose
    // line runs near opposite to its end, and a bend round into it would turn over. And none of it as the gathering
    // begins: it comes in as the lay is let go (`rearing`), so that at g = 0 the path is the lay itself. Made at once,
    // an arm whose lay ends a few metres short of its curl, as one that took a point over from another does, began its
    // gathering metres from where it lay, and the gathering, which moves on from the arm as it was shown, never left g 0)
    if (followLen > 1e-6) hx.lerp(p.heading, smooth((followLen * S) / 4)).normalize();
    const hang = 1 - smooth((before * S) / 10), closing = smooth((g - GATHER.close[0]) / (GATHER.close[1] - GATHER.close[0]));
    const rearing = smooth(g / GATHER.leave);
    if (GATHER.chord > 0 && hang * (1 - closing) * rearing > 1e-4) {
      const back = sample(p, Math.max(0, p.length - GATHER.chord / S), new V3()), hc = p.position.sub(back);
      if (hc.lengthSq() > 1e-12) {
        hc.normalize();
        const wide = Math.acos(Math.max(-1, Math.min(1, hc.dot(hx))));
        hx.lerp(hc, hang * (1 - closing) * (1 - smooth((wide - 2.1) / 0.5))).normalize();
        const r = Math.max(REACH.bend[0], REACH.bend[1] * 2 * st.profile.radius(Math.max(0, length - p.length)) * S) / S;
        const to = p.heading.lerp(hx, rearing).normalize(), y = p.aboral.lerp(new V3().crossVectors(to, acrossC), rearing);
        p.turnTo(to, y, r, { split: true });
        hx.copy(to);
      }
    }
    // (the coil begins at this path's end, and where the curl began on the lay)
    const rStart = layCoil, coilLen = Math.max(0, full - p.length);
    // (the coil's shape: the lay's curl going over into the standing coil's, which is the stand's path from sc0 on)
    const k = smooth((g - GATHER.roll[0]) / (GATHER.roll[1] - GATHER.roll[0])), sc0 = Math.max(0, st.path.length - coilLen);
    // (the whole of the curl the end lay with is drawn on what is left of it, wound tighter, as the arch's end takes some
    // of it: read from where the curl began for only that much, the end took the open start of the curl, and mixed with
    // the standing coil's end, which turns back at its tip, it stood up as a thin straight spike)
    const wound = Math.max(1, (layLength + SPARE * arm.length - rStart) / Math.max(1e-6, coilLen));
    const coilShape = (pp) => { if (coilLen > 1e-6) pp.replay(lay.path, rStart, coilLen, { amount: 1 - k, tight: wound, also: { path: st.path, from: sc0, amount: k } }); pp.curl(0.5 * SPARE * arm.length); };
    // (drawn from the frame the curl had there as it lay while some of what lay before it is still there, going over
    // into the frame of the arch's own end as that runs out: the end's heading changes as the stretch of lay before
    // the coil runs out, and a coil drawn from it at once would swing with it. It starts exactly where that path ends,
    // between samples (started on a whole sample it moved a sample at a time), and the path keeps each sample's own
    // arc length from there on (`arcs`): counted a sample a step, everything past the root would slide a sample
    // along the arm each time the root passed one)
    let iRoot = p.P.length - 1;
    const attach = (q, at, from = null, fromArc = 0) => {
      const cp = pen(from || p.P[at], new V3(1, 0, 0).applyQuaternion(q), new V3(0, 1, 0).applyQuaternion(q), p.ds);
      coilShape(cp);
      const arcs = p.arcs ? p.arcs.slice(0, at + 1) : Array.from({ length: at + 1 }, (_, i) => i * p.ds);
      let s0 = arcs[at];
      if (from) { s0 = fromArc; arcs.push(s0); }
      p.P.length = at + 1; p.N.length = at + 1;
      for (let i = from ? 0 : 1; i < cp.P.length; i++) { p.P.push(cp.P[i]); p.N.push(cp.N[i]); }
      for (let i = 1; i < cp.P.length; i++) arcs.push(s0 + i * p.ds);
      p.arcs = arcs; p.bends = null;
    };
    // (its back the outer side of the arch, square to the level line across the way it lay, which every heading the arch
    // has lies square to: taken from the lay's back projected off the heading, that side degenerated as the line stood
    // up, and the coil spun about it. The lay's back as the gathering begins, going over into that as the lay is let go)
    const end = p.position, layQ = frameOn(floated, rStart);
    const up = new V3(0, 1, 0).applyQuaternion(layQ).lerp(new V3().crossVectors(hx, acrossC), rearing);
    if (up.lengthSq() < 1e-6) up.copy(upC); up.addScaledVector(hx, -up.dot(hx)).normalize();
    const endQ = new Q4().setFromRotationMatrix(new M4().makeBasis(hx, up, new V3().crossVectors(hx, up)));
    const rootQ = layQ.clone().slerp(endQ, hang);
    if (end.distanceTo(p.P[iRoot]) > 1e-4 * p.ds) { attach(rootQ, iRoot, end, p.length); iRoot += 1; } else attach(rootQ, iRoot);
    const coilAt = p.arcs[iRoot];
    if (aim > 0) p.upright(upC, 0.3 * level, level, { amount: aim, until: level, roll: lay.roll });
    // the first of the way the arm is still as it lay (floated): its line over the water goes from the lay's own to
    // this one (at g = 0 the path is the lay itself, so a gathering begins as the arm that was lying there): what lies
    // before the coil onto the lay from where it breaks the sea to where its curl began, the coil onto the curl. The
    // path's aboral side is carried on from the sea's surface along the line it ends with, at every moment of the
    // gathering alike (the pen's own sides, from two kinds of stretch, meet with a twist where the arch comes down: an
    // arm laid on them at one moment and on carried ones at the next would roll about itself between the two)
    const lying = 1 - smooth(g / GATHER.leave), toCoil = (rStart - lay.level) / Math.max(1e-6, coilAt - level);
    if (lying > 0) reshape(p, level, (arc, point) => {
      point.lerp(sample(floated, arc <= coilAt ? lay.level + (arc - level) * toCoil : rStart + (arc - coilAt), c), lying);
    });
    // the end lets go of the point: the coil lifts straight off it as the arm floats, what lies before it rising to it
    // over the last `letGo[1]` metres
    const off = GATHER.letGo[0] * smooth(g / GATHER.float[0]);
    if (off > 0) {
      const from = Math.max(level, coilAt - GATHER.letGo[1] / S);
      reshape(p, from, (arc, point) => { point.addScaledVector(upC, (off / S) * smooth((arc - from) / Math.max(1e-6, coilAt - from))); });
    }
    // the arch closing into the stand, place by place along the arm, up to the coil's root (from where it breaks the
    // sea to the coil's root onto the stand's from where it breaks the sea to where its coil begins); then the coil, as
    // one: drawn again from where its root has come to, turned from the way it hung on the arch toward the way it
    // stands (moved place by place between two ways round, a coil squeezes into a knot half way)
    const close = smooth((g - GATHER.close[0]) / (GATHER.close[1] - GATHER.close[0]));
    // (each place keeps its own aboral side, turned toward the stand's there as it goes: the closing folds the
    // line for a moment, and a side carried along a fold would spin about it)
    const side = new V3(), fRoot = (coilAt - level) / (length - level);
    if (close > 0) {
      const wOf = (f) => smooth(close * (1 + GATHER.late) - GATHER.late * Math.min(1, f, fRoot));
      // (turned from the frame it was drawn with: one read off the path there mixes in the arch's own heading)
      const hung = rootQ.clone();
      reshape(p, level, (arc, point, own) => {
        if (arc > coilAt) return;
        const f = (arc - level) / (length - level);
        point.lerp(sample(st.path, st.arcW + ((arc - level) / Math.max(1e-6, coilAt - level)) * (sc0 - st.arcW), c, side), wOf(f));
        own.lerp(side, wOf(f));
      }, false);
      attach(hung.slerp(frameOn(st.path, sc0), wOf(fRoot)), iRoot);
    }
    // (what still lies on the water is laid by its own length, as the slack under the sea is: where the line it
    // lay along doubles back by the arch's foot, a chord would skip across the fold as the foot comes in, and the
    // arm's end would jump along itself)
    // (that rule comes in with the gathering, at whose start the arm is laid as the lay was. It holds through the
    // arch's closing too, which folds the line under the crest for a moment)
    const tail = level + (foot - 12) / S, byLength = 1 - lying;
    return { pose: layArm(arm, p, scales, { ...deep, chord: (s) => 1 - byLength * smooth((s - tail) / (18 / S)) }) };
  }

  // ---- a tip in its sleep: sleeping arm j's end, from joint `from`, brought up under the point T on the sea (world;
  // its y ignored) and out of the water there as a curl. The arm keeps its sleeping run to joint `from` (the path
  // passes through those joints) and dips under the sea as deep as it must to spend the rest of its length; its last
  // joints are drawn in fine (TIP), so the end can roll up tight. `side`: a level direction in the world that the
  // curl's back faces (it rolls the other way, and is seen in profile from across that line); none: as the arm comes.
  // tipPlan gives what is settled once for a tip ({ j, T, from, top (metres it stands), ... }), or null when the point
  // is out of the arm's reach (its run measured on the drawn curve with its top TIP.clear under the sea: the deepest it
  // is drawn, where it needs the most of itself). tipPath(plan, { rise, wind }) draws the arm for one moment:
  //   rise  0: its top TIP.clear metres under the sea .. 1: standing (a little past 1: higher than it stands)
  //   wind  how tightly its curl is wound: 1 as it stands, 0.5 let out
  // (the run's length is taken as its points' chord sum times the ratio measured at the plan, then set right by one
  // step on the drawn curve itself where that estimate is off, so the curl keeps its length as the tip comes up; the
  // step comes in by degrees, so the curl's length never changes in one frame)
  function tipPlan(j, T, { from = 7, side = null, seed = 0 } = {}) {
    const arm = arms[j], R = frames.rest, W = (v) => R.toCreature(v);
    const scales = taperScales(arm, TIP.end, TIP.over, TIP.flat), L = lengthOf(arm, scales), full = L + SPARE * arm.length;
    const J = jointsOf(arm, asleep[j]);
    const k0 = Math.max(2, Math.min(arm.n - 2 - TIP.over - TIP.flat, from));
    const lead = J.slice(1, k0 + 1).map((c) => R.toWorld(c));
    const top = TIP.stem + TIP.radius[0] + 1.5;
    const pl = { j, arm, T: new V3(T.x, 0, T.z), from: k0, top, deepest: top + TIP.clear, lead, base: lead[lead.length - 1], rootW: R.toWorld(arm.root), W,
      sideC: side ? W(side).sub(W(new V3())).normalize() : null, want: (L - TIP.curl / S) * S, scales, full, drift: (hash(j + 160 + seed) - 0.5) * 0.5, ratio: 1 };
    const run = tipRun(pl, pl.deepest), sag = run.shallow;
    const true0 = pen(arm.root, startOf(arm, 14), aboral0Y).through(run.at(sag).map(W)).length * S;
    if (true0 >= pl.want) return null;                      // the arm cannot reach that far with its end out of the sea
    pl.ratio = true0 / chords([pl.rootW, ...run.at(sag)]);
    return pl;
  }
  // a tip's run to under its point with the tip let down `drop` metres: at(sagY) the points it passes through, the
  // shallowest sag it may have
  function tipRun(pl, drop) {
    const T = pl.T, Tb = new V3(T.x, -12 - drop, T.z), Tu = new V3(T.x, TIP.stem - drop, T.z);
    return { at: (sagY) => { const sag = pl.base.clone().lerp(Tb, 0.5); sag.y = sagY; return [...pl.lead, sag, Tb, Tu]; }, shallow: Math.min(pl.base.y + (Tb.y - pl.base.y) * 0.5, -20 - drop) };
  }
  function tipPath(pl, { rise = 1, wind = 1 } = {}) {
    const arm = pl.arm, run = tipRun(pl, (1 - rise) * pl.deepest), [Rb, Rt] = TIP.radius;
    const len = (sagY) => chords([pl.rootW, ...run.at(sagY)]) * pl.ratio;
    let a = run.shallow, z = -340;
    if (len(a) < pl.want) { for (let it = 0; it < 16; it++) { const mid = 0.5 * (a + z); if (len(mid) < pl.want) a = mid; else z = mid; } a = 0.5 * (a + z); }
    const draw = (sagY) => pen(arm.root, startOf(arm, 14), aboral0Y).through(run.at(sagY).map(pl.W));
    let p = draw(a);
    const off = p.length * S - pl.want, slope = len(a - 1) - len(a);
    // (the step is let in by how far off the estimate is, from 0.15 m to 0.45 m, and kept within 8 m)
    const fix = smooth((Math.abs(off) - 0.15) / 0.3);
    if (fix > 0 && slope > 1e-3) p = draw(Math.min(run.shallow, Math.max(-340, a + fix * Math.max(-8, Math.min(8, off / slope)))));
    if (pl.sideC) p.upright(pl.sideC, 0.55 * p.length, p.length);
    const rest = Math.max(pl.full - p.length, 0.02);
    p.curl(rest, {
      pitch: (u) => (-wind * S) / (Rb + (Rt - Rb) * Math.min(1, (u * rest * S) / TIP.curl)),
      yaw: (u) => (pl.drift * S * Math.sin(2.2 * u)) / 60,
    });
    return { pose: layArm(arm, p, pl.scales), path: p };
  }

  return {
    asleep, up, low, stand, raised: arms.map((a) => !!UP[a.name]), risePath, place, plan, reachCost, reachPath, gatherPath, tipPlan, tipPath,
    // the animal's scale (metres to a creature unit), and how high a point of the creature's space stands above the
    // sea as the body stands awake (metres)
    scale: S, level: (c) => heightC(c) * S,
    get keep() { return keep; },
    get awakeKeep() { return awakeKeep; },
    setKeep(k) { keep = k || keepOut(island); awakeKeep = roundHead(keep); },
  };
}

const aboral0Y = new V3(0, 1, 0);
// a drawn path's frame at arc length s (x along it, y its aboral side), between samples as between their frames
function frameOn(path, s) {
  const { P, N, ds } = path, last = P.length - 1;
  const f = Math.min(Math.max(s / ds, 0), last - 1.0001), i = Math.floor(f), w = f - i;
  const dir = (k) => { const a = Math.max(0, Math.min(last - 1, k)); return new V3().subVectors(P[a + 1], P[a]).normalize(); };
  const x = dir(i).lerp(dir(i + 1), w).normalize();
  const y = N[i].clone().lerp(N[i + 1], w); y.addScaledVector(x, -y.dot(x)).normalize();
  return new Q4().setFromRotationMatrix(new M4().makeBasis(x, y, new V3().crossVectors(x, y)));
}
// the heading an arm leaves the crown with: level along its own bearing, tipped `down` degrees
const startOf = (arm, down) => new V3().copy(arm.out).multiplyScalar(Math.cos(down * DEG)).add(new V3(0, -Math.sin(down * DEG), 0));
