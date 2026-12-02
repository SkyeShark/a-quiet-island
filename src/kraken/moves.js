// The kraken's arms from frame to frame: which pose each takes and what is laid over it.
//
//   the rise    Each standing arm keeps its own progress: 0 asleep in the rosette .. `under` gathered, unseen, into a
//               column under its stand .. 1 on its stand. Once `rise` passes the arm's gate on the way up it comes up
//               at its own pace whatever `rise` does meanwhile, and goes under once `rise` falls past its gate on the
//               way down (the last up goes under first). The gathering under the sea runs at an even pace. From
//               there the arm is DRIVEN UP AS A WEIGHT ON A SPRING: it leaves at the pace it gathered with, is
//               pushed hardest at the start, is fastest a third of the way up, slows into its stand, rises a few
//               metres past it and sinks back. Its end follows a moment behind the column under it: the hook it
//               comes up with winds on into its coil after the column has slowed. Every frame of it is a path drawn
//               for that frame (poses.js risePath). Going under, it sinks the same way without the overshoot. An
//               arm is free to reach as soon as it is up, while it still settles.
//   the stand   An arm that stands is never still. Three things move in it, each out of step with the others and
//               with every other arm (two rates apiece, never in a simple ratio, and the arm's own phases):
//                 a sway    the column leans and comes back, the lean running up it from the sea, its top late
//                 a breath  its coil winds a little tighter and lets out again
//                 a feel    its last joints flick and curl, quicker and smaller
//               The sway swells for a few seconds after an arm comes to its stand, drawn up as a weight on a spring
//               over half a second (it gathers speed: no frame changes how fast the arm moves by more than a little).
//               An arm out on the water takes little of this: its reach has a life of its own (reach.js).
//   the lean    While a point is held the arms that do not reach lean toward it a little, from where each leaves the
//               sea. An arm that takes the reach, or gives it up, eases out of its lean or into it, the same way.
//   the reach   reach.js: one standing arm goes out to the point; its pose replaces the stand's while it is out.
//   a tip       stir.js: a sleeping arm's end brought up out of the sea, drawn every frame (poses.js tipPath).
//
//   const moves = makeMoves({ arms, poses, frames, reach, stirs, hash, opts });
//   moves.update(step, t, { rise, wake, reach: point | null, arms: [progress per arm] | null })     every frame
//   moves.arm(j)        { pose, wave, lean } for arms.js applyPose
//   moves.progress      each standing arm's progress (it passes 1 by a little as it arrives)
//   moves.stir          what the running stir asks of the body: { tip, heave, roll }
//
// opts: sway (how much the standing arms move by themselves: 1), leanMax (degrees), gates ({ up: [rise at which the
// 1st .. 4th standing arm starts up], down: [.. starts under], under: the share of an arm's progress spent gathering
// under the sea, underSeconds: [seconds that takes on the way up, on the way down], rise: [the spring's rate (1 /
// seconds), its damping (1: no overshoot)], sink: [the rate going under, how far past `under` it is drawn],
// late: seconds the arm's end follows behind, free: the progress from which a rising arm may take a reach, soft:
// seconds of the lag a rising or sinking arm is shown through }).
import { THREE } from '../world.js';
import { mixPose, jointsOf } from './arms.js';

const V3 = THREE.Vector3, Q4 = THREE.Quaternion;
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => { const u = clamp01(x); return u * u * (3 - 2 * u); };
const YAX = new V3(0, 1, 0), ZAX = new V3(0, 0, 1);

// One step of a weight on a spring, exact at any step: s { x, v } drawn to `goal` at rate w (1 / seconds), damping z
// (under 1: it passes the goal and comes back; 1: it just does not)
function spring(s, goal, w, z, dt) {
  const e = s.x - goal;
  if (z >= 1) {
    const c = s.v + w * e, k = Math.exp(-w * dt);
    s.x = goal + (e + c * dt) * k; s.v = (c - w * (e + c * dt)) * k;
    return;
  }
  const wd = w * Math.sqrt(1 - z * z), k = Math.exp(-z * w * dt), co = Math.cos(wd * dt), si = Math.sin(wd * dt), b = (s.v + z * w * e) / wd;
  s.x = goal + k * (e * co + b * si);
  s.v = k * (s.v * co - (z * w * b + e * wd) * si);
}

export function makeMoves({ arms, poses, frames, reach, stirs, hash = () => 0.5, opts = {} }) {
  const SWAY = opts.sway ?? 1;
  const G = { up: [0.001, 0.075, 0.34, 0.62], down: [0.56, 0.77, 0.92, 0.997], under: 0.25, underSeconds: [1.5, 1.0], rise: [1.1, 0.68], sink: [1.6, 0.12], free: 0.9, late: 0.45, soft: 0.06, ...opts.gates };
  const standing = poses.stand.map((s) => !!s);
  const mk = () => ({ first: new Q4(), bends: poses.asleep[0].bends.map(() => new Q4()), scales: null });
  const scratch = arms.map(() => ({ a: mk(), b: mk() }));
  const out = arms.map(() => ({ pose: null, wave: null, lean: null }));

  // ---- the rise ------------------------------------------------------------------------------------------------------
  const LAG = 0.6;
  const rootFirst = (x) => (u) => smooth(x * (1 + LAG) - LAG * u);
  const progress = arms.map(() => 0), speed = arms.map(() => 0), aim = arms.map(() => 0), late = arms.map(() => 0);
  const kick = arms.map(() => 0), kicked = arms.map(() => 0);    // the sway's swell, and what it is drawn to
  const kickS = arms.map(() => ({ x: 0, v: 0 }));                // (the swell as a weight on a spring)
  let riseBefore = 0;
  const sp = { x: 0, v: 0 };
  function stepRise(step, state) {
    const r = state.rise, dr = r - riseBefore;
    riseBefore = r;
    poses.stand.forEach((st, j) => {
      if (!st) return;
      if (state.arms) { progress[j] = late[j] = clamp01(state.arms[j] ?? 0); aim[j] = progress[j] > 0.5 ? 1 : 0; speed[j] = 0; return; }
      if (r >= 0.999) aim[j] = 1;
      else if (r <= 0.001) aim[j] = 0;
      else if (dr > 1e-7 && r >= G.up[st.order]) aim[j] = 1;
      else if (dr < -1e-7 && r < G.down[st.order]) aim[j] = 0;
      if (!aim[j] && progress[j] > G.under && reach.busy(j)) return;   // (an arm out on a reach is gathered in before it goes under)
      const was = progress[j];
      let left = step;
      if (aim[j]) {
        // gathered under the sea at an even pace, then driven up
        const pace = G.under / G.underSeconds[0];
        if (progress[j] < G.under) {
          const need = (G.under - progress[j]) / pace;
          if (left < need) { progress[j] += left * pace; left = 0; } else { progress[j] = G.under; left -= need; }
          speed[j] = pace;
        }
        if (left > 0 && !(progress[j] === 1 && speed[j] === 0)) {
          sp.x = progress[j]; sp.v = speed[j];
          spring(sp, 1, G.rise[0], G.rise[1], left);
          if (Math.abs(sp.x - 1) < 1e-4 && Math.abs(sp.v) < 3e-4) { sp.x = 1; sp.v = 0; }
          progress[j] = sp.x; speed[j] = sp.v;
        }
      } else if (progress[j] > 0) {
        // it sinks (drawn toward a place a little past `under`, so that it goes under still moving), then goes back
        // to its sleeping place at an even pace
        if (progress[j] > G.under) {
          sp.x = progress[j]; sp.v = speed[j];
          spring(sp, G.under - G.sink[1], G.sink[0], 1, left);
          progress[j] = sp.x; speed[j] = sp.v;
        } else { progress[j] = Math.max(0, progress[j] - left * (G.under / G.underSeconds[1])); speed[j] = 0; }
      }
      late[j] += (progress[j] - late[j]) * (1 - Math.exp(-step / G.late));
      if (Math.abs(late[j] - progress[j]) < 1e-4) late[j] = progress[j];
      if (was < 0.9 && progress[j] >= 0.9) kicked[j] = 1;   // (it comes to its stand: it sways a while)
    });
  }
  // a standing arm's pose at progress p, its end drawn as the arm was `late` seconds ago
  const share = (p) => (p - G.under) / (1 - G.under);
  // the pose as it is shown through a lag of `lag` seconds, bend by bend (none: as it is drawn, and the lag's own
  // pose kept there, so that it comes in with no jump)
  const shown = arms.map(() => ({ first: new Q4(), bends: poses.asleep[0].bends.map(() => new Q4()), scales: null, room: null }));
  function soften(j, pose, lag, dt) {
    const s = shown[j], k = lag > 1e-4 && dt > 0 ? 1 - Math.exp(-dt / lag) : 1;
    s.first.slerp(pose.first, k);
    for (let i = 0; i < s.bends.length; i++) s.bends[i].slerp(pose.bends[i], k);
    if (pose.scales || s.scales) {
      s.room ??= new Float32Array(arms[j].n).fill(1);
      for (let i = 0; i < s.room.length; i++) s.room[i] += ((pose.scales ? pose.scales[i] : 1) - s.room[i]) * k;
      s.scales = s.room;
    }
    return k >= 1 ? pose : s;
  }
  function risingPose(j, sc) {
    const p = progress[j];
    if (p <= G.under) return mixPose(arms[j], poses.asleep[j], poses.low[j], rootFirst(smooth(p / G.under)), sc.a);
    if (p === 1 && late[j] === 1) return poses.up[j];
    return poses.risePath(j, share(p), Math.max(0, share(late[j]))).pose;
  }

  // ---- the stand's own life -----------------------------------------------------------------------------------------
  const _w = new Q4(), _id = new Q4();
  const phase = arms.map((a, j) => [0, 1, 2, 3, 4, 5].map((i) => 6.2832 * hash(j * 7 + i)));
  // (still: how far the arm is out on a reach, which keeps a quarter of this; quiet: how much of it is let go)
  const waveOf = (j, t, amp, still = 0, quiet = 0) => {
    const p = phase[j], live = (1 - 0.75 * still) * (1 - quiet), lean = amp * live * (1 + 1.6 * kick[j]);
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
        // (the bend the pose has here, and a share of it again, or of its undoing. Not where the pose folds the arm
        // back on itself: a turn near half a circle has no one way round, and a share of it would flip as it passes
        // that; the share is given up between 100 and 150 degrees)
        const turn = 2 * Math.acos(Math.min(1, Math.abs(q.w)));
        const e = Math.min(1, (u - 0.7) / 0.15) * breath * (1 - smooth((turn - 1.745) / 0.873));
        _w.copy(q);
        if (e < 0) _w.invert();
        q.multiply(_w.slerp(_id, 1 - Math.abs(e)));
      }
      q.multiply(_w.setFromAxisAngle(ZAX, a)).multiply(_w.setFromAxisAngle(YAX, b));
    };
  };

  // ---- the lean toward a held point -----------------------------------------------------------------------------------
  // The arm past where it leaves the sea is turned toward the point, by no more than leanMax times `amount`. Where it
  // leaves the sea is taken between two joints (by their heights), so the turn does not hop from joint to joint as
  // the arm rises or sways.
  let attend = 0;                                          // how much the arms attend to the point (0 .. 1)
  const leaning = arms.map(() => 0);                       // each arm's own share of that (an arm that reaches has none)
  // (each drawn to its goal as a weight on a spring that does not overshoot: it starts and stops gathering speed)
  const attendS = { x: 0, v: 0 }, leanS = arms.map(() => ({ x: 0, v: 0 }));
  const leanMax = (opts.leanMax ?? 14) * Math.PI / 180;
  const _have = new V3(), _want = new V3(), _full = new Q4(), _a = new V3(), _b = new V3(), _joints = [];
  const seaC = frames.awake.toCreature(new V3(0, 0, 0)).y; // about the sea's level in the creature's space
  function leanOf(arm, pose, amount) {
    const J = jointsOf(arm, pose, _joints);
    const k = J.findIndex((p) => p.y > seaC);
    if (k < 1 || k > arm.n - 6) return null;
    const f = k - 1 + (seaC - J[k - 1].y) / (J[k].y - J[k - 1].y);     // (between joints k - 1 and k)
    const at = (x, into) => { const i = Math.min(arm.n - 2, Math.floor(x)); return into.lerpVectors(J[i], J[i + 1], Math.min(1, x - i)); };
    _have.subVectors(at(Math.min(arm.n - 1, f + 7), _a), at(f, _b)).normalize();
    _want.copy(frames.awake.toCreature(reach.at)).sub(_b).normalize();
    _full.setFromUnitVectors(_have, _want);
    const angle = 2 * Math.acos(Math.min(1, Math.abs(_full.w))), most = leanMax * amount;
    return { from: f, over: 6, q: new Q4().slerp(_full, angle > most ? most / angle : 1) };
  }

  let stirNow = { tip: null, heave: 0, roll: 0 };
  const wasOut = arms.map(() => false), base = arms.map(() => null);
  const api = {
    progress, speed, gates: G, kick,
    get stir() { return stirNow; },
    get attend() { return attend; },
    free: (j) => standing[j] && aim[j] === 1 && progress[j] > G.free,
    update(step, t, state) {
      stepRise(step, state);
      stirNow = stirs.update(step, Math.max(state.wake, state.rise));
      // each arm's pose without a reach: rising or standing, hanging, a tip in its sleep
      arms.forEach((arm, j) => {
        const sc = scratch[j];
        let pose = standing[j] ? risingPose(j, sc) : mixPose(arm, poses.asleep[j], poses.up[j], rootFirst(smooth(state.rise)), sc.a);
        // (a rising or sinking arm is shown through a lag of a few hundredths of a second, which comes in once it is
        // on its way and is gone by the time it stands: where its end winds tighter than a bone is long, the chain laid
        // on the drawn path hops a little from one frame to the next, and through the lag that is a turn over a few)
        if (standing[j]) { const s = share(progress[j]); pose = soften(j, pose, G.soft * smooth(s / 0.15) * (1 - smooth((s - 0.9) / 0.1)), step); }
        // (a tip keeps the sleeping run to its `from` joint, so the whole arm blends to it and only its end moves)
        const tp = stirNow.tip;
        if (tp && tp.j === j && tp.w > 0) pose = mixPose(arm, pose, poses.tipPath(tp.plan, { rise: tp.rise, wind: 1 - 0.5 * tp.open }).pose, tp.w, sc.b);
        base[j] = pose;
      });
      // the reach: the point is followed while it is held, one free standing arm goes out to it, and an arm that was
      // out is gathered in
      const held = !!state.reach && state.rise > 0.9;
      reach.update(step, t, held ? state.reach : null, api.free, (j) => base[j]);
      spring(attendS, held ? 1 : 0, 3, 1, step);
      attend = attendS.x;
      const amp = 0.012 * SWAY;
      arms.forEach((arm, j) => {
        const busy = reach.busy(j);
        if (wasOut[j] && !busy) kicked[j] = Math.max(kicked[j], 0.7);   // (back on its stand: it sways a while)
        wasOut[j] = busy;
        kicked[j] *= Math.exp(-step / 2.2);
        spring(kickS[j], kicked[j], 8, 1, step);
        kick[j] = Math.max(0, kickS[j].x);
        const pose = reach.pose(j) || base[j];
        spring(leanS[j], busy ? 0 : smooth(state.rise) * attend, 12, 1, step);
        leaning[j] = Math.max(0, leanS[j].x);
        const o = out[j];
        o.pose = pose;
        o.lean = leaning[j] > 5e-4 && standing[j] && state.rise > 0.5 ? leanOf(arm, pose, leaning[j]) : null;
        // (an arm on its way up or down sways more: the water lets go of it, or takes it. An arm whose tip is brought
        // up in its sleep has the tip's own motion and none of this while the tip is up: the sway turns each bend
        // about its own axes, and where the tip's path turns its side the other way round in one frame, a sway would
        // carry that turn to the tip as a jump)
        const moving = standing[j] ? Math.sin(Math.PI * clamp01(share(progress[j]))) : 0;
        const tipping = stirNow.tip && stirNow.tip.j === j ? stirNow.tip.w : 0;
        o.wave = waveOf(j, t, amp * (1 + 1.3 * moving), reach.weight(j), tipping);
      });
    },
    arm: (j) => out[j],
  };
  return api;
}
