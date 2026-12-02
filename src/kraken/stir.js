// Movements in the kraken's sleep: small, rare, unmistakable to someone watching.
//
//   'tip'    the curled end of one sleeping arm comes up out of the sea, off the island's shore on the side the camera
//            is on, lets its curl out a little, winds it again and slides back under; at night its lights are lit
//            while it stands
//   'shift'  the body heaves a metre and leans a little, then settles: the island rides it up and down and the sea moves
//            round the two rocks off its bow
//   'glow'   at night, a slow wave of light runs out over the photophores from the eyes (by day it shows nothing)
//
// stirs.start(kind) begins one (one at a time; null if one is running or it cannot be started here); every frame
// stirs.update(dt, awake) returns what the body and the arms take from it: { tip: { j, plan, w, rise, open, glow } |
// null, heave (metres), roll (radians) }, and drives the wave's uniforms itself. Waking ends a stir at once, smoothly.
//
// A tip is not played through poses: every frame of it is a path drawn for that frame (poses.js tipPath) from two
// numbers. `rise` is a weight on a spring: gathered under its point unseen, the tip is driven up out of the sea,
// fastest a third of the way, a little past where it stands and back; let go, it sinks without a bounce. `open`
// lets its curl out and winds it again in one swell, which begins while the tip is still coming up and ends as it
// sinks, so that there is no moment when the tip only stands. Its place is looked for when it is asked for (a few
// arm paths: a try a frame); where no sleeping arm reaches a place on the camera's side, the stir ends without
// having shown anything.
import { THREE } from '../world.js';
import { jointsOf } from './arms.js';

const smooth = (x) => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };
// an envelope: up over `a` seconds, held to `b`, down by `c`
const env = (t, a, b, c) => (t < a ? smooth(t / a) : t < b ? 1 : 1 - smooth((t - b) / (c - b)));
// a tip's times (seconds): gathered under its point by `under`, then driven up; it begins to sink at `stand`, is let
// back to its sleeping place from `down`, and is there by `end`. Its spring going up: `up` [rate (1 / seconds),
// damping]; going under: `sink` (a rate, no overshoot); its curl is let out and wound again in one swell from
// open[0] to open[1] (most let out half way), followed at rate `curl`
const TIP = { under: 2.0, stand: 6.4, down: 8.9, end: 10.8, up: [2.1, 0.6], sink: 1.9, open: [2.8, 6.8], curl: 2.4 };
// a weight on a spring, one step, exact at any step: s { x, v } drawn to `goal` at rate w, damping z (1: no overshoot)
function spring(s, goal, w, z, dt) {
  const e = s.x - goal;
  if (z >= 1) { const c = s.v + w * e, k = Math.exp(-w * dt); s.x = goal + (e + c * dt) * k; s.v = (c - w * (e + c * dt)) * k; return; }
  const wd = w * Math.sqrt(1 - z * z), k = Math.exp(-z * w * dt), co = Math.cos(wd * dt), si = Math.sin(wd * dt), b = (s.v + z * w * e) / wd;
  s.x = goal + k * (e * co + b * si); s.v = k * (s.v * co - (z * w * b + e * wd) * si);
}

// arms: arms.js readArms(); poses: poses.js buildPoses(); frames: the body's frames; world: the piece's world (its
// camera says which side of the island a tip comes up on); lights: look.js makeLights() (the wave); random: () => 0..1
export function makeStirs({ arms, poses, frames, world, lights = null, random = Math.random }) {
  let cur = null;
  const out = { tip: null, heave: 0, roll: 0 };

  // a tip: a point off the shore on the camera's side, the sleeping arm that passes nearest under it
  function* findTip() {
    const keep = poses.keep, cam = world.camera.position;
    // (11 to 23 degrees off the camera's line from the island's middle: in the frame of the orbit's lens, off the shore
    // on the near side; far enough out that its curl never reaches over the shore)
    const bc = keep.bearing(cam.x, cam.z), side = random() < 0.5 ? -1 : 1;
    for (let tries = 0; tries < 8; tries++) {
      const b = bc + side * (0.2 + 0.2 * random()) * (tries % 2 ? -1 : 1);
      const T = keep.at(b, keep.line(b) + 12 + 10 * random());
      // its curl lies along the shore, so the camera sees it from the side
      const along = new THREE.Vector3(Math.cos(b), 0, -Math.sin(b)).multiplyScalar(random() < 0.5 ? -1 : 1);
      // the arms by how near their sleeping run passes under the point (joints 3 to 9). The arm keeps its sleeping
      // run to joint 7 if what is left of it reaches, else to joint 5 or 3 (its end is drawn in, so less of it is
      // left to come up from the rosette's depth)
      const near = arms.map((arm, j) => {
        let best = Infinity;
        sleeping[j].forEach((p, k) => { if (k >= 3 && k <= 9) best = Math.min(best, Math.hypot(p.x - T.x, p.z - T.z)); });
        return { j, d: best };
      }).sort((a, b) => a.d - b.d);
      for (const c of near.slice(0, 3)) for (const from of [7, 5, 3]) {
        const plan = poses.tipPlan(c.j, T, { from, side: along, seed: Math.floor(random() * 50) });
        if (plan) return { j: c.j, T, plan };
      }
      yield;
    }
    return null;
  }
  // where each arm's joints lie asleep, in the world
  const sleeping = arms.map((arm, j) => jointsOf(arm, poses.asleep[j]).map((c) => frames.rest.toWorld(c)));

  return {
    get active() { return cur ? cur.kind : null; },
    start(kind) {
      if (cur) return null;
      if (kind === 'tip') {
        cur = { kind, t: 0, end: TIP.end, tip: null, find: findTip(), rise: { x: 0, v: 0 }, open: { x: 0, v: 0 } };
      } else if (kind === 'shift') {
        cur = { kind, t: 0, end: 8.5, height: 0.8 + 0.4 * random(), lean: (random() < 0.5 ? -1 : 1) * (0.35 + 0.3 * random()) * Math.PI / 180 };
      } else if (kind === 'glow') {
        cur = { kind, t: 0, end: 10 };
      } else return null;
      return cur.end;
    },
    // dt: seconds; awake: 0 .. 1 (a stir gives way as the animal wakes)
    update(dt, awake = 0) {
      out.tip = null; out.heave = 0; out.roll = 0;
      if (lights) lights.U.waveAmp.value = 0;
      if (!cur) return out;
      if (cur.find) {
        // a tip's place, a try a frame; it has not begun until one is found
        const step = awake > 0.02 ? { done: true, value: null } : cur.find.next();
        if (!step.done) return out;
        cur.find = null;
        cur.tip = step.value;
        if (!cur.tip) { cur = null; return out; }
      }
      cur.t += dt;
      if (awake > 0.02 && !cur.leaving) { cur.leaving = true; cur.fade = 1; }
      if (cur.leaving) cur.fade = Math.max(0, cur.fade - dt / 0.8);
      const k = cur.leaving ? cur.fade : 1;
      if (cur.kind === 'tip') {
        // gathered under its point unseen; then driven up, standing (its curl let out and wound again), and sinking
        const t = cur.t, up = t < TIP.stand && !cur.leaving;
        if (t >= TIP.under) spring(cur.rise, up ? 1 : 0, up ? TIP.up[0] : TIP.sink, up ? TIP.up[1] : 1, dt);
        const sw = (t - TIP.open[0]) / (TIP.open[1] - TIP.open[0]);
        spring(cur.open, !cur.leaving && sw > 0 && sw < 1 ? Math.sin(Math.PI * sw) ** 2 : 0, TIP.curl, 1, dt);
        const rise = cur.rise.x;
        out.tip = {
          ...cur.tip, rise,
          w: k * env(t, TIP.under, TIP.down, TIP.end),
          open: cur.open.x + 0.12 * Math.sin(1.7 * t) * smooth(rise),   // (standing, its curl is never quite still)
          glow: k * smooth((rise - 0.25) / 0.6),            // its lights come on as it clears the water
        };
      } else if (cur.kind === 'shift') {
        // a long breath in: up over 2.8 s, held a moment, let down over 4.5 s
        const e = k * env(cur.t, 2.8, 4.0, cur.end);
        out.heave = cur.height * e; out.roll = cur.lean * e;
      } else if (cur.kind === 'glow' && lights) {
        // a front from the eyes outward, 10 m a second: over the two rocks off the bow (all of it that is out of the
        // sea asleep) in its first seconds, then out along the arms under the water
        lights.U.wave.value = -12 + 10 * cur.t;
        lights.U.waveAmp.value = k * env(cur.t, 1.2, 6.0, cur.end);
      }
      if (cur.t >= cur.end || (cur.leaving && cur.fade <= 0)) cur = null;
      return out;
    },
  };
}
