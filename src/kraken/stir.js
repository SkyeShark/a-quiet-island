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
// stirs.update(dt, awake) returns what the body and the arms take from it: { tip: { j, keys, opened, from, w, rise,
// open, glow } | null, heave (metres), roll (radians) }, and drives the wave's uniforms itself. Waking ends a stir at
// once, smoothly.
//
// A tip's poses are made after it is asked for, a step a frame (each is a dozen arm paths: made all at once they
// would hold a frame back), and its clock starts when they are ready; if no sleeping arm reaches a place on the
// camera's side, the stir ends without having shown anything.
import { THREE } from '../world.js';
import { jointsOf } from './arms.js';

const smooth = (x) => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };
// an envelope: up over `a` seconds, held to `b`, down by `c`
const env = (t, a, b, c) => (t < a ? smooth(t / a) : t < b ? 1 : 1 - smooth((t - b) / (c - b)));
// a tip's times (seconds): gathered under its point by `under`, up out of the sea by `up`, standing until `stand`,
// under again by `down`, back in its sleeping place by `end`
const TIP = { under: 2.0, up: 4.3, stand: 7.1, down: 9.0, end: 10.8 };

// arms: arms.js readArms(); poses: poses.js buildPoses(); frames: the body's frames; world: the piece's world (its
// camera says which side of the island a tip comes up on); lights: look.js makeLights() (the wave); random: () => 0..1
export function makeStirs({ arms, poses, frames, world, lights = null, random = Math.random }) {
  let cur = null;
  const out = { tip: null, heave: 0, roll: 0 };

  // a tip: a point off the shore on the camera's side, the sleeping arm that passes nearest under it
  function* buildTip() {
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
        const steps = poses.tipSteps(c.j, T, { from, side: along, seed: Math.floor(random() * 50) });
        let step = steps.next();
        while (!step.done) { yield; step = steps.next(); }
        if (step.value) return { j: c.j, T, ...step.value };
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
        cur = { kind, t: 0, end: TIP.end, tip: null, build: buildTip() };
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
      if (cur.build) {
        // a tip's poses, a step a frame; it has not begun until they are made
        const step = awake > 0.02 ? { done: true, value: null } : cur.build.next();
        if (!step.done) return out;
        cur.build = null;
        cur.tip = step.value;
        if (!cur.tip) { cur = null; return out; }
      }
      cur.t += dt;
      if (awake > 0.02 && !cur.leaving) { cur.leaving = true; cur.fade = 1; }
      if (cur.leaving) cur.fade = Math.max(0, cur.fade - dt / 0.8);
      const k = cur.leaving ? cur.fade : 1;
      if (cur.kind === 'tip') {
        // gathered under its point unseen, then the curl comes up, stands (letting its curl out and winding it again),
        // goes under and slides back
        const t = cur.t;
        const rise = t < TIP.under ? 0 : t < TIP.stand ? smooth((t - TIP.under) / (TIP.up - TIP.under)) : 1 - smooth((t - TIP.stand) / (TIP.down - TIP.stand));
        out.tip = {
          ...cur.tip, rise,
          w: k * env(t, TIP.under, TIP.down, TIP.end),
          open: t > TIP.up && t < TIP.stand ? 0.5 - 0.5 * Math.cos((2 * Math.PI * (t - TIP.up)) / (TIP.stand - TIP.up)) : 0,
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
