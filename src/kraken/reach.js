// The kraken's reach: what its standing arms do about a point held on the sea.
//
// One arm reaches: the free standing arm with the shortest way to the point over the sea, round the island and never
// through it (poses.js reachCost); the arm that has the point keeps it until another's way is clearly shorter. A
// standing arm is in one of four states:
//   stand   on its stand (this module gives it no pose)
//   out     on its way to the point, or lying at it. It goes out as an octopus arm does: its base turns to aim (the
//           arm bows over from the sea toward the point, its top turning to face it), and a BEND runs out along it
//           from the base to the tip: behind the bend the arm lies out over the water, ahead of it the rest is
//           carried, still standing, leaning back, and comes down into the bend, its coil unrolling last onto the
//           water round the point. The bend starts slowly, runs fastest part way and passes the tip still moving;
//           more of the arm comes out of the sea as it goes. Laid, the arm is never still: its end winds in a little
//           too far and eases, lifts now and then and comes down on another place by the point, a slow wave runs
//           along the rest of it. It follows a point that moves by its end: each point of its run follows the one
//           beyond it a little late, so the arm trails behind its own end and straightens when the point stops. A
//           point too far to curl round is felt for: the end lifts off the water toward it, sways, and dabs down
//   slack   the finger has lifted: for a moment the arm lies as it lay, its curl letting go
//   back    gathered in (poses.js gatherPath), which is not the reach run backwards: it rears up from its stand in
//           a round arch, what still lies on the water is drawn in along its own line, tip last; it is drawn down
//           into the sea a little farther than it stands, so the arch's far side is a short hook by the time the
//           arch closes into the stand, and it is let out again as its end winds into the standing coil
// An arm let go before its bend has come far draws back up the way it bowed; later than that it lands first. An arm
// asked again while it is gathered in goes out again from where it is.
//
// Every pose given here is laid along a path drawn for that frame (poses.js reachPath / gatherPath): nothing blends a
// standing pose with a lying one, except at an arm's first and last moments on its stand (where the drawn path is
// the stand to within a metre) and for the half second in which an arm passes from one of these moves into another
// it was not making. The numbers that drive a reach (how far the base has turned, where the bend is, how much of the
// arm is out of the sea) each follow their goal through lags in a row: slowly off the mark, fastest part way, a long
// settle, at any frame time, and from wherever they are when the goal changes. A gathering takes a set time.
//
//   const reach = makeReach({ arms, poses, opts, random });
//   reach.update(dt, t, point | null, (j) => arm j stands free)    every frame
//   reach.pose(j)      the pose arm j takes from its reach this frame, or null when it stands
//   reach.weight(j)    0 .. 1 how far arm j is from standing (for whoever adds a standing arm's own sway)
//   reach.busy(j)      true while arm j is not on its stand
//   reach.at, .has     the point followed, and whether there is one
//   reach.reaching()   { at, w[], lead, T, short, modes[] } for checks, or null
import { THREE } from '../world.js';
import { mixPose } from './arms.js';

const V3 = THREE.Vector3, Q4 = THREE.Quaternion;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (x) => { const u = clamp(x, 0, 1); return u * u * (3 - 2 * u); };

// A number that follows its goal as a heavy thing moves (three lags in a row; `rate` 1 / seconds: it is half way after
// 2.7 / rate and nearly there after 6 / rate). `prompt`: two lags only, for what has to answer at once: off the mark
// sooner (half way after 1.7 / rate), as long a settle.
const heavy = (x = 0, prompt = false) => ({
  a: x, b: x, x,
  to(goal, rate, dt) {
    const k = 1 - Math.exp(-rate * dt);
    this.a += (goal - this.a) * k; this.b += ((prompt ? goal : this.a) - this.b) * k; this.x += (this.b - this.x) * k;
    return this.x;
  },
  set(v) { this.a = this.b = this.x = v; return this; },
});

const DEFAULTS = {
  follow: 3.4,                    // how closely the point is followed (1 / seconds)
  trail: [2.4, 3.0, 4.0, 5.5],    // how closely each point of an arm's run follows the one beyond it, nearest the stand first
  aim: 2.3, down: 2.4,            // the rates of the base's turn and of its first stretch's bowing down to the water,
  bend: 1.35, pay: 1.35, draw: 1.35,   // of the bend's run, the paying out and the end's drawing in
  start: 0.5,                     // how far the base has bowed down (0 .. 1) when the bend leaves the stand
  ease: 0.1,                      // the share of the base's turn over which the arm leaves (or regains) its stand's own pose
  over: [1.25, 30],               // the bend runs on to this share of the reach's length and this many metres more
  commit: 0.4,                    // let go before the bend has come this far of its whole way and the arm draws back
  bow: 0.3,                       // radians the part still standing tips toward the point while the base turns
  lean: [0.2, 0.0035, 0.34],      // radians the part still standing leans back: at rest, more per m/s of the bend, at most more
  drag: [0.0009, 0.00002],        // radians a metre it bends back besides: at rest, more per m/s of the bend
  slack: 0.55,                    // seconds an arm that is let go lies slack before it is gathered in
  gather: 4.6,                    // seconds the gathering takes
  dip: 34,                        // metres more of the arm than stand there that are drawn into the sea on the way
  coil: [0.86, 1.0],              // over this last part of the gathering the arm settles from the drawn path into its stand
  swap: 0.5,                      // seconds an arm takes to pass into a move it was not making
  keep: 1.15,                     // the arm that has the point keeps it unless another's way is shorter by this
  far: 22,                        // metres short of the point at which the end has given up curling for feeling toward it
};

export function makeReach({ arms, poses, opts = {}, random = Math.random }) {
  const R = { ...DEFAULTS, ...opts };
  const mk = (j) => ({ first: new Q4(), bends: poses.up[j].bends.map(() => new Q4()), scales: null });
  const S = { at: new V3(), vel: new V3(), has: false, lead: -1, cost: arms.map(() => Infinity) };
  const A = arms.map((arm, j) => (poses.stand[j] ? {
    j, st: poses.stand[j], mode: 'stand', pose: null, w: 0,
    aim: heavy(0, true), x: heavy(), pay: heavy(), draw: heavy(), down: heavy(0, true), open: heavy(), g: 0,
    end: new V3(), tr: [new V3(), new V3(), new V3(), new V3()], pl: null, lay: null, landed: false, landT: 0, t: 0,
    bendWas: 0, speed: 0, outWas: poses.stand[j].above, wind: 1, windV: 0, dabT: 9, dabNext: 0, wan: [0, 0], wanTo: [0, 0],
    snap: mk(j), snapScales: new Float32Array(arm.n), snapT: 0, snapFor: 0.5, snapOn: false, mixA: mk(j), mixB: mk(j),
    ph: [0, 1, 2, 3, 4, 5].map(() => random() * 6.2832),
  } : null));

  // the point followed: critically damped toward where the finger is (the exact step, steady at any frame time)
  const _e = new V3(), _c = new V3();
  function follow(to, dt) {
    const w = R.follow, k = Math.exp(-w * dt);
    _e.subVectors(S.at, to);                               // x(t) = to + (e + (v + w e) t) exp(-w t)
    _c.copy(S.vel).addScaledVector(_e, w);
    S.at.copy(to).addScaledVector(_e, k).addScaledVector(_c, dt * k);
    S.vel.multiplyScalar(k).addScaledVector(_c, -w * dt * k);
  }
  // who reaches: the free arms by how far each would have to go
  function choose(free) {
    let best = -1;
    for (const a of A) {
      if (!a) continue;
      S.cost[a.j] = free(a.j) ? poses.reachCost(a.j, S.at) : Infinity;
      if (S.cost[a.j] < (best < 0 ? Infinity : S.cost[best])) best = a.j;
    }
    // (by a margin small enough that an arm is not left lying across the animal's face for a point on the other side)
    if (best >= 0 && S.lead >= 0 && S.cost[S.lead] < S.cost[best] * R.keep) best = S.lead;
    S.lead = best;
  }

  function keep(a, pose, seconds) {
    a.snap.first.copy(pose.first);
    for (let k = 0; k < pose.bends.length; k++) a.snap.bends[k].copy(pose.bends[k]);
    if (pose.scales) { a.snapScales.set(pose.scales); a.snap.scales = a.snapScales; } else a.snap.scales = null;
    a.snapT = 0; a.snapFor = seconds; a.snapOn = true;
  }
  function begin(a) {
    a.mode = 'out';
    for (const h of [a.aim, a.x, a.pay, a.draw, a.down, a.open]) h.set(0);
    a.landed = false; a.landT = 0; a.t = 0; a.bendWas = 0; a.speed = 0;
    a.wind = 1; a.windV = 0; a.dabT = 9; a.wan = [0, 0]; a.wanTo = [0, 0];
    a.end.copy(S.at);
    for (const p of a.tr) p.copy(S.at);
  }

  // the life in an arm's end and along its run, for this frame: what endPoints takes, and the run's points moved
  function lifeOf(a, pl, dt, t) {
    const step = Math.min(dt, 0.05);
    const live = a.landed ? smooth(a.landT / 0.8) : 0;
    const slack = a.mode === 'slack' ? smooth(a.t / R.slack) : 0;
    // feeling round the point: now and then its end lifts, moves over a little and comes down again
    if (a.landed && a.mode === 'out' && a.landT > a.dabNext) {
      a.dabNext = a.landT + 1.5 + 2.4 * random(); a.dabT = 0;
      const b = random() * 6.2832, r = 3 + 6 * random();
      a.wanTo = [Math.cos(b) * r, Math.sin(b) * r];
    }
    a.dabT += dt;
    const dab = a.dabT < 0.45 ? smooth(a.dabT / 0.45) : 1 - smooth((a.dabT - 0.45) / 0.4);
    const k = 1 - Math.exp(-2.6 * dt);
    a.wan[0] += (a.wanTo[0] - a.wan[0]) * k; a.wan[1] += (a.wanTo[1] - a.wan[1]) * k;
    // as it lands its curl winds in past its rest and eases out again (a spring, lightly damped)
    a.windV += (-(a.wind - 1) * 30 - 4.2 * a.windV) * step; a.wind += a.windV * step;
    a.open.to(Math.max(smooth(pl.short / R.far), 0.5 * slack), 3.2, dt);
    const s1 = Math.sin(0.83 * t + a.ph[0]), s2 = Math.sin(1.31 * t + a.ph[1]), s3 = Math.sin(0.47 * t + a.ph[2]);
    const over = 16 * (a.wind - 1);                        // (it lands a little past the point and comes back)
    const near = smooth(1.2 - Math.hypot(pl.to.x - pl.A.x, pl.to.z - pl.A.z) / pl.curl);
    const end = {
      at: [a.wan[0] * live + pl.tx * over, a.wan[1] * live + pl.tz * over],
      wind: clamp(a.wind * (1 + 0.16 * live * s1) + 0.5 * slack, 0.6, 2.4),
      arch: Math.max(0, (1 + 0.3 * live * s2 + 1.1 * dab * live) * (1 - 0.75 * slack)),
      open: a.open.x,
      lift: (24 + 7 * s3) * (1 - slack) + 1.5 * slack,
      sweep: 0.5 * Math.sin(0.7 * t + a.ph[3]) + 0.22 * Math.sin(1.6 * t + a.ph[4]),
      dab: clamp(0.2 + 0.8 * dab + near * (0.4 + 0.3 * s1), 0, 1),
    };
    // the arm's body on the water: a slow wave along it, and it rides the swell a little
    const amp = [1.0, 2.2, 3.0, 2.4];
    for (let i = 0; i < pl.pts.length; i++) {
      const s = live * amp[i] * Math.sin(0.8 * t - 1.1 * i + a.ph[5]);
      pl.pts[i].x -= pl.tz * s; pl.pts[i].z += pl.tx * s;
      pl.pts[i].y += live * 0.7 * Math.sin(0.62 * t - 0.9 * i + a.ph[2]) - 1.2 * slack;
    }
    return end;
  }

  // on its way out, lying there, or lying slack
  function stepOut(a, dt, t, goal) {
    const st = a.st, j = a.j;
    const going = goal || a.landed || a.x.x >= R.commit;
    const to = going ? 1 : 0;
    a.aim.to(to, R.aim, dt); a.down.to(to, R.down, dt);
    // (the bend leaves the stand once the arm's base has bowed some way down toward the water: a bend sent out along
    // an arm that still stood there would have to climb its stem and turn its corner)
    const run = to && a.down.x < R.start ? a.x.x : to;
    a.x.to(run, R.bend, dt); a.pay.to(run, R.pay, dt); a.draw.to(run, R.draw, dt);
    if (goal) a.end.copy(S.at);
    // its run trails its end
    let ahead = a.end;
    for (let i = a.tr.length - 1; i >= 0; i--) { a.tr[i].lerp(ahead, 1 - Math.exp(-R.trail[i] * dt)); ahead = a.tr[i]; }
    const pl = poses.plan(j, a.end, a.tr);
    a.pl = pl;
    const whole = Math.min(pl.length + pl.curl, st.outMax);
    const out = st.above + (whole - st.above) * a.pay.x;
    const bend = a.x.x * (whole * R.over[0] + R.over[1]);
    if (!a.landed && going && bend >= out + 2) { a.landed = true; a.landT = 0; a.windV = 2.4; a.dabNext = 0.9 + 0.9 * random(); }
    const v = dt > 0 ? Math.abs(bend - a.bendWas) / dt : 0;
    a.bendWas = bend;
    a.speed += (v - a.speed) * (1 - Math.exp(-8 * dt));
    if (a.mode === 'slack') a.t += dt;
    const end = lifeOf(a, pl, dt, t);
    let made;
    if (a.landed) {
      a.landT += dt;
      made = poses.reachPath(j, pl, { aim: a.aim.x, down: a.down.x, out, draw: a.draw.x, end });
      a.lay = made; a.outWas = out;
    } else {
      made = poses.reachPath(j, pl, { aim: a.aim.x, down: a.down.x, bend, out, draw: a.draw.x, end,
        lean: R.lean[0] + Math.min(R.lean[2], R.lean[1] * a.speed), drag: R.drag[0] * a.aim.x + R.drag[1] * a.speed, bow: R.bow });
    }
    a.w = a.aim.x;
    // (a path drawn with nothing turned yet is the stand to within a metre at the arm's top: the first of the way it
    // is settled out of the stand itself, so that not even that shows)
    let pose = made.pose;
    if (a.aim.x < R.ease && !a.landed) pose = mixPose(arms[j], poses.up[j], pose, smooth(a.aim.x / R.ease), a.mixA);
    if (!goal) {
      if (a.landed) {
        if (a.mode === 'out') { a.mode = 'slack'; a.t = 0; }
        else if (a.t > R.slack) { a.mode = 'back'; a.t = 0; a.g = 0; keep(a, pose, R.swap); }
      } else if (!going && a.x.x < 0.004 && a.aim.x < 0.01) { a.mode = 'stand'; a.w = 0; return null; }
    }
    return pose;
  }

  // gathered in
  function stepBack(a, dt) {
    const st = a.st, j = a.j;
    // (the gathering takes a set time: eased at both ends, and done)
    a.t += dt;
    const u = Math.min(1, a.t / R.gather), g = u * u * u * (u * (6 * u - 15) + 10);
    a.g = g;
    // (what was paid out for the reach goes back under the sea as it rears, and more of it than stands there, let
    // out again as it settles: the arch's far side, which has to come up under the crest and over into the coil, is
    // by then a short hook, not a long limb)
    const out = a.outWas + (st.above - a.outWas) * smooth(g * 1.15) - R.dip * Math.sin(Math.PI * smooth((g - 0.15) / 0.8));
    let pose = poses.gatherPath(j, a.pl, a.lay, { g, out, was: a.outWas, draw: 1 - smooth((g - 0.35) / 0.55) }).pose;
    // the last of the way it settles into its stand itself (the path drawn through its places is the stand's by
    // then, but for the windings of its coil between them)
    const f = (g - R.coil[0]) / (R.coil[1] - R.coil[0]);
    if (f > 0) pose = mixPose(arms[j], pose, poses.up[j], smooth(f), a.mixA);
    a.w = 1 - smooth(g * 1.15);
    if (g >= 1) { a.mode = 'stand'; a.w = 0; }
    return pose;
  }

  function step(a, dt, t, goal) {
    if (a.mode === 'stand') {
      if (!goal) { a.pose = null; a.w = 0; return; }
      begin(a);
    } else if (a.mode === 'back' && goal && a.pose) {
      // asked again while it is gathered in: from where it is, back down if it has hardly left the water
      const low = a.g < 0.25;
      keep(a, a.pose, R.swap * 1.2);
      begin(a);
      if (low) { for (const h of [a.aim, a.x, a.pay, a.draw, a.down]) h.set(1); a.landed = true; a.landT = 1; a.dabNext = 2; }
    } else if (a.mode === 'slack' && goal) a.mode = 'out';
    let pose = a.mode === 'back' ? stepBack(a, dt) : stepOut(a, dt, t, goal);
    if (pose && a.snapOn) {
      a.snapT += dt;
      const k = smooth(a.snapT / a.snapFor);
      if (k >= 1) a.snapOn = false; else pose = mixPose(arms[a.j], a.snap, pose, k, a.mixB);
    }
    if (a.mode === 'stand') { a.snapOn = false; pose = null; }
    a.pose = pose;
  }

  return {
    at: S.at, state: S, arms: A, options: R,
    get has() { return S.has; },
    get lead() { return S.lead; },
    update(dt, t, point, free) {
      if (point) {
        if (!S.has) { S.at.copy(point); S.vel.set(0, 0, 0); S.has = true; } else follow(point, dt);
        choose(free);
      } else { S.lead = -1; S.vel.set(0, 0, 0); }
      let busy = false;
      for (const a of A) {
        if (!a) continue;
        step(a, dt, t, !!point && a.j === S.lead);
        if (a.mode !== 'stand') busy = true;
      }
      if (!point && !busy) S.has = false;
    },
    pose: (j) => (A[j] ? A[j].pose : null),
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
