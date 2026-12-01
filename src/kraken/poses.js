// The kraken's arm poses, as arm paths.
//
//   ASLEEP   the arms gathered under the island as a draped rosette: each runs out from the crown and turns back in a
//            slack loop, tip inward; two hang lower and roll under.
//   RISING   a standing arm on its way up, as a run of key poses: the arm's run under the sea to below its stand, then
//            its stem and coil as they stand (UP), let down into the sea by a depth that shrinks key by key. At the first
//            key the whole of it hangs as a column under its stand, its top just under the surface, its end an open
//            hook; the hooked end breaks the sea first, at the stand, and winds on into the standing coil as the column
//            comes up under it. The run dips as deep as it must to spend the arm's length, so every key is the arm's
//            own length.
//   UP       four arms standing out of the sea round the island, each breaking the surface well off the shore; the
//            other four hang under the body.
//   REACH    (made while a finger holds the sea) a standing arm laid out low over the water from where it breaks the
//            sea to a point on it, round the island and the animal's own head, its back up and its suckers to the
//            water, its end, drawn in fine, curled round the point in a spiral that rears off the water and comes down
//            on it. Its run under the sea pays out what the reach needs.
//   TIP      (a movement in its sleep) one sleeping arm's end, drawn in fine, brought up under a point on the sea and
//            out of the water there as a curl.
//
// Paths are drawn in the world's frame (y up, the sea at y = 0, the animal's middle at the origin, the animal facing
// +z) and handed to the chains in the creature's own space through a frame. Asleep the animal lies as it rests; the
// other poses are drawn for the body as it stands awake (risen and pitched: index.js), so they meet the sea and the
// island where the tables say. Lengths in the ASLEEP table are metres for an animal 300 times life size and scale with
// it; the standing arms' places are metres in the world (the island does not scale with the animal).
import { THREE } from '../world.js';
import { pen, layArm, jointsOf, taperScales, lengthOf, profileOf } from './arms.js';

const V3 = THREE.Vector3;
const DEG = Math.PI / 180;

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

// How many key poses a standing arm rises through (RISING above), the first all under the sea, the last its stand,
// and how far round its end is turned at the first (a share of a full turn): an open hook, a little under half a turn
// whatever the arm's standing coil (less, and a long end lies out as a low arch that breaks the sea far from its stand;
// a full turn breaks it as a ring).
export const RISE_KEYS = 10;
const RISE_HOOK = 0.45;

// A reach (REACH above), metres: the arm's last `over` joints are drawn in to `end` of their size at the tip (a finer
// end, which can wind tighter than the file's 8.7 m bones allow at full size); `curl` of that end goes round the point
// when the arm has it to spare, never less than `hook`, winding in from radius[0] to radius[1] and rearing `arch` off
// the water on the way; the arm's underside clears the sea by `clear` at the shares `at` of the way, and by `rest`
// where its curl begins and where its tip comes down; under the sea it comes up to its stand from exit[0] behind it
// and exit[1] down, heading the way it will lie; a point nearer its stand than `near` is taken that far out.
const REACH = { end: 0.55, over: 11, curl: 74, hook: 28, radius: [22, 6], arch: 11, at: [0.2, 0.45, 0.72, 0.9], clear: [3.5, 5.5, 3.5, 2.2], rest: 0.4, exit: [24, 22], near: 52 };

// A tip in its sleep (TIP above): its last `flat` joints drawn in to `end` of their size, the change coming in over
// the `over` joints before them (under the sea): what comes up is a fine end 3.5 m thick at the water, where the arm
// as modelled is 7 m thick that far from its tip. `curl` metres of that end stand out of the sea on a stem `stem`
// metres high, rolled toward its suckers with a radius from radius[0] to radius[1] (the stem is taller than the roll's
// radius, so the roll hangs clear of the water); it rises through `keys` poses, its top `clear` metres under the sea
// at the first.
const TIP = { end: 0.42, over: 4, flat: 11, stem: 8.5, curl: 26, radius: [7, 4.6], clear: 3, keys: 5 };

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
// pause: an async function called between the heavier pieces (the standing arms' key poses are some hundreds of paths:
// a page that is already drawing gives its frames a turn there), or none.
// Resolves to every arm's poses (rising: RISE_KEYS key poses for a standing arm, null for one that hangs), the standing
// arms' places, reach(j, target): a live pose toward a point, reachCost(j, target): how far that arm would have to go,
// tip(j, target): a sleeping arm's end brought up there, and the keep-out (setKeep replaces it, e.g. with keepOutShore
// once the island's ground is known).
export async function buildPoses(arms, frames, island = ISLAND, pause = null) {
  const S = frames.rest.scale, K = S / 300;                // K: the ASLEEP table's metres to this animal's
  let keep = keepOut(island), awakeKeep = roundHead(keep);  // the island's line, and the same carried round the head
  const asleep = [], up = [], rising = [], stand = [];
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
      up.push(h); rising.push(null); stand.push(null);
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
      const coilAt = { P: p.position, heading: p.heading, aboral: p.aboral, rest };   // where the coil begins, and how long it is
      p.curl(rest, coilOf(coil, rest, j + 40));
      return { pose: layArm(arm, p), path: p, run, coilAt };
    };
    const topOf = (pts) => { let m = -Infinity; for (const c of pts) m = Math.max(m, frames.awake.toWorld(c).y); return m; };

    // UP: the arm at its stand
    const u = standAt(0, U.coil);
    up.push(u.pose);
    if (pause) await pause();
    // RISING: the same let down, from wholly under the sea (its top `clear` metres under the surface) to the stand.
    // While it is low its end is an open hook (RISE_HOOK of a turn, no counter-turn at the tip): what breaks the sea is
    // a curled end nodding up out of it, never a closed ring lying on it; the hook winds on into the standing coil as
    // the column comes up. An opened coil stands taller than the wound one, so each key is let down by its own height
    // (the coil is the same length at every key: only its bending differs)
    const clear = 9;
    const top = topOf(u.path.P);
    const hook = Math.min(RISE_HOOK, U.coil.turns);
    const keys = [];
    for (let i = 0; i < RISE_KEYS - 1; i++) {
      const s = i / (RISE_KEYS - 1);
      const coil = { ...U.coil, turns: hook + (U.coil.turns - hook) * s ** 1.4, flick: (U.coil.flick ?? 0) * s };
      const c = u.coilAt, own = topOf(pen(c.P, c.heading, c.aboral).curl(c.rest, coilOf(coil, c.rest, j + 40)).P);
      keys.push(standAt((1 - s) * (own + clear), coil).pose);
      if (pause) await pause();
    }
    keys.push(u.pose);
    rising.push(keys);

    // what a reach from this stand has to work with: the arm with its end drawn in (`scales`; `profile`: its length
    // and its flesh radius back from the tip); a run's length under the sea, taken as the chord sum of the points it
    // passes through times `ratio` (measured on the stand's own run: the smooth curve is that much longer); and
    // `outMax`, the metres of the arm that can be out of the sea with the run at its shallowest
    const scales = taperScales(arm, REACH.end, REACH.over), profile = profileOf(arm, scales);
    const ratio = (pen(arm.root, startOf(arm, 20), aboral0).through(u.run.map(W)).length * S) / chords([root, ...u.run]);
    const shallow = first.clone().lerp(under, 0.45); shallow.y = Math.min(shallow.y, -30);
    const outMax = profile.length * S - chords([root, first, shallow, under, P]) * ratio - 6;
    stand.push({ name: arm.name, order: U.order, bearing: b, shore, along, P, run: u.run, above: U.above, coil: U.coil, top, drop: top + clear,
      root, first, ratio, outMax, scales, profile, hand: U.hand ?? 1 });
  }

  // ---- reach: a standing arm toward a point on the sea (world).
  // the world's up and the sea's level in the creature's space, as the body stands awake
  const seaC = frames.awake.toCreature(new V3()), upC = frames.awake.toCreature(new V3(0, 1, 0)).sub(seaC).normalize();
  const heightC = (c) => (c.x - seaC.x) * upC.x + (c.y - seaC.y) * upC.y + (c.z - seaC.z) * upC.z;

  // The plan of arm j's reach: the point its end curls round (the point asked for; a point on the island or the
  // animal's head, or too near them for the curl, is taken straight out from the island's middle to where the curl
  // clears them; no nearer the stand than the curl needs; brought back toward the stand as far as the arm's length
  // asks), the points its part over the sea passes through (a straight run in plan from where it breaks the sea to
  // the curl's circle, pushed out of the keep-out where it would cross it; low over the water all the way), that
  // part's length, the metres of its end left to curl, and how far short of the point asked it falls.
  function plan(j, target) {
    const st = stand[j], P = st.P, h = st.hand, R0 = REACH.radius[0];
    const radius = (fromTip) => st.profile.radius(fromTip / S) * S;             // the arm's, that far back from its tip
    // (the curl's circle stays this far outside the line)
    const off = R0 + 14;
    const outOf = (x, z) => {
      if (awakeKeep.outside(x, z) >= off) return [x, z];
      const b = awakeKeep.bearing(x, z), q = awakeKeep.at(b, awakeKeep.line(b) + off);
      return [q.x, q.z];
    };
    const place = (x, z) => {
      [x, z] = outOf(x, z);
      const d = Math.hypot(x - P.x, z - P.z);
      if (d >= REACH.near) return [x, z];
      // too near the stand for the curl: that far out the same way (straight out to sea when it is at the stand), and
      // out of the keep-out again if that way led into it
      const ux = d < 1e-3 ? st.shore.x : (x - P.x) / d, uz = d < 1e-3 ? st.shore.z : (z - P.z) / d;
      return outOf(P.x + ux * REACH.near, P.z + uz * REACH.near);
    };
    const way = (Tx, Tz) => {
      const dx = Tx - P.x, dz = Tz - P.z, d = Math.hypot(dx, dz) || 1, D = Math.max(d, R0 * 1.12);
      // the heading that arrives on the curl's circle with the point on the side the curl turns to
      const a = -h * Math.asin(R0 / D), ca = Math.cos(a), sa = Math.sin(a);
      const tx = (dx * ca + dz * sa) / d, tz = (-dx * sa + dz * ca) / d, Lt = Math.sqrt(D * D - R0 * R0);
      const out = Lt * 1.04 + Math.min(REACH.curl, Math.max(REACH.hook, st.outMax - Lt * 1.04));
      const pts = REACH.at.map((f, i) => {
        const r = radius(out - f * Lt);
        let x = P.x + tx * f * Lt, z = P.z + tz * f * Lt;
        if (awakeKeep.outside(x, z) < r + 6) { const b = awakeKeep.bearing(x, z), q = awakeKeep.at(b, awakeKeep.line(b) + r + 6); x = q.x; z = q.z; }
        return new V3(x, r + REACH.clear[i], z);
      });
      const A = new V3(P.x + tx * Lt, radius(REACH.curl) + REACH.rest, P.z + tz * Lt);
      return { pts, A, length: chords([P, ...pts, A]) * 1.02 };
    };
    const [ax, az] = place(target.x, target.z);
    let x = ax, z = az, w = way(x, z);
    if (w.length + REACH.hook > st.outMax) {
      // out of the arm's reach: the farthest point toward it that leaves the arm a hooked end
      let lo = 0, hi = 1;
      for (let it = 0; it < 8; it++) {
        const mid = 0.5 * (lo + hi);
        const [mx, mz] = place(P.x + (ax - P.x) * mid, P.z + (az - P.z) * mid), m = way(mx, mz);
        if (m.length + REACH.hook <= st.outMax) { lo = mid; x = mx; z = mz; w = m; } else hi = mid;
      }
    }
    const curl = Math.min(REACH.curl, Math.max(REACH.hook, st.outMax - w.length));
    return { T: new V3(x, 0, z), pts: w.pts, A: w.A, length: w.length, curl, short: Math.hypot(x - ax, z - az) };
  }

  // how far arm j would have to go to reach the point (metres over the sea; falling short of it counts for more)
  function reachCost(j, target) {
    if (!stand[j]) return Infinity;
    const pl = plan(j, target);
    return pl.length + 2.5 * pl.short;
  }

  // where arm j's end goes first on its way to a point: as far toward it as the arm lies with no more of it out of the
  // sea than stands there at its stand (no nearer than the curl needs). An arm laid there and then paid out to the
  // point never has to change, in the same move, both where it bends up through the surface and how it lies over it.
  // (measured toward where its end will really go: the point as the plan places it, clear of the island and the head)
  function reachStart(j, target, out = new V3()) {
    const st = stand[j], P = st.P, T = plan(j, target).T;
    const dx = T.x - P.x, dz = T.z - P.z, d = Math.hypot(dx, dz) || 1;
    const d0 = Math.min(d, Math.max(REACH.near, st.above - REACH.curl));
    return out.set(P.x + (dx / d) * d0, 0, P.z + (dz / d) * d0);
  }

  // The reach itself: { pose, T: the point its end curls round, short: metres that is from the point asked }. From
  // where the arm breaks the sea it runs out low over the water along the plan; its end curls round the point, drawn
  // point by point: a spiral that winds in to its own hand and, as it winds, rears up off the water in an arch and
  // comes down again, so that the fine tip rests on the sea beside the point (seen from low over the sea a curl lying
  // flat hides behind its own near side: the arch is what shows it). Its run under the sea comes up to the stand
  // heading the way the arm will lie, and dips only as deep as leaves the reach its length; the arm rolls under the
  // sea so that it lies with its back up.
  function reach(j, target) {
    const st = stand[j], arm = arms[j];
    if (!st) return null;
    const W = (v) => frames.awake.toCreature(v);
    const pl = plan(j, target), P = st.P, first = st.first, C = pl.T, n = pl.curl;
    const radius = (fromTip) => st.profile.radius(fromTip / S) * S;
    const ex = pl.pts[0].x - P.x, ez = pl.pts[0].z - P.z, el = Math.hypot(ex, ez) || 1;
    const under = new V3(P.x - (ex / el) * REACH.exit[0], -REACH.exit[1], P.z - (ez / el) * REACH.exit[0]);
    const runOf = (sagY) => { const sag = first.clone().lerp(under, 0.45); sag.y = sagY; return [first, sag, under, P]; };
    const want = st.profile.length * S - (pl.length + n);
    const run = (sagY) => chords([st.root, ...runOf(sagY)]) * st.ratio;
    let a = Math.min(first.y + (under.y - first.y) * 0.45, -30), z = -360;
    if (run(a) < want) { for (let it = 0; it < 14; it++) { const mid = 0.5 * (a + z); if (run(mid) < want) a = mid; else z = mid; } a = 0.5 * (a + z); }
    // the curl: from where the arm meets its circle round the point, turning to its own hand and winding in, up in an
    // arch (it leaves the water gently where the arm is still thick, and is highest about half way) and down to the
    // water; it runs on past the arm's end so the last joints never run out of path
    const A = pl.A.clone().setY(radius(n) + REACH.rest);
    const vx = A.x - C.x, vz = A.z - C.z, r0 = Math.hypot(vx, vz) || 1, R1 = REACH.radius[1];
    const arch = REACH.arch * Math.min(1, n / REACH.curl);
    const curl = [];
    for (let m = 0, th = 0; m < n + 50;) {
      const R = r0 + (R1 - r0) * Math.min(1, m / REACH.curl), step = Math.min(7, 0.55 * R);
      m += step; th += step / R;
      const c = Math.cos(st.hand * th), s = Math.sin(st.hand * th), k = R / r0;
      const v = Math.min(1, m / n), hump = Math.sin(Math.PI * v ** 1.1) ** 2;
      curl.push(new V3(C.x + (vx * c + vz * s) * k, radius(Math.max(0, n - m)) + REACH.rest + arch * hump, C.z + (-vx * s + vz * c) * k));
    }
    const p = pen(arm.root, startOf(arm, 20), aboral0Y).through([...runOf(a), ...pl.pts, A, ...curl].map(W), { to: st.profile.length + SPARE * arm.length });
    const iP = p.P.findIndex((c, i) => i > 8 && heightC(c) >= 0);
    if (iP > 0) p.upright(upC, 0.3 * iP * p.ds, iP * p.ds);
    return { pose: layArm(arm, p, st.scales), T: pl.T, short: pl.short };
  }

  // ---- a tip in its sleep: sleeping arm j's end, from joint `from`, brought up under the point T on the sea (world;
  // its y ignored) and out of the water there as a curl. The arm keeps its sleeping run to joint `from` (the path
  // passes through those joints) and dips under the sea as deep as it must to spend the rest of its length; its last
  // joints are drawn in fine (TIP), so the end can roll up tight. `side`: a level direction in the world that the
  // curl's back faces (it rolls the other way, and is seen in profile from across that line); none: as the arm comes.
  // Gives { keys: TIP.keys poses, from its top under the sea to standing; opened: standing with the curl let out;
  // from, top (metres it stands) } or null when the point is out of the arm's reach. Each pose costs a dozen paths, so
  // tipSteps makes them one at a call (a generator: a page that is drawing takes one step a frame); tip runs it through.
  function* tipSteps(j, T, { from = 7, side = null, seed = 0 } = {}) {
    const arm = arms[j], R = frames.rest, W = (v) => R.toCreature(v);
    const scales = taperScales(arm, TIP.end, TIP.over, TIP.flat), L = lengthOf(arm, scales), full = L + SPARE * arm.length;
    const J = jointsOf(arm, asleep[j]);
    const k0 = Math.max(2, Math.min(arm.n - 2 - TIP.over - TIP.flat, from));
    const lead = J.slice(1, k0 + 1).map((c) => R.toWorld(c));
    const base = lead[lead.length - 1];
    const sideC = side ? W(side).sub(W(new V3())).normalize() : null;
    const want = L - TIP.curl / S;
    const [Rb, Rt] = TIP.radius, top = TIP.stem + Rb + 1.5;
    const drift = (hash(j + 160 + seed) - 0.5) * 0.5;
    const key = (drop, open = 1) => {
      const Tb = new V3(T.x, -12 - drop, T.z), Tu = new V3(T.x, TIP.stem - drop, T.z);
      const runTo = (sagY) => { const sag = base.clone().lerp(Tb, 0.5); sag.y = sagY; return [...lead, sag, Tb, Tu]; };
      const len = (sagY) => pen(arm.root, startOf(arm, 14), aboral0Y).through(runTo(sagY).map(W)).length;
      let a = Math.min(base.y + (Tb.y - base.y) * 0.5, -20 - drop), z = -340;
      if (len(a) >= want) return null;                      // the arm cannot reach that far with its end out of the sea
      for (let it = 0; it < 11; it++) { const mid = 0.5 * (a + z); if (len(mid) < want) a = mid; else z = mid; }
      const p = pen(arm.root, startOf(arm, 14), aboral0Y).through(runTo(0.5 * (a + z)).map(W));
      if (sideC) p.upright(sideC, 0.55 * p.length, p.length);
      const rest = Math.max(full - p.length, 0.02);
      p.curl(rest, {
        pitch: (u) => (-open * S) / (Rb + (Rt - Rb) * Math.min(1, (u * rest * S) / TIP.curl)),
        yaw: (u) => (drift * S * Math.sin(2.2 * u)) / 60,
      });
      return layArm(arm, p, scales);
    };
    // (the deepest key first: where that one reaches, the others do)
    const keys = [];
    for (let i = 0; i < TIP.keys; i++) {
      const made = key((1 - i / (TIP.keys - 1)) * (top + TIP.clear));
      if (!made) return null;
      keys.push(made);
      yield;
    }
    return { keys, opened: key(0, 0.5), from: k0, top };
  }
  function tip(j, T, opts) {
    const steps = tipSteps(j, T, opts);
    let step = steps.next();
    while (!step.done) step = steps.next();
    return step.value;
  }

  return {
    asleep, up, rising, stand, raised: arms.map((a) => !!UP[a.name]), reach, reachCost, reachStart, tip, tipSteps,
    get keep() { return keep; },
    get awakeKeep() { return awakeKeep; },
    setKeep(k) { keep = k || keepOut(island); awakeKeep = roundHead(keep); },
  };
}

const aboral0Y = new V3(0, 1, 0);
// the heading an arm leaves the crown with: level along its own bearing, tipped `down` degrees
const startOf = (arm, down) => new V3().copy(arm.out).multiplyScalar(Math.cos(down * DEG)).add(new V3(0, -Math.sin(down * DEG), 0));
