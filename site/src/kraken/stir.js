// Movements in the kraken's sleep: small, rare, unmistakable to someone watching.
//
//   'tip'    the end of one sleeping arm breaks the sea for a few seconds, off the island's shore on the side the camera
//            is on, curls there and slides back under
//   'shift'  the body heaves a metre and leans a little, then settles: the island rides it up and down and the sea moves
//            round the two rocks off its bow
//   'glow'   at night, a slow wave of light runs out over the photophores from the eyes (by day it shows nothing)
//
// stirs.start(kind) begins one (one at a time; null if one is running or it cannot be made here); every frame
// stirs.update(dt, awake) returns what the body and the arms take from it: { tip: { j, pose, from, w } | null, heave
// (metres), roll (radians) }, and drives the wave's uniforms itself. Waking ends a stir at once, smoothly.
import { jointsOf } from './arms.js';

const smooth = (x) => { const u = Math.min(1, Math.max(0, x)); return u * u * (3 - 2 * u); };
// an envelope: up over `a` seconds, held to `b`, down by `c`
const env = (t, a, b, c) => (t < a ? smooth(t / a) : t < b ? 1 : 1 - smooth((t - b) / (c - b)));

// arms: arms.js readArms(); poses: poses.js buildPoses(); frames: the body's frames; world: the piece's world (its
// camera says which side of the island a tip comes up on); lights: look.js makeLights() (the wave); random: () => 0..1
export function makeStirs({ arms, poses, frames, world, lights = null, random = Math.random }) {
  let cur = null;
  const out = { tip: null, heave: 0, roll: 0 };

  // a tip: a point off the shore on the camera's side, the sleeping arm that passes nearest under it
  function makeTip() {
    const keep = poses.keep, cam = world.camera.position;
    // (11 to 23 degrees off the camera's line from the island's middle: in the frame of the orbit's lens, off the shore
    // on the near side; far enough out that its curled end never reaches over the shore)
    const bc = keep.bearing(cam.x, cam.z), side = random() < 0.5 ? -1 : 1;
    for (let tries = 0; tries < 6; tries++) {
      const b = bc + side * (0.2 + 0.2 * random()) * (tries % 2 ? -1 : 1);
      const T = keep.at(b, keep.line(b) + 12 + 10 * random());
      // the arms by how near their sleeping run passes under the point (joints 6 to 14). The arm keeps its sleeping
      // run to joint 9 if what is left of it reaches, else to joint 6 (past joint 9 too little of the arm is left to
      // come up from the rosette's depth)
      const near = arms.map((arm, j) => {
        let best = Infinity;
        sleeping[j].forEach((p, k) => { if (k >= 6 && k <= 14) best = Math.min(best, Math.hypot(p.x - T.x, p.z - T.z)); });
        return { j, d: best };
      }).sort((a, b) => a.d - b.d);
      for (const c of near.slice(0, 3)) for (const from of [9, 6]) {
        // (the arm's last bones are 8.7 m: with less than three of them out of the sea its end cannot curl)
        const made = poses.tip(c.j, T, { from, above: 15 + 4 * random(), seed: Math.floor(random() * 50) });
        if (made) return { j: c.j, T, ...made };
      }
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
        const t = makeTip();
        if (!t) return null;
        cur = { kind, t: 0, end: 8.2, tip: t };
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
      cur.t += dt;
      if (awake > 0.02 && !cur.leaving) { cur.leaving = true; cur.fade = 1; }
      if (cur.leaving) cur.fade = Math.max(0, cur.fade - dt / 0.8);
      const k = cur.leaving ? cur.fade : 1;
      if (cur.kind === 'tip') {
        // up over 2.4 s, held (its waves keep it moving), back under by 8.2 s
        out.tip = { ...cur.tip, w: k * env(cur.t, 2.4, 4.9, cur.end) };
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
