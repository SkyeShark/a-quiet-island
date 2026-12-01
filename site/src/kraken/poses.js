// The kraken's arm poses, as arm paths.
//
//   ASLEEP   the arms gathered under the island as a draped rosette: each runs out from the crown and turns back in a
//            slack loop, tip inward; two hang lower and roll under.
//   RISING   a standing arm on its way up, as a run of key poses: the arm's run under the sea to below its stand, then
//            its stem and coil as they stand (UP), let down into the sea by a depth that shrinks key by key. At the first
//            key the whole of it hangs as a column under its stand, the coil's top just under the surface; the curled
//            end breaks the sea first, at the stand, and the column comes up under it. The run dips as deep as it must
//            to spend the arm's length, so every key is the arm's own length.
//   UP       four arms standing out of the sea round the island, each breaking the surface well off the shore; the
//            other four hang under the body.
//   REACH    (made while a finger holds the sea) a standing arm laid from where it breaks the sea up over an arch and
//            down to a point on the sea, round the island, its tip curling there.
//   TIP      (a movement in its sleep) one sleeping arm's far part brought up to a point on the sea, its last metres
//            standing out of the water, curled.
//
// Paths are drawn in the world's frame (y up, the sea at y = 0, the animal's middle at the origin, the animal facing
// +z) and handed to the chains in the creature's own space through a frame. Asleep the animal lies as it rests; the
// other poses are drawn for the body as it stands awake (risen and pitched: index.js), so they meet the sea and the
// island where the tables say. Lengths in the ASLEEP table are metres for an animal 300 times life size and scale with
// it; the standing arms' places are metres in the world (the island does not scale with the animal).
import { THREE } from '../world.js';
import { pen, layArm, jointsOf } from './arms.js';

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
// Out of the crown an arm runs under the sea with its back up; where it turns up to stand, its suckers face the open
// sea and its back the island. 'in' rolls its end outward over the suckers, away from the island.
// The four are made to differ as a real animal's raised arms do: one rises in an S and turns its tip aside in a tight
// spiral, one arches over outward with its end hanging, the tallest leans back and opens a loose curl, the last bends
// in and rolls its tip under.
const UP = {
  arm5: { bearing: 54, r: 108, stem: [[9, 5, 24], [17, 11, 48], [10, 20, 70], [-3, 25, 82]], coil: { turns: 0.85, way: 'left', drift: 0.5, tight: 0.3, flick: 0.12 }, above: 150, order: 0 },
  arm2: { bearing: -60, r: 104, stem: [[6, -3, 26], [15, -6, 50], [29, -9, 63]], coil: { turns: 0.62, way: 'in', drift: -0.35, tight: 0.3, flick: 0.16 }, above: 156, order: 1 },
  arm4: { bearing: 138, r: 98, stem: [[3, -4, 34], [-3, -7, 68], [-1, 2, 100]], coil: { turns: 0.72, way: 'right', drift: 0.4, tight: 0.22, flick: 0.08 }, above: 168, order: 2 },
  arm3: { bearing: -136, r: 102, stem: [[7, 5, 27], [5, 12, 56], [-6, 10, 79]], coil: { turns: 0.9, way: 'in', drift: -0.3, tight: 0.26, flick: 0.10 }, above: 164, order: 3 },
};

// The island the standing arms keep out of, when its own ground is not given (keepOutShore below): an ellipse about
// its middle (x, z) with these half-widths across x and along z, and how far beyond its line any part of an arm above
// the sea stays. The island rides the animal, which moves it by a few metres at most: the margin covers that.
export const ISLAND = { middle: [0, -38], half: [49, 59], margin: 16 };

// How many key poses a standing arm rises through (RISING above), the first all under the sea, the last its stand.
export const RISE_KEYS = 10;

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

// How far a point is outside the island's keep-out line (metres, in plan; negative inside), and the bearing
// (radians about the island's middle) and the line's own distance from the middle at that bearing
export function keepOut(island = ISLAND) {
  const [mx, mz] = island.middle, [ax, az] = island.half;
  const line = (b) => 1 / Math.sqrt((Math.sin(b) / ax) ** 2 + (Math.cos(b) / az) ** 2) + island.margin;
  return lineAbout(mx, mz, line, 'ellipse');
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

// frames: { rest, awake }, each { scale, toWorld(creaturePoint), toCreature(worldPoint) }; island: ISLAND's form.
// Returns every arm's poses (rising: RISE_KEYS key poses for a standing arm, null for one that hangs), the standing
// arms' places, reach(j, target): a live pose toward a point, tip(j, target): a sleeping arm's end brought up there,
// and the keep-out (setKeep replaces it, e.g. with keepOutShore once the island's ground is known).
export function buildPoses(arms, frames, island = ISLAND) {
  const S = frames.rest.scale, K = S / 300;                // K: the ASLEEP table's metres to this animal's
  let keep = keepOut(island);
  const asleep = [], up = [], rising = [], stand = [];
  arms.forEach((arm, j) => {
    const side = new V3(arm.out.z, 0, -arm.out.x);         // level, across the arm
    const rootW = arm.root.clone().multiplyScalar(S);      // offsets are added in metres, then scaled back
    const at = (r) => rootW.clone().addScaledVector(arm.out, r[0] * K).addScaledVector(side, r[2] * K).add(new V3(0, r[1] * K, 0)).multiplyScalar(1 / S);
    const start = (down) => new V3().copy(arm.out).multiplyScalar(Math.cos(down)).add(new V3(0, -Math.sin(down), 0));
    const aboral0 = new V3(0, 1, 0);

    // ---- asleep (and hanging, for the arms that do not stand)
    const A = ASLEEP[j % ASLEEP.length];
    const hang = (spec, k = 1, turns = spec.coil.turns) => {
      const p = pen(arm.root, start(14 * DEG), aboral0);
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
      return;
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
      const len = (sagY) => pen(arm.root, start(20 * DEG), aboral0).through(runD(sagY).map(W)).length;
      let a = Math.min(first.y + (ud.y - first.y) * 0.45, -36), z = -360;
      if (len(a) < want) { for (let it = 0; it < 22; it++) { const mid = 0.5 * (a + z); if (len(mid) < want) a = mid; else z = mid; } z = 0.5 * (a + z); }
      else z = a;
      const run = runD(z);
      const p = pen(arm.root, start(20 * DEG), aboral0).through([...run, ...stemD].map(W));
      const rest = Math.max(arm.length * (1 + SPARE) - p.length, 0.02);
      p.curl(rest, coilOf(coil, rest, j + 40));
      return { pose: layArm(arm, p), path: p, run };
    };

    // UP: the arm at its stand
    const u = standAt(0, U.coil);
    up.push(u.pose);
    // RISING: the same let down, from wholly under the sea (its top `clear` metres under the surface) to the stand;
    // the end curls tighter while it is low and opens to its standing coil
    const clear = 9;
    const top = Math.max(...u.path.P.map((c) => frames.awake.toWorld(c).y));
    const keys = [];
    for (let i = 0; i < RISE_KEYS - 1; i++) {
      const s = i / (RISE_KEYS - 1);
      keys.push(standAt((1 - s) * (top + clear), { ...U.coil, turns: U.coil.turns * (1.35 - 0.35 * s), tight: Math.min(0.6, (U.coil.tight ?? 0.3) + 0.2 * (1 - s)) }).pose);
    }
    keys.push(u.pose);
    rising.push(keys);

    stand.push({ name: arm.name, order: U.order, bearing: b, shore, along, P, run: u.run, above: U.above, coil: U.coil, top, drop: top + clear });
  });

  // ---- reach: a standing arm toward a point on the sea (world). From where the arm breaks the sea it rises, arches
  // over and comes down to the point, its tip curling there. The point is first moved out of the island's keep-out
  // and to within `most` metres of the arm; an arch whose straight line would cross the keep-out goes round its side.
  // Past what the arm's length allows, the path is cut: the arm ends reaching toward the point.
  const _T = new V3(), _d = new V3();
  function reach(j, target, { most = 124, lift = 6 } = {}) {
    const st = stand[j], arm = arms[j];
    if (!st) return null;
    const W = (v) => frames.awake.toCreature(v);
    const T = _T.set(target.x, 0, target.z);
    if (keep.outside(T.x, T.z) < 8) { const tb = keep.bearing(T.x, T.z); T.copy(keep.at(tb, keep.line(tb) + 8)); }
    _d.subVectors(T, st.P).setY(0);
    const dist = _d.length();
    if (dist > most) T.copy(st.P).addScaledVector(_d, most / dist).setY(0);
    if (dist < 1e-3) T.copy(st.P).addScaledVector(st.shore, 20);
    const D = Math.hypot(T.x - st.P.x, T.z - st.P.z), dir = new V3(T.x - st.P.x, 0, T.z - st.P.z).normalize();
    const h = Math.min(58, Math.max(30, 66 - 0.28 * D));      // a far reach is a flatter arch (the arm is only so long)
    const pts = [st.P.clone().addScaledVector(dir, 3).setY(24)];
    // round the island: where the straight line passes inside the keep-out, an extra point on its line at that bearing
    const mid = st.P.clone().lerp(T, 0.5);
    let worst = Infinity, wb = 0;
    for (let s = 0.15; s <= 0.85; s += 0.1) {
      const x = st.P.x + (T.x - st.P.x) * s, z = st.P.z + (T.z - st.P.z) * s, o = keep.outside(x, z);
      if (o < worst) { worst = o; wb = keep.bearing(x, z); }
    }
    if (worst < 6) pts.push(keep.at(wb, keep.line(wb) + 12).setY(h));
    else pts.push(mid.setY(h));
    pts.push(T.clone().addScaledVector(dir, -5).setY(lift + 14), T.clone().setY(lift));
    const p = pen(arm.root, new V3().copy(arm.out).multiplyScalar(Math.cos(20 * DEG)).add(new V3(0, -Math.sin(20 * DEG), 0)), new V3(0, 1, 0));
    p.through([...st.run, ...pts].map(W), { to: arm.length * (1 + SPARE) });
    const rest = arm.length * (1 + SPARE) - p.length;
    if (rest > 0.01) p.curl(rest, coilOf({ turns: Math.min(1.1, rest / (arm.length * 0.12)), way: 'in', drift: 0.2, tight: 0.55, flick: 0.04 }, rest, j + 120));
    return layArm(arm, p);
  }

  // ---- a tip in its sleep: sleeping arm j's far part, from joint `from`, brought up under the point T on the sea
  // (world; its y ignored) and out of the water there, `above` metres of its end standing and curling. The arm keeps its
  // sleeping run to joint `from` (the path passes through those joints) and dips under the sea as deep as it must to
  // spend the rest of its length. Returns { pose, from } or null when the point is out of the arm's reach.
  function tip(j, T, { from = 12, above = 16, seed = 0 } = {}) {
    const arm = arms[j], R = frames.rest, W = (v) => R.toCreature(v);
    const J = jointsOf(arm, asleep[j]);
    const k0 = Math.max(2, Math.min(arm.n - 6, from));
    const lead = J.slice(1, k0 + 1).map((c) => R.toWorld(c));
    const base = lead[lead.length - 1];
    const Tb = new V3(T.x, -12, T.z), Tu = new V3(T.x, 1.5, T.z);
    const runTo = (sagY) => { const sag = base.clone().lerp(Tb, 0.5); sag.y = sagY; return [...lead, sag, Tb, Tu]; };
    const len = (sagY) => pen(arm.root, start14(arm), aboral0Y).through(runTo(sagY).map(W)).length;
    const want = arm.length - above / S;
    let a = Math.min(base.y + (Tb.y - base.y) * 0.5, -20), z = -320;
    if (len(a) >= want) return null;                        // the arm cannot reach that far with its end out of the sea
    for (let it = 0; it < 18; it++) { const mid = 0.5 * (a + z); if (len(mid) < want) a = mid; else z = mid; }
    const p = pen(arm.root, start14(arm), aboral0Y).through(runTo(0.5 * (a + z)).map(W));
    const rest = Math.max(arm.length * (1 + SPARE) - p.length, 0.02);
    // a gentle hook: the arm's last bones are 8.7 m, and a turn of more than about 28 degrees a joint shows as a kink
    p.curl(rest, coilOf({ turns: 0.26, way: 'in', drift: 0.25, tight: 0.3, flick: 0.03 }, rest, j + 160 + seed));
    return { pose: layArm(arm, p), from: k0 };
  }

  return {
    asleep, up, rising, stand, raised: arms.map((a) => !!UP[a.name]), reach, tip,
    get keep() { return keep; },
    setKeep(k) { keep = k || keepOut(island); },
  };
}

const aboral0Y = new V3(0, 1, 0);
const start14 = (arm) => new V3().copy(arm.out).multiplyScalar(Math.cos(14 * DEG)).add(new V3(0, -Math.sin(14 * DEG), 0));
