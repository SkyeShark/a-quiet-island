// The kraken's reach: what its standing arms do about a point held on the sea.
//
// One arm reaches: the free standing arm with the shortest way to the point over the sea, round the island and never
// through it (poses.js reachCost); the arm that has the point keeps it until another's way is clearly shorter. A
// standing arm is in one of three states:
//   stand   on its stand (this module gives it no pose)
//   out     on its way to the point, or lying at it. It goes out as an octopus arm does, in one movement toward the
//           point: its coil answers at once (it nods, the way that lowers its tip), what stands bends over toward it,
//           the bend starting at its base and climbing, the part above coming after and hanging over by its weight,
//           the curled end hanging back and coming over last, while a BEND runs out along it from the base to the
//           tip: behind the bend the arm lies low in the sea, straight toward the point, carried by the water on the
//           sea's own height; ahead of it the rest is carried on the bend and comes down into it, the coil last,
//           going over into the curl it will lie with as the bend reaches it, so that only the end lifts from the
//           water to wind round the point from its near side. Laid, it settles: the thick stretch by its stand keeps
//           a third of itself out of the water, the thinner stretch toward its curl lies lower, its back just awash,
//           and the sea's crests wash over it now and then. And it is never still: its end winds
//           in a little too far and eases, now and then lifts slowly, moves over while it is up and is set down on
//           another place by the point, a slow wave runs along the rest of it from side to side and another, lower,
//           now and then takes its back under the sea's crests. It follows a point that moves by its end, which
//           keeps up with the finger; each point of its run follows the one beyond it a little late, round the
//           stand, so the arm trails behind its own end, swings a little past its line and straightens when the
//           point stops, ploughing the water it lies in. A point too far to curl round is felt for: the end lifts
//           off the water toward it, sways, and touches down
//   back    gathered in (poses.js gatherPath), from the moment the finger lifts, which is not the reach run
//           backwards: what lay in the sea floats up out of it (what had settled lower a little more) and the end
//           lifts off the point, then the arm rears
//           up from its stand in a round arch, what still lies on the water is drawn in along its own line and the
//           end, taking the shape of the coil it stands with, is carried in at its end; it is drawn down into the sea
//           a little farther than it stands, and the arch closes into the stand, the coil coming over as one and
//           settling into its place
// An arm let go before its bend has come far draws back up the way it bowed; later than that it lands first. An arm
// asked again while it is gathered in goes out again from where it is.
//
// HOW IT IS TIMED. Every pose given here is laid along a path drawn for that frame (poses.js reachPath / gatherPath)
// from ONE number: how far the move has come (0 .. 1). What the path is drawn from (how far the base has turned,
// where the bend is, how much of the arm is out of the sea, how far what still stands leans toward the point, along
// it, and how far its coil hangs back) are fixed shares of that number, overlapping. The number
// itself is not run by a clock: each step it is advanced as far as moves the arm's fastest joint the distance its
// speed allows, and that speed is what is commanded: up from rest at once at a set push, to a top speed, and shed
// again over the last of the way (judged by the straight way left or by what is left of the move at the pace it has
// had, the longer) so that the arm settles onto its place. So an arm starts in the step it is asked, never waits
// between two parts of a move and never snaps through a place where its path turns quickly. The number's own pace may
// grow only so fast from step to step (where a joint's course turns back on itself its straight-line move is short
// whatever the step, and the step would leap through the turn). Passing from one move into another it was not making
// is a blend from the pose it had, advanced the same way; a gathering begins from the arm as it lies, at the speed
// the arm has. A laid arm that follows a moving point is drawn for a plan that goes only as far toward the one asked,
// each step, as keeps its fastest joint within an arm's speed. Every step is a sixtieth of a second, whatever the
// frame step (see the clock, below), so an arm takes the same course at any frame rate.
//
//   const reach = makeReach({ arms, poses, opts, random, seaHeight });   seaHeight(x, z): the sea's height (or none)
//   reach.update(dt, t, point | null, (j) => arm j stands free, (j) => the pose arm j has without a reach)
//   reach.pose(j)      the pose arm j takes from its reach this frame, or null when it stands
//   reach.weight(j)    0 .. 1 how far arm j is from standing (for whoever adds a standing arm's own sway)
//   reach.busy(j)      true while arm j is not on its stand
//   reach.at, .has     the point followed, and whether there is one
//   reach.reaching()   { at, w[], lead, T, short, modes[] } for checks, or null
import { THREE } from '../world.js';
import { mixPose, jointsOf } from './arms.js';

const V3 = THREE.Vector3, Q4 = THREE.Quaternion;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (x) => { const u = clamp(x, 0, 1); return u * u * (3 - 2 * u); };
const ramp = (u, a, b) => smooth((u - a) / (b - a));
const turnOf = (d) => d - Math.round(d / (2 * Math.PI)) * 2 * Math.PI;    // (an angle's short way round)

// A number drawn to its goal as by a spring that just does not overshoot (`w` 1 / seconds: most of the way after
// 3 / w), stepped exactly: the same course at any frame step. It moves off at once: its speed, not its place, starts
// from nothing.
const drawn = (x = 0) => ({
  x, v: 0,
  to(goal, w, dt) {
    const e = this.x - goal, c = this.v + w * e, k = Math.exp(-w * dt);
    this.x = goal + (e + c * dt) * k; this.v = (c - w * (e + c * dt)) * k;
    return this.x;
  },
  set(v) { this.x = v; this.v = 0; return this; },
});

const DEFAULTS = {
  // the point followed: drawn to the finger this stiffly (1 / seconds) with the finger's own speed added, so that it
  // is on a finger that moves steadily, not behind it; it moves no faster than `followTop` (m/s) and gathers speed
  // no faster than `followPush` (m/s2), which is what an arm's end can do; `heard`: seconds over which the finger's
  // speed is taken
  follow: 12, followTop: 280, followPush: 2400, heard: 0.07,
  // where an arm's end is led moves no faster than `endTop` (m/s) and swings round the arm's stand no faster than
  // `swing` (radians a second), however the point's placing for that arm throws it about. Each point of the arm's
  // run follows the one beyond it, nearest the stand first, at `trail` (1 / seconds), as on a spring with the
  // damping `sway` (under 1: the run swings a little past its line and comes back). A laid arm's fastest joint
  // moves no faster than `laidTop` (m/s)
  endTop: 300, swing: 3, trail: [7, 9, 12, 16], sway: 0.8, laidTop: 330,
  // the speed asked of an arm's fastest joint on its way out and on its way back: gathered at `push` (m/s2) to at
  // most `top` (m/s), and shed at `brake` (m/s2) over the last of its way, down to `land` (m/s) where it arrives
  out: { push: 560, top: 230, brake: 210, land: 35 },
  back: { push: 420, top: 170, brake: 140, land: 10 },
  // the same for a blend from the pose an arm had: there the speed is that of the arm as it is shown, the move it
  // blends into included; `blendMost`: the seconds a blend takes at the most
  blend: { push: 400, top: 230, brake: 300, land: 15 }, blendMost: 2.2,
  // how fast the step a move takes for each metre its fastest joint goes may grow: by this much a second, as a rate
  // (40: nearly twice in a sixtieth of a second)
  quicken: 40,
  // the shares of a reach (0 on its stand .. 1 laid) over which the base turns, the bend runs (from where it leaves
  // the stand), the arm is paid out of the sea, its end is drawn in fine; and how far what still stands is put back
  // where it stood across the way (poses.js reachPath `place`)
  aim: [0, 0.36], leave: 0.1, pay: [0.1, 0.9], draw: [0.2, 0.8], place: 1,
  // radians the part still standing leans toward the point from its base at the most, and the share of a reach by
  // which it does; the share of its coil's length over which, as the bend runs into it, what is left of the coil goes
  // over into the end the arm will lie with
  tip: [0.9, 0.5], unroll: 0.3,
  // the lean climbs what stands: its tip leans as its base did `climb` of the reach before (between, by how far up it
  // is); and what stands hangs over under its own weight: [radians more at its tip, at the most, metres of it standing
  // from which it does all of that]
  climb: 0.16, droop: [1.0, 120],
  // its curled end hangs back: [the share of the stem's lean it keeps out of, to begin with; from this share of the
  // reach it takes the lean over, by this one all of it] (all of it too once the bend comes near it)
  hang: [1, 0.1, 0.55],
  // radians its coil nods beyond the lean, the way that lowers its tip, and the share of the reach over which it does:
  // the first thing that shows from any side, as an animal's light end answers before its heavy body follows (a lean
  // toward the camera does not move the arm's top in the picture: it comes nearer as it comes lower)
  nod: [1.1, 0.03],
  moving: 6,                      // (1 / seconds) how quickly an arm going out takes it that its point moves, or has stopped
  ease: 0.07,                     // the share of a reach over which the arm leaves (or regains) its stand's own pose
  commit: 0.45,                   // let go before the reach has come this far and the arm draws back
  dip: 34,                        // metres more of the arm than stand there that are drawn into the sea on the way back
  coil: [0.86, 1.0],              // over this last part of the gathering the arm settles from the drawn path into its stand
  flick: 0.04,                    // seconds each bend of an arm on its way out lags the drawn pose's (none at its start and end)
  keep: 1.15,                     // the arm that has the point keeps it unless another's way is shorter by this
  far: 22,                        // metres short of the point at which the end has given up curling for feeling toward it
  // a laid end's touch: seconds it takes to lift, waits up, takes to come down; seconds between one touch's end and
  // the next (the least, and up to that much more); how fast it moves over while up (1 / seconds); how much higher its
  // curl rears when up (a share of its arch)
  touch: [1.2, 0.25, 0.5], touchGap: [0.8, 2.4], touchMove: 2.2, touchLift: 0.8,
  // the sea under a lying arm (seaHeight): its height at each of the run's points and at the curl's middle, taken as the
  // mean over `seaSpan` metres either way along the arm (the wind's short waves then run along its flanks and over its
  // back instead of lifting it) and followed as a weight on a spring at `seaFollow` (1 / seconds: it rides the swell a
  // little late, as a heavy body does); `sag`: [the share of its thickness a slow wave of its own lowers its body by at
  // its deepest, radians a second, the metres of its back it leaves over the sea at the most]: the wave runs along it,
  // mostly shallow, now and then taking its back under the sea's crests (awash); a stretch that already lies low dips
  // less, never so deep that the sea closes over it
  seaSpan: 9, seaFollow: 2.5, sag: [0.26, 0.45, 0.12],
  // seconds over which a laid arm settles to the depth it lies at (poses.js REACH.laid); let go, it is gathered in from
  // the lay it came down with, and shown fading from the arm as it lay into that gathering over `unsettle` seconds
  settle: 0.8, unsettle: 0.3,
};

export function makeReach({ arms, poses, opts = {}, random = Math.random, seaHeight = null }) {
  const R = { ...DEFAULTS, ...opts };
  const SC = poses.scale;
  const mk = (j) => ({ first: new Q4(), bends: poses.up[j].bends.map(() => new Q4()), scales: null });
  const four = () => [new V3(), new V3(), new V3(), new V3()];
  const S = { at: new V3(), vel: new V3(), has: false, lead: -1, cost: arms.map(() => Infinity), finger: new V3(), fingerV: new V3() };
  // (each arm draws its own random numbers from its own sequence: which arm draws first in a frame, which depends
  // on how long the frames are, then changes nothing)
  const sequence = (s) => () => (s = (s * 16807) % 2147483647) / 2147483647;
  const A = arms.map((arm, j) => (poses.stand[j] ? {
    j, st: poses.stand[j], mode: 'stand', pose: null, w: 0,
    u: 0, g: 0, v: 0, rate: 0, owed: 0,                    // how far its move has come, its fastest joint's speed, progress per metre
    J: null, J0: null, endJ: null, key: NaN,               // its joints as last shown, as this frame's plan draws them, and at the end of its move
    end: new V3(), tr: four(), trV: four(),                // where its end is led, the points its run trails through, their speeds
    usedEnd: new V3(), usedTr: four(), laidJ: null,        // the plan a laid arm was last drawn for, and its joints then
    open: drawn(), pl: null, lay: null, landed: false, landT: 0, outWas: poses.stand[j].above,
    settled: 0, layNow: null, layWas: null,                // how far a laid arm has settled; its plans as it came down
    fix: poses.up[j].bends.map(() => new Q4()), fixFirst: new Q4(), fadeOn: false, fadeT: 0, mixG: mk(j),   // let go: as it lay, against the gathering
    wind: 1, windV: 0, dabT: 9, dabNext: 0, wan: [0, 0], wanTo: [0, 0], wanX: drawn(), wanZ: drawn(), live: 0, dab: 0, touch: 0,
    snap: mk(j), snapScales: new Float32Array(arm.n), m: 1, mv: 0, mrate: 0, fresh: false,   // a blend from the pose it had
    moving: drawn(),                                       // how much the point it goes out for is moving (0 .. 1)
    shown: null, shownJ: [],                               // its joints as last shown
    mixA: mk(j), mixB: mk(j), mixC: mk(j), mixD: mk(j), mixE: mk(j), mixF: mk(j), soft: mk(j), softScales: new Float32Array(arm.n),
    ph: [0, 1, 2, 3, 4, 5].map(() => random() * 6.2832),
    rnd: sequence(1 + Math.floor(random() * 2147483645)),
    sea: [0, 1, 2, 3, 4, 5, 6].map(() => drawn()), seaNew: true,   // the sea under the run's points, A, the curl, the stand
  } : null));

  // ---- the point followed, and where each arm's end is led ---------------------------------------------------------
  // The point: a spring on how far it is from the finger and on how much slower it goes than the finger, within the
  // speed and the push an arm's end has; stepped in small equal parts of the frame (the finger taken as moving
  // evenly through it), so the frame step does not show
  const _e = new V3(), _a = new V3(), _f = new V3(), _was = new V3();
  function follow(to, dt) {
    if (!(dt > 0)) return;
    _was.copy(S.finger);
    _f.subVectors(to, _was).multiplyScalar(1 / dt);
    S.fingerV.lerp(_f, 1 - Math.exp(-dt / R.heard));
    S.finger.copy(to);
    const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n, w = R.follow;
    for (let i = 1; i <= n; i++) {
      _f.lerpVectors(_was, to, i / n);
      _e.subVectors(S.at, _f);
      _a.copy(_e).multiplyScalar(-w * w).addScaledVector(S.vel, -2 * w).addScaledVector(S.fingerV, 2 * w);
      const al = _a.length(); if (al > R.followPush) _a.multiplyScalar(R.followPush / al);
      S.vel.addScaledVector(_a, h);
      const vl = S.vel.length(); if (vl > R.followTop) S.vel.multiplyScalar(R.followTop / vl);
      S.at.addScaledVector(S.vel, h);
    }
  }
  // An arm's end is led to the point followed as it is placed for that arm (poses.js place: out of the keep-out, no
  // nearer its stand than its curl needs), by its bearing round the stand and its distance from it, at no more than
  // an end's speed and an arm's swing (a point that passes close by the stand is thrown round it by the placing far
  // faster than the point itself moves). Its run trails it: each point drawn after the one beyond it as on a spring,
  // again by bearing and distance, so the run swings round the stand with its end and never cuts across it (in small
  // equal steps). dt 0: all of it there at once.
  const polar = (P, p) => [Math.atan2(p.x - P.x, p.z - P.z), Math.hypot(p.x - P.x, p.z - P.z)];
  function lead(a, dt) {
    const P = a.st.P, [x, z] = poses.place(a.j, S.at.x, S.at.z);
    if (!(dt > 0)) { a.end.set(x, 0, z); for (const p of a.tr) p.copy(a.end); for (const v of a.trV) v.set(0, 0, 0); return; }
    const [b0, r0] = polar(P, a.end), r1 = Math.hypot(x - P.x, z - P.z);
    const turn = Math.min(R.swing, R.endTop / Math.max(r0, 1)) * dt, go = R.endTop * dt;
    const b = b0 + clamp(turnOf(Math.atan2(x - P.x, z - P.z) - b0), -turn, turn), r = r0 + clamp(r1 - r0, -go, go);
    a.end.set(P.x + Math.sin(b) * r, 0, P.z + Math.cos(b) * r);
  }
  function trail(a, dt) {
    const P = a.st.P;
    for (let n = Math.max(1, Math.ceil(dt * 240)), h = dt / n, q = 0; q < n; q++) {
      let [bA, rA] = polar(P, a.end);
      for (let i = a.tr.length - 1; i >= 0; i--) {
        const w = R.trail[i], p = a.tr[i], v = a.trV[i];                 // (v.x: its bearing's speed, v.z: its distance's)
        let [b, r] = polar(P, p);
        v.x += (w * w * turnOf(bA - b) - 2 * R.sway * w * v.x) * h; v.z += (w * w * (rA - r) - 2 * R.sway * w * v.z) * h;
        b += v.x * h; r = Math.max(1, r + v.z * h);
        p.set(P.x + Math.sin(b) * r, 0, P.z + Math.cos(b) * r);
        bA = b; rA = r;
      }
    }
  }
  // who reaches: the free arms by how far each would have to go
  function choose(free) {
    let best = -1;
    for (const a of A) {
      if (!a) continue;
      S.cost[a.j] = free(a.j) || a.mode !== 'stand' ? poses.reachCost(a.j, S.at) : Infinity;
      if (S.cost[a.j] < (best < 0 ? Infinity : S.cost[best])) best = a.j;
    }
    // (by a margin small enough that an arm is not left lying across the animal's face for a point on the other side)
    if (best >= 0 && S.lead >= 0 && S.cost[S.lead] < S.cost[best] * R.keep) best = S.lead;
    S.lead = best;
  }

  // ---- the speed an arm moves at ------------------------------------------------------------------------------------
  // how far apart two sets of an arm's joints are (creature space in, metres out): between the same joint in each,
  // the farthest of those that show (a joint deep under the sea may run far as the arm is paid out: that is not
  // seen, and is not counted)
  function apart(arm, a, b) {
    let m = 0;
    for (let k = 0; k < arm.n; k++) {
      if (poses.level(a[k]) < -12 && poses.level(b[k]) < -12) continue;
      const d = a[k].distanceTo(b[k]);
      if (d > m) m = d;
    }
    return m * SC;
  }
  const standJ = arms.map((arm, j) => (poses.stand[j] ? jointsOf(arm, poses.up[j]) : null));
  // Advance a move's number from `g.u` toward `goal` (0 or 1) by one frame. poseAt(u, into) draws the arm at u;
  // `from`: its joints at g.u as this frame would draw them; `togo`: the metres its fastest joint is from the end of
  // the move. The arm's fastest joint is asked to go `g.v` metres a second: more than last frame by the push, no
  // more than the top, no more than lets it shed its speed in the way it has left. The step of the number that
  // moves the arm that far in this frame is found by trying: drawn at a first guess (what a metre took last frame)
  // and, where that moved it more than a tenth off, again between the tries that fell short and went too far (out
  // of tries, the last that fell short). The step a metre (`g.rate`, last frame's) may grow only by `quicken`: where
  // the fastest joint's course turns back on itself it moves less in a straight line than along its way, the step
  // would leap through the turn, and the joint would come out of it going back the way it came in one frame. There
  // the arm goes a little slower than asked, and owes nothing for it.
  // g: { u, v, rate, owed } is updated; lim: { push, top, brake, land }. Returns the pose at the new g.u.
  const _jt = [];
  function advance(arm, g, goal, dt, lim, poseAt, from, togo, keepA, keepB) {
    const way = goal >= g.u ? 1 : -1, left = Math.abs(goal - g.u);
    if (left < 1e-6 || !(dt > 0)) { if (left < 1e-6) { g.u = goal; g.v = 0; } return poseAt(g.u, keepA); }
    const was = g.v;
    g.v = Math.min(lim.top, was + lim.push * dt, Math.sqrt(2 * lim.brake * togo + lim.land * lim.land));
    // (what a frame's step fell short of, or went over, is made up in the next: the way gone keeps to the speed asked)
    const want = Math.max(0.5 * (was + g.v) * dt + (g.owed || 0), 1e-4);
    const most = g.rate > 0 ? Math.min(left, want * g.rate * Math.exp(R.quicken * dt)) : left;
    let lo = 0, movedLo = 0, hi = -1, movedHi = 0, du = Math.min(most, g.rate > 0 ? want * g.rate : 0.01), pose = null, moved = 0;
    for (let it = 0; ; it++) {
      pose = poseAt(g.u + way * du, it % 2 ? keepB : keepA);
      moved = apart(arm, from, jointsOf(arm, pose, _jt));
      if (Math.abs(moved - want) <= want / 10) break;
      if (it >= 6) {
        // (out of tries: a try that went far over is not taken while one that fell short is known)
        if (moved > 1.5 * want && lo > 0) { du = lo; pose = poseAt(g.u + way * du, it % 2 ? keepA : keepB); moved = movedLo; }
        break;
      }
      if (moved < want) { if (du >= most - 1e-9) break; lo = du; movedLo = moved; } else { hi = du; movedHi = moved; }
      if (hi >= 0 && hi - lo < 1e-5) { du = hi; if (moved < want) { pose = poseAt(g.u + way * du, it % 2 ? keepA : keepB); moved = movedHi; } break; }
      du = hi < 0 ? Math.min(most, moved > 1e-5 ? du * Math.min(6, want / moved) : du * 6)
        : lo + (hi - lo) * clamp((want - movedLo) / (movedHi - movedLo), 0.12, 0.88);
    }
    // (where nothing measurable moved, the step a metre was too small to tell by: it grows as fast as it may. Taken
    // from a first step that closed a gap between the arm as shown and where the move begins, it was that small, and a
    // gathering crawled for a second before it moved)
    if (moved > 1e-4) g.rate = du / moved;
    else if (g.rate > 0 && du >= most - 1e-12) g.rate *= Math.exp(R.quicken * dt);
    g.owed = du >= most - 1e-9 ? 0 : clamp(want - moved, -0.5 * want, 0.5 * want);
    g.u += way * du;
    if (Math.abs(goal - g.u) < 1e-6) g.u = goal;
    return pose;
  }

  function begin(a, from = null) {
    a.mode = 'out';
    a.u = 0; a.v = 0; a.rate = 0; a.owed = 0; a.g = 0; a.J = null; a.key = NaN; a.laidJ = null;
    a.landed = false; a.landT = 0; a.settled = 0; a.fadeOn = false; a.layNow = a.layWas = null;
    a.open.set(0); a.wind = 1; a.windV = 0; a.dabT = 9; a.wan = [0, 0]; a.wanTo = [0, 0]; a.wanX.set(0); a.wanZ.set(0);
    a.moving.set(0);
    a.seaNew = true;
    lead(a, 0);
    if (from) keep(a, from);
  }
  // a blend from the pose the arm had, into whatever it now does
  function keep(a, pose) {
    a.snap.first.copy(pose.first);
    for (let k = 0; k < pose.bends.length; k++) a.snap.bends[k].copy(pose.bends[k]);
    if (pose.scales) { a.snapScales.set(pose.scales); a.snap.scales = a.snapScales; } else a.snap.scales = null;
    a.m = 0; a.mv = 0; a.mrate = 0;
  }

  // The sea under the run's points, under A, under the curl's middle (the point) and by the stand, each the mean of three heights
  // along the arm's way, followed as a weight on a spring (an arm that has just begun takes it as it is)
  const seaMean = (x, z, tx, tz) => {
    const d = R.seaSpan;
    return 0.25 * (seaHeight(x - tx * d, z - tz * d) + 2 * seaHeight(x, z) + seaHeight(x + tx * d, z + tz * d));
  };
  function seaStep(a, pl, dt) {
    if (!seaHeight) return;
    const at = [...pl.pts, pl.A, pl.T, pl.base || pl.pts[0]];
    for (let i = 0; i < at.length; i++) {
      const h = seaMean(at[i].x, at[i].z, pl.tx, pl.tz);
      if (a.seaNew || !(dt > 0)) a.sea[i].set(h); else a.sea[i].to(h, R.seaFollow, dt);
    }
    a.seaNew = false;
  }

  // The life in an arm's end and along its run. lifeStep moves it on by a frame (`pl`: this frame's plan, and how far
  // short of the point asked it falls); lifeOf gives what endPoints takes for a plan, and moves that plan's run points.
  function lifeStep(a, dt, pl) {
    const short = pl.short;
    seaStep(a, pl, dt);
    a.live = a.landed && a.mode === 'out' ? smooth(a.landT / 0.8) : 0;
    a.settled = a.landed && a.mode === 'out' ? smooth(a.landT / R.settle) : 0;
    // feeling round the point: now and then its end lifts slowly, moves over a little while it is up, waits, and is
    // set down again on the other place, quicker than it rose: a touch (R.touch: seconds up, held, down). An end
    // that feels for a point out of its reach does the same the other way round: its tip is let down quickly to touch
    // the water and lifted again slowly
    const [up, held, down] = R.touch, whole = up + held + down;
    if (a.landed && a.mode === 'out' && a.landT > a.dabNext) {
      a.dabNext = a.landT + whole + R.touchGap[0] + R.touchGap[1] * a.rnd(); a.dabT = 0;
      const b = a.rnd() * 6.2832, r = 3 + 6 * a.rnd();
      a.wanTo = [Math.cos(b) * r, Math.sin(b) * r];
    }
    a.dabT += dt;
    const d = a.dabT;
    a.dab = d < up ? smooth(d / up) : d < up + held ? 1 : 1 - smooth((d - up - held) / down);
    a.touch = d < down ? smooth(d / down) : d < down + held ? 1 : 1 - smooth((d - down - held) / up);
    // (it moves over while it is up)
    a.wan[0] = a.wanX.to(a.wanTo[0], R.touchMove, dt); a.wan[1] = a.wanZ.to(a.wanTo[1], R.touchMove, dt);
    // as it lands its curl winds in past its rest and eases out again (a spring, lightly damped; in small equal steps)
    for (let n = Math.max(1, Math.ceil(dt * 240)), h = dt / n, i = 0; i < n; i++) { a.windV += (-(a.wind - 1) * 30 - 4.2 * a.windV) * h; a.wind += a.windV * h; }
    a.open.to(smooth(short / R.far), 2.6, dt);
  }
  function lifeOf(a, pl, t) {
    const live = a.live, dab = a.dab;
    const s1 = Math.sin(0.83 * t + a.ph[0]), s2 = Math.sin(1.31 * t + a.ph[1]), s3 = Math.sin(0.47 * t + a.ph[2]);
    const over = 16 * (a.wind - 1);                        // (it lands a little past the point and comes back)
    const near = smooth(1.2 - Math.hypot(pl.to.x - pl.A.x, pl.to.z - pl.A.z) / pl.curl);
    const end = {
      at: [a.wan[0] * live + pl.tx * over, a.wan[1] * live + pl.tz * over],
      wind: clamp(a.wind * (1 + 0.16 * live * s1), 0.6, 2.4),
      arch: Math.max(0, 1 + 0.3 * live * s2 + R.touchLift * dab * live),
      open: a.open.x,
      lift: 24 + 7 * s3,
      sweep: 0.5 * Math.sin(0.7 * t + a.ph[3]) + 0.22 * Math.sin(1.6 * t + a.ph[4]),
      dab: clamp(0.2 + 0.8 * a.touch + near * (0.4 + 0.3 * s1), 0, 1),
      sea: a.sea[5].x,
    };
    // the arm's body in the water: on the sea's own height there, a slow wave along it from side to side, and a slow
    // dip of its own running along it that now and then takes its back under the crests (awash). Once it has lain a
    // moment its thinner stretch toward the curl has settled lower (each run point from the height it came down at to
    // the one it lies at, by `settled`), and the dip takes a back that lies low less deep, never under the sea's own
    // level: there the sea's crests wash over it now and then. What that adds to the run's length is paid out from
    // under the sea (`grow`), so that the end lies where it did; `extra` keeps, point by point, how much lower it lies
    // for both
    const amp = [1.0, 2.2, 3.0, 2.4], P = a.st.P;
    let was = 0, now = 0, px = P.x, pz = P.z, y0 = 0, y1 = 0;
    for (let i = 0; i < pl.pts.length; i++) {
      const p = pl.pts[i], r = p.r ?? 6;
      const s = live * amp[i] * Math.sin(0.8 * t - 1.1 * i + a.ph[5]), d = 0.5 + 0.5 * Math.sin(R.sag[1] * t - 1.3 * i + a.ph[2]);
      p.x -= pl.tz * s; p.z += pl.tx * s;
      const low = p.y + a.settled * ((p.laid ?? p.y) - p.y), dip = live * R.sag[0] * 2 * r * d * d * d;
      const room = Math.max(1e-3, low + r - R.sag[2]), plain = p.y - dip, y = low - dip / Math.sqrt(Math.sqrt(1 + (dip / room) ** 4));
      p.extra = y - plain;
      was += Math.hypot(p.x - px, plain - y0, p.z - pz); now += Math.hypot(p.x - px, y - y1, p.z - pz);
      px = p.x; pz = p.z; y0 = plain; y1 = y;
      p.y = y + a.sea[i].x;
    }
    was += Math.hypot(pl.A.x - px, pl.A.y - y0, pl.A.z - pz); now += Math.hypot(pl.A.x - px, pl.A.y - y1, pl.A.z - pz);
    pl.grow = 1.02 * (now - was); pl.length += pl.grow;
    pl.A.y += a.sea[4].x;
    if (pl.base) pl.base.y += a.sea[6].x;
    return end;
  }
  // a plan after lifeOf, as it would lie had the arm not settled
  const unsettled = (pl) => ({ ...pl, length: pl.length - (pl.grow || 0),
    pts: pl.pts.map((p) => { const q = p.clone(); q.y -= p.extra || 0; q.r = p.r; return q; }) });
  // a pose with share w of arm a's difference (a.fix, a.fixFirst: bend by bend, in each bend's own axes) taken on
  const _fq = new Q4();
  function fixed(a, pose, w, into) {
    into.first.copy(pose.first).multiply(_fq.identity().slerp(a.fixFirst, w));
    for (let k = 0; k < pose.bends.length; k++) into.bends[k].copy(pose.bends[k]).multiply(_fq.identity().slerp(a.fix[k], w));
    into.scales = pose.scales;
    return into;
  }

  // the arm at `u` of its way out, for this frame's plan: { pose, made: reachPath's answer, out }
  const whole = (a, pl) => Math.min(pl.length + pl.curl, a.st.outMax);
  function drawOut(a, u, pl, end, into) {
    const st = a.st, j = a.j, all = whole(a, pl);
    const out = st.above + (all - st.above) * ramp(u, R.pay[0], R.pay[1]);
    let made;
    if (u >= 1) made = poses.reachPath(j, pl, { aim: 1, out, draw: 1, end });
    else {
      // (the base's turn and the lean start at once and ease in to their ends; the lean climbs what stands)
      const x = clamp((u - R.aim[0]) / (R.aim[1] - R.aim[0]), 0, 1), aim = x * (2 - x);
      const leanAt = (v) => { const y = clamp(v / R.tip[1], 0, 1); return R.tip[0] * y * (2 - y); };
      const run = clamp((u - R.leave) / (1 - R.leave), 0, 1);
      made = poses.reachPath(j, pl, { aim, bend: (all + 2) * run, out, draw: ramp(u, R.draw[0], R.draw[1]), end,
        lean: (f) => leanAt(u - R.climb * f), droop: R.droop, hang: R.hang[0] * (1 - ramp(u, R.hang[1], R.hang[2])),
        nod: R.nod[0] * smooth(u / R.nod[1]), place: R.place, unroll: R.unroll, moving: a.moving.x });
    }
    // (a path drawn with nothing turned yet is the stand to within a metre at the arm's top: the first of the way it
    // is settled out of the stand itself, so that not even that shows)
    const pose = u < R.ease ? mixPose(arms[j], poses.up[j], made.pose, u / R.ease, into) : made.pose;
    return { pose, made, out };
  }

  // on its way out, or lying there
  const _end = new V3(), _tr = four();
  function stepOut(a, dt, t, goal) {
    const arm = arms[a.j], going = goal || a.landed || a.u >= R.commit;
    if (goal) lead(a, dt);
    trail(a, dt);
    let pl = poses.plan(a.j, a.end, a.tr);
    if (a.landed) a.landT += dt;
    lifeStep(a, dt, pl);
    let end = lifeOf(a, pl, t), pose;
    if (a.landed) {
      let d = drawOut(a, 1, pl, end, a.mixA), J = jointsOf(arm, d.pose), usedEnd = a.end, usedTr = a.tr;
      // It moves no faster than an arm does: where the plan asked moves its fastest joint farther in this frame, it
      // is drawn for a plan that share of the way from the one it was last drawn for (still a drawn path)
      if (a.laidJ && dt > 0) {
        const most = R.laidTop * dt;
        let moved = apart(arm, a.laidJ, J);
        for (let it = 0, k = 1; it < 2 && moved > most * 1.2; it++) {
          k *= most / moved;
          usedEnd = _end.lerpVectors(a.usedEnd, a.end, k);
          usedTr = _tr; for (let i = 0; i < 4; i++) _tr[i].lerpVectors(a.usedTr[i], a.tr[i], k);
          pl = poses.plan(a.j, usedEnd, usedTr); end = lifeOf(a, pl, t);
          d = drawOut(a, 1, pl, end, a.mixA); J = jointsOf(arm, d.pose); moved = apart(arm, a.laidJ, J);
        }
      }
      a.usedEnd.copy(usedEnd); for (let i = 0; i < 4; i++) a.usedTr[i].copy(usedTr[i]);
      a.laidJ = J; a.lay = d.made; a.outWas = d.out; a.u = 1; a.v = 0;
      // (the plan this frame was drawn for, as it would lie had it not settled, and the last frame's: let go, the
      // gathering takes over from the arm that came down, at that arm's speed)
      a.layWas = a.layNow; a.layNow = { pl: unsettled(pl), end };
      pose = d.pose;
    } else {
      const goalU = going ? 1 : 0;
      // Where the move ends, as this frame's plan draws it (kept while the plan stands still). A plan that has moved
      // (the finger moves while the arm is still on its way) moves the arm by itself, at the place it has come to:
      // that too is kept within an arm's speed, as a laid arm's is, by drawing for a plan part of the way from the
      // one last drawn for; and the step of the move itself is then found against the arm as it was last shown, so
      // the two together keep to the speed asked
      let usedEnd = a.end, usedTr = a.tr;
      const keyOf = (q) => q.T.x + 3 * q.T.z + 7 * (q.pts[0].x + q.pts[0].z) + 13 * end.open + 0.1 * goalU;
      // (whether the point moves, followed as a weight on a spring, so that what it changes comes in and goes by degrees)
      a.moving.to(a.J && keyOf(pl) !== a.key ? 1 : 0, R.moving, dt);
      if (keyOf(pl) !== a.key || !a.J) {
        let J0 = jointsOf(arm, drawOut(a, a.u, pl, end, a.mixC).pose);
        // (no faster than the move itself is going, or a third of a laid arm's speed where it has hardly begun)
        const most = Math.max(a.v, R.laidTop / 3) * dt, moved = a.J && dt > 0 ? apart(arm, a.J, J0) : 0;
        if (moved > most) {
          const k = most / moved;
          usedEnd = _end.lerpVectors(a.usedEnd, a.end, k);
          usedTr = _tr; for (let i = 0; i < 4; i++) _tr[i].lerpVectors(a.usedTr[i], a.tr[i], k);
          pl = poses.plan(a.j, usedEnd, usedTr); end = lifeOf(a, pl, t);
          J0 = jointsOf(arm, drawOut(a, a.u, pl, end, a.mixC).pose);
        }
        a.endJ = going ? jointsOf(arm, drawOut(a, 1, pl, end, a.mixC).pose) : standJ[a.j];
        a.J0 = J0;
        if (!a.J) a.J = J0;
        a.key = keyOf(pl);
      }
      let last = null;
      pose = advance(arm, a, goalU, dt, R.out, (u, into) => { last = drawOut(a, u, pl, end, into); return last.pose; }, a.J, apart(arm, a.J0, a.endJ), a.mixA, a.mixB);
      a.J = jointsOf(arm, pose);
      a.J0 = a.J;
      a.usedEnd.copy(usedEnd); for (let i = 0; i < 4; i++) a.usedTr[i].copy(usedTr[i]);
      if (a.u >= 1 && last) {
        a.landed = true; a.landT = 0; a.windV = 2.4; a.dabNext = 0.9 + 0.9 * a.rnd();
        a.lay = last.made; a.outWas = last.out; a.laidJ = a.J;
      } else if (!going && a.u <= 0) { a.mode = 'stand'; a.w = 0; return null; }
      // (shown through a lag of a few hundredths of a second while it goes: where the path turns sharply, as where
      // the bend leaves the stand and the part still standing swings over, a joint would turn back in one frame;
      // through the lag it turns over a few. None as it leaves its stand, none by the time it lies)
      pose = show(a, pose, R.flick * smooth(a.u / 0.06) * (1 - smooth((a.u - 0.85) / 0.15)), dt);
    }
    a.pl = pl;
    a.w = smooth(a.u / 0.3);
    if (!goal && a.landed) {
      // let go: gathered in from this frame on. The gathering's first moment is the arm as it lies now (gatherPath
      // at 0 is the lay), so it takes over from this frame's pose with no blend, at the speed the arm has now (its
      // feeling about the point), and goes on gathering speed from there. Only an arm still blending in from
      // another move keeps that blend, from the pose last shown.
      const now = a.shown && dt > 0 ? apart(arm, a.shown, jointsOf(arm, pose, _jt)) / dt : 0;
      const blending = a.m < 1 && a.pose;
      a.mode = 'back'; a.g = 0; a.v = Math.min(R.back.top, now); a.rate = 0; a.owed = 0; a.J = null;
      // (an arm that had settled lower than it came down is gathered in from the lay it came down with, at that arm's
      // speed: the gathering, its pace and every moment of it are those of the arm that came down. What it is shown
      // as carries the difference between the arm as it lay and that gathering's first moment, let go over `unsettle`
      // seconds, bend by bend: the stretch that lay deeper floats up a little more as the arm rears, and what little
      // the gathering's first moment differs from the lay goes with it)
      a.fadeOn = false;
      if (a.layNow && (pl.grow || pl.pts.some((p) => p.extra))) {
        const d = drawOut(a, 1, a.layNow.pl, a.layNow.end, a.mixC), J1 = jointsOf(arm, d.pose);
        if (a.layWas && dt > 0) a.v = Math.min(R.back.top, apart(arm, jointsOf(arm, drawOut(a, 1, a.layWas.pl, a.layWas.end, a.mixC).pose), J1) / dt);
        a.pl = a.layNow.pl; a.lay = d.made; a.outWas = d.out; a.J = J1;
        const first = drawBack(a, 0, a.mixC);
        a.fixFirst.copy(first.first).invert().multiply(pose.first);
        for (let k = 0; k < pose.bends.length; k++) a.fix[k].copy(first.bends[k]).invert().multiply(pose.bends[k]);
        a.fadeOn = true; a.fadeT = 0;
      }
      a.layNow = a.layWas = null;
      if (blending) { keep(a, a.pose); pose = a.pose; a.fresh = true; }  // (the blend goes on from the next frame)
      showFrom(a, pose);
    }
    return pose;
  }

  // the arm at `g` of its gathering
  function drawBack(a, g, into) {
    const st = a.st, j = a.j;
    // (what was paid out for the reach goes back under the sea as it rears, and more of it than stands there, let
    // out again as it settles: the arch's far side, which has to come up under the crest and over into the coil, is
    // by then a short hook, not a long limb)
    const out = a.outWas + (st.above - a.outWas) * smooth(g * 1.15) - R.dip * Math.sin(Math.PI * smooth((g - 0.15) / 0.8));
    const pose = poses.gatherPath(j, a.pl, a.lay, { g, out, was: a.outWas, draw: 1 - smooth((g - 0.35) / 0.55) }).pose;
    // the last of the way it settles into its stand itself (the path drawn through its places is the stand's by
    // then, but for the windings of its coil between them)
    const f = (g - R.coil[0]) / (R.coil[1] - R.coil[0]);
    return f > 0 ? mixPose(arms[j], pose, poses.up[j], smooth(f), into) : pose;
  }
  function stepBack(a, dt) {
    const arm = arms[a.j];
    // (its first step is measured from the arm as it was shown: what the gathering moves is what is seen to move)
    if (!a.J) a.J = a.shown ? a.shown.map((p) => p.clone()) : jointsOf(arm, drawBack(a, a.g, a.mixC));
    const gov = { u: a.g, v: a.v, rate: a.rate, owed: a.owed };
    // (the way its fastest joint has left: no less than its straight line to the stand, nor than what is left of the
    // move at the pace a metre took it last: where the coil still winds, the straight line is short and the way long)
    const togo = Math.max(apart(arm, a.J, standJ[a.j]), a.rate > 0 ? (1 - a.g) / a.rate : 0);
    const pose = advance(arm, gov, 1, dt, R.back, (g, into) => drawBack(a, g, into), a.J, togo, a.mixA, a.mixB);
    a.J = jointsOf(arm, pose);
    a.g = gov.u; a.v = gov.v; a.rate = gov.rate; a.owed = gov.owed;
    // (it takes its standing life back over the last quarter of the gathering: laid over a coil still winding in, the
    // standing arm's sway and breath turned its tight bends and swung its end faster than it was drawn)
    a.w = 1 - smooth((a.g - 0.75) / 0.25);
    if (a.g >= 1) { a.mode = 'stand'; a.w = 0; }
    // (an arm that lay settled is shown with what is left of the difference it began with, over `unsettle` seconds)
    let shown = pose;
    if (a.fadeOn) {
      a.fadeT += dt;
      const k = smooth(a.fadeT / R.unsettle);
      if (k < 1) shown = fixed(a, pose, 1 - k, a.mixG); else a.fadeOn = false;
    }
    // (shown as it is drawn: a lag bend by bend, which once smoothed the arch's closing, swings a coil's end farther
    // and faster than the arm moves)
    return show(a, shown, 0, dt);
  }
  // the pose as it is shown: through a lag of `lag` seconds, bend by bend (none: as it is drawn)
  function show(a, pose, lag, dt) {
    const k = lag > 1e-4 && dt > 0 ? 1 - Math.exp(-dt / lag) : 1, sf = a.soft;
    sf.first.slerp(pose.first, k);
    for (let i = 0; i < sf.bends.length; i++) sf.bends[i].slerp(pose.bends[i], k);
    for (let i = 0; i < a.softScales.length; i++) a.softScales[i] += ((pose.scales ? pose.scales[i] : 1) - a.softScales[i]) * k;
    sf.scales = a.softScales;
    return sf;
  }
  function showFrom(a, pose) {
    a.soft.first.copy(pose.first);
    for (let i = 0; i < pose.bends.length; i++) a.soft.bends[i].copy(pose.bends[i]);
    for (let i = 0; i < a.softScales.length; i++) a.softScales[i] = pose.scales ? pose.scales[i] : 1;
  }

  function step(a, dt, t, goal, poseNow) {
    if (a.mode === 'stand') {
      if (!goal) { a.pose = null; a.w = 0; return; }
      // (an arm that is not quite on its stand, still settling from its rise, goes out from the pose it has)
      const now = poseNow ? poseNow(a.j) : null;
      begin(a, now && now !== poses.up[a.j] ? now : null);
    } else if (a.mode === 'back' && goal && a.pose) {
      // asked again while it is gathered in: from where it is, back down if it has hardly left the water
      const low = a.g < 0.25;
      begin(a, a.pose);
      if (low) { a.u = 1; a.landed = true; a.landT = 1; a.dabNext = 2; }
    }
    let pose = a.mode === 'back' ? stepBack(a, dt) : stepOut(a, dt, t, goal);
    if (a.fresh) a.fresh = false;
    else if (pose && a.m < 1) {
      // the blend from the pose it had, advanced as a move is: by how far the arm moves from where it was last
      // shown, so that the blend and the move it blends into share one speed; never slower than ends it in time
      const arm = arms[a.j], g = { u: a.m, v: a.mv, rate: a.mrate, owed: 0 }, target = pose, m0 = a.m;
      const mixAt = (m, into) => mixPose(arm, a.snap, target, m, into);
      const from = a.shown || jointsOf(arm, mixAt(a.m, a.mixD));
      pose = advance(arm, g, 1, dt, R.blend, mixAt, from, apart(arm, from, jointsOf(arm, target)), a.mixE, a.mixF);
      if (g.u < Math.min(1, m0 + dt / R.blendMost)) { g.u = Math.min(1, m0 + dt / R.blendMost); pose = mixAt(g.u, a.mixE); }
      a.m = g.u; a.mv = g.v; a.mrate = g.rate;
    }
    if (a.mode === 'stand') { a.m = 1; pose = null; }
    a.pose = pose;
    a.shown = pose ? jointsOf(arms[a.j], pose, a.shownJ) : null;
  }

  // ---- the clock --------------------------------------------------------------------------------------------------
  // Every move is stepped at one fixed step, a sixtieth of a second, whatever the frame step: the finger's place at
  // each step taken between where it was at the frame before and where it is now. So an arm takes the same course at
  // any frame rate (a long frame is two or more steps, a short one may be none). What is shown lies between the last
  // two steps, by how far the frame has come past the earlier of them: always one step behind, at every frame rate.
  const STEP = 1 / 60;
  const copyPose = (from, into) => {
    into.first.copy(from.first);
    for (let i = 0; i < from.bends.length; i++) into.bends[i].copy(from.bends[i]);
    if (from.scales) { into.room ??= new Float32Array(from.scales.length); into.room.set(from.scales); into.scales = into.room; } else into.scales = null;
    return into;
  };
  for (const a of A) if (a) { a.was = mk(a.j); a.had = false; a.view = mk(a.j); a.seen = null; }
  S.acc = 0; S.from = null; S.fromAt = new V3();
  function tick(dt, t, point, free, poseNow) {
    if (point) {
      if (!S.has) { S.at.copy(point); S.vel.set(0, 0, 0); S.finger.copy(point); S.fingerV.set(0, 0, 0); S.has = true; } else follow(point, dt);
      choose(free);
    } else { S.lead = -1; S.vel.set(0, 0, 0); S.fingerV.set(0, 0, 0); }
    let busy = false;
    for (const a of A) {
      if (!a) continue;
      a.had = !!a.pose;
      if (a.had) copyPose(a.pose, a.was);
      step(a, dt, t, !!point && a.j === S.lead, poseNow);
      if (a.mode !== 'stand') busy = true;
    }
    if (!point && !busy) S.has = false;
  }
  // the pose shown: share k of the way from the arm before the last step to after it (an arm that stood at either
  // end is taken as it stands now)
  function seen(a, k, poseNow) {
    if (!a.pose && !a.had) return null;
    const stands = poseNow ? poseNow(a.j) : poses.up[a.j];
    return mixPose(arms[a.j], a.had ? a.was : stands, a.pose || stands, k, a.view);
  }

  return {
    at: S.at, state: S, arms: A, options: R,
    get has() { return S.has; },
    get lead() { return S.lead; },
    update(dt, t, point, free, poseNow = null) {
      if (dt > 0) {
        const t0 = t - dt;
        S.acc += dt;
        for (let n = 0; S.acc >= STEP - 1e-9; n++) {
          // (a frame of more than a quarter of a second is taken as that: the rest of it is not made up)
          if (n >= 15) { S.acc = 0; break; }
          S.acc -= STEP;
          const ts = t - S.acc, k = Math.min(1, Math.max(0, (ts - t0) / dt));
          tick(STEP, ts, point ? (S.from ? S.fromAt.lerpVectors(S.from, point, k) : point) : null, free, poseNow);
        }
        if (point) S.from = (S.from ??= new V3()).copy(point); else S.from = null;
      }
      const k = Math.min(1, Math.max(0, S.acc / STEP));
      for (const a of A) if (a) a.seen = seen(a, k, poseNow);
    },
    pose: (j) => (A[j] ? A[j].seen : null),
    weight: (j) => (A[j] ? A[j].w : 0),
    busy: (j) => !!A[j] && A[j].mode !== 'stand',
    reaching() {
      if (!S.has) return null;
      const r = (v) => [Math.round(v.x), Math.round(v.z)], lead = S.lead >= 0 ? A[S.lead] : null;
      return { at: r(S.at), w: A.map((a) => (a ? +a.w.toFixed(2) : 0)), lead: S.lead, T: lead && lead.pl ? r(lead.pl.T) : null,
        short: lead && lead.pl ? Math.round(lead.pl.short) : 0, modes: A.map((a) => (a ? a.mode : null)) };
    },
  };
}
