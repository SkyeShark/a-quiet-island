// The sea touched: rings that spread from a fingertip.
//
//   const ripples = makeRipples(world, { max: 8 });
//   ripples.touch(x, z, { radius, strength })   a short press on the sea there; false when the sea is busy there already
//   ripples.update(dt)
//   ripples.at(xz)       TSL, any stage: vec4(height in metres, slope along x, slope along z, calm 0..1) of every ring
//                        now alive (calm: how far the rings have smoothed the small waves there)
//   ripples.live         how many presses are still spreading
//
// What a press does to deep water is known exactly. The surface starts level (a press gives the water speed, not a
// hole), and rings run out from it: each wavelength at its own speed, the long ones ahead, the crests twice as fast
// as the train they run through, so new crests keep rising at its back and dying at its front. Deep-water waves have
// no scale of their own, so one table holds the answer for every size of press: distance in footprint radii, time in
// units of the square root of the radius, height in radii. It is worked out once, when the sea is made (below), as
//   eta(r, t) = - integral W(k) sin(w t) J0(k r) k dk,   W(k) = k^p exp(-(k / 2)^2),   w^2 = g k
// Every crest in the table is where and when the water would put it. Their heights are not the water's: a press
// small enough to leave no pit sends rings that are lost in a wind-ruffled sea within a few metres (a ring's height
// falls with its distance), so the table is evened out with distance: little under the finger, and rings of about
// one steepness out to several radii before they fade. A ring is seen on ruffled water less by its height than by
// what it does to the small waves it passes through, which lie down where it has gone by: the table carries that too
// (`calm`), a glassy band that travels with the train, and the surface draws its ripples smaller there.
// The sea reads the table for each press still alive: a height for the mesh, a slope and the calm for the shading.
// So a ring has the water's own relief and light, is as crisp close up as far off, and is the same on every tier.
// Nothing is pushed into a simulation: the rings are a sum of a few bounded terms, and no number of presses can make
// them run away.
import { THREE } from '../world.js';

const G = 9.81;
// the table: POWER narrows the press's band of waves (a plain press over a round footprint is 0.5; more, and the
// train is rings of nearly one length instead of one low swell); it runs to FAR footprint radii and LAST units of time
const POWER = 1.5, FAR = 14, LAST = 7, NR = 448, NT = 224, NK = 300;
// evening the rings out with distance: UNDER is the share left under the finger; the rings keep their steepness out
// to EVEN radii
const UNDER = 0.3, EVEN = 5;

// Bessel functions of the first kind, orders 0 and 1 (Abramowitz and Stegun 9.4.1 to 9.4.6)
function j0(x) {
  if (x < 3) { const y = (x / 3) ** 2; return 1 + y * (-2.2499997 + y * (1.2656208 + y * (-0.3163866 + y * (0.0444479 + y * (-0.0039444 + y * 0.00021))))); }
  const y = 3 / x;
  const f = 0.79788456 + y * (-0.00000077 + y * (-0.0055274 + y * (-0.00009512 + y * (0.00137237 + y * (-0.00072805 + y * 0.00014476)))));
  const th = x - 0.78539816 + y * (-0.04166397 + y * (-0.00003954 + y * (0.00262573 + y * (-0.00054125 + y * (-0.00029333 + y * 0.00013558)))));
  return f * Math.cos(th) / Math.sqrt(x);
}
function j1(x) {
  if (x < 3) { const y = (x / 3) ** 2; return x * (0.5 + y * (-0.56249985 + y * (0.21093573 + y * (-0.03954289 + y * (0.00443319 + y * (-0.00031761 + y * 0.00001109)))))); }
  const y = 3 / x;
  const f = 0.79788456 + y * (0.00000156 + y * (0.01659667 + y * (0.00017105 + y * (-0.00249511 + y * (0.00113653 + y * -0.00020033)))));
  const th = x - 2.35619449 + y * (0.12499612 + y * (0.0000565 + y * (-0.00637879 + y * (0.00074348 + y * (0.00079824 + y * -0.00029166)))));
  return f * Math.cos(th) / Math.sqrt(x);
}
const smooth = (x) => { const u = Math.max(0, Math.min(1, x)); return u * u * (3 - 2 * u); };

// The table as plain numbers: height (in radii), slope along the distance and calm, NT rows of time by NR columns of
// distance; the steepest slope in it is 1. `dip` and `heap` are the lowest and highest levels under the finger.
export function rippleNumbers() {
  const kMax = 5.5 + POWER, dk = kMax / NK, dr = FAR / (NR - 1);
  const b0 = new Float32Array(NK * NR), b1 = new Float32Array(NK * NR), weight = new Float32Array(NK), omega = new Float32Array(NK);
  for (let i = 0; i < NK; i++) {
    const k = (i + 0.5) * dk;
    weight[i] = k ** POWER * Math.exp(-((k / 2) ** 2)) * k * dk;
    omega[i] = Math.sqrt(G * k);
    for (let j = 0; j < NR; j++) { const x = k * j * dr; b0[i * NR + j] = j0(x); b1[i * NR + j] = j1(x) * k; }
  }
  // the evening out, and its slope
  const gain = new Float32Array(NR), gainSlope = new Float32Array(NR);
  const gainAt = (r) => (UNDER + (1 - UNDER) * smooth((r - 0.25) / 1.15)) * Math.min(Math.max(r, 1), EVEN) ** 0.9 * (1 - smooth((r - 0.78 * FAR) / (0.2 * FAR)));
  for (let j = 0; j < NR; j++) { gain[j] = gainAt(j * dr); gainSlope[j] = (gainAt(j * dr + 1e-3) - gainAt(Math.max(0, j * dr - 1e-3))) / (j ? 2e-3 : 1e-3); }
  const height = new Float32Array(NT * NR), slope = new Float32Array(NT * NR), calm = new Float32Array(NT * NR);
  let steepest = 0;
  for (let n = 0; n < NT; n++) {
    const t = n * LAST / (NT - 1), row = n * NR;
    for (let i = 0; i < NK; i++) {
      const c = Math.sin(omega[i] * t) * weight[i], at = i * NR;
      if (c === 0) continue;
      for (let j = 0; j < NR; j++) { height[row + j] -= c * b0[at + j]; slope[row + j] += c * b1[at + j]; }
    }
    for (let j = 0; j < NR; j++) {
      slope[row + j] = slope[row + j] * gain[j] + height[row + j] * gainSlope[j];
      height[row + j] *= gain[j];
      steepest = Math.max(steepest, Math.abs(slope[row + j]));
    }
  }
  // the calm: where the train is (the mean of its height squared over a radius either side), and under the finger
  // for the first moments
  const reach = Math.round(1 / dr), sums = new Float64Array(NR + 1);
  let most = 0;
  for (let n = 0; n < NT; n++) {
    const row = n * NR;
    for (let j = 0; j < NR; j++) sums[j + 1] = sums[j] + height[row + j] ** 2;
    for (let j = 0; j < NR; j++) {
      const a = Math.max(0, j - reach), b = Math.min(NR, j + reach + 1);
      most = Math.max(most, calm[row + j] = Math.sqrt((sums[b] - sums[a]) / (b - a)));
    }
  }
  let dip = 0, heap = 0;
  for (let n = 0; n < NT; n++) {
    const t = n * LAST / (NT - 1), row = n * NR;
    for (let j = 0; j < NR; j++) {
      const r = j * dr, under = Math.exp(-((r / 1.25) ** 2)) * smooth(t / 0.25) * (1 - smooth((t - 1.5) / 2.5));
      calm[row + j] = Math.min(1, Math.max(Math.min(1, 1.7 * calm[row + j] / most), under));
      height[row + j] /= steepest; slope[row + j] /= steepest;
    }
    dip = Math.min(dip, height[row]); heap = Math.max(heap, height[row]);
  }
  return { height, slope, calm, width: NR, rows: NT, dip, heap, far: FAR, last: LAST };
}

export function makeRipples(world, { max = 8 } = {}) {
  const { Fn, Loop, texture, uniform, uniformArray, int, float, vec2, vec4, length, sqrt, max: tmax, min: tmin, smoothstep } = THREE;
  const made = rippleNumbers();
  const data16 = new Uint16Array(NT * NR * 4), half = THREE.DataUtils.toHalfFloat;
  for (let i = 0; i < NT * NR; i++) { data16[i * 4] = half(made.height[i]); data16[i * 4 + 1] = half(made.slope[i]); data16[i * 4 + 2] = half(made.calm[i]); data16[i * 4 + 3] = half(1); }
  const map = new THREE.DataTexture(data16, NR, NT, THREE.RGBAFormat, THREE.HalfFloatType);
  map.name = 'ocean_ripple';
  map.colorSpace = THREE.NoColorSpace;
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  map.magFilter = map.minFilter = THREE.LinearFilter;
  map.generateMipmaps = false;
  map.needsUpdate = true;
  const table = texture(map);

  // a press, two vectors: (x, z, seconds since it, footprint radius), (its steepness now, its calm now, 0, 0)
  const data = Array.from({ length: max * 2 }, () => new THREE.Vector4(0, 0, 0, 1));
  const presses = uniformArray(data, 'vec4');
  const count = uniform(0, 'int');
  const K = {
    steep: 0.22,                  // the steepest slope a press of strength 1 makes
    cap: uniform(0.36),           // the rings' slope all together never passes this, however many presses overlap
    calm: 0.85,                   // how far a press of strength 1 lays the small waves down where its train is
    life: 6.2,                    // a press spreads for this many units of time (seconds over the root of its radius)...
    least: 7, most: 15,           // ...but no less and no more than these seconds; it fades over the last two fifths
    busy: 1.3,                    // how long (the same units) a press keeps the sea there from taking another in full
  };
  const alive = [];

  // every ring now alive at a world point: (height, slope x, slope z, calm)
  const at = (xz) => Fn(() => {
    const sum = vec4(0).toVar();
    Loop({ start: int(0), end: count, type: 'int', condition: '<' }, ({ i }) => {
      const A = presses.element(i.mul(2)), B = presses.element(i.mul(2).add(1));
      const d = xz.sub(A.xy).toVar();
      const r = length(d).toVar();
      const u = r.div(A.w.mul(FAR)).toVar();
      const k = table.sample(vec2(u.mul((NR - 1) / NR).add(0.5 / NR), A.z.div(sqrt(A.w).mul(LAST)).mul((NT - 1) / NT).add(0.5 / NT))).level(0);
      const inside = smoothstep(0.85, 1, u).oneMinus();
      const along = d.div(tmax(r, 1e-3)).mul(k.y);
      sum.addAssign(vec4(k.x.mul(A.w).mul(B.x), along.mul(B.x), k.z.mul(B.y)).mul(inside));
    });
    // (overlapping presses add; the sum is held to a slope no wave of this sea much exceeds)
    const fit = tmin(float(1), K.cap.div(tmax(length(sum.yz), 1e-4)));
    return vec4(sum.xyz.mul(fit), tmin(sum.w, 1));
  })();

  const lifeOf = (radius) => Math.min(K.most, Math.max(K.least, K.life * Math.sqrt(radius)));
  const write = () => {
    alive.forEach((p, i) => {
      const fade = 1 - smooth((p.age / p.life - 0.6) / 0.4);
      data[i * 2].set(p.x, p.z, p.age, p.radius);
      data[i * 2 + 1].set(p.steep * fade, K.calm * fade * Math.min(1, p.steep / K.steep), 0, 0);
    });
    count.value = alive.length;
  };
  const api = {
    texture: map, at, K, max, dip: made.dip, heap: made.heap,
    get live() { return alive.length; },
    // how much of a new press the sea at (x, z) is still busy with (0 free .. 1 and more: it has just been pressed there)
    busy(x, z) {
      let b = 0;
      for (const p of alive) {
        const d = Math.hypot(x - p.x, z - p.z) / (1.5 * p.radius);
        b += (p.steep / K.steep) ** 2 * Math.exp(-p.age / (K.busy * Math.sqrt(p.radius))) * Math.exp(-d * d);
      }
      return b;
    },
    touch(x, z, { radius = 4, strength = 1 } = {}) {
      // presses on one spot do not pile up: the sea there takes what it is not already busy with, or nothing
      const share = 1 - api.busy(x, z);
      if (share < 0.2 || !(strength > 0)) return false;
      if (alive.length >= max) {
        // (every place is taken: the oldest makes way if it has nearly faded, else this press is let go)
        let old = 0;
        for (let i = 1; i < alive.length; i++) if (alive[i].age / alive[i].life > alive[old].age / alive[old].life) old = i;
        if (alive[old].age / alive[old].life < 0.85) return false;
        alive.splice(old, 1);
      }
      // (a touch is a touch: a lighter one is a little lower, never too faint to see; what the sea was still busy
      // with comes off the wave's energy, the square of its height)
      alive.push({ x, z, radius, age: 0, life: lifeOf(radius), steep: K.steep * Math.min(strength, 2) ** 0.3 * Math.sqrt(share) });
      write();
      return true;
    },
    update(dt) {
      if (!alive.length || !(dt > 0)) return;
      for (const p of alive) p.age += dt;
      for (let i = alive.length - 1; i >= 0; i--) if (alive[i].age >= alive[i].life) alive.splice(i, 1);
      write();
    },
    dispose() { map.dispose(); },
  };
  return api;
}
